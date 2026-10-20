"""HTTP adapter connecting the React study interface to the Python agent.

Creates the FastAPI app, validates incoming chat requests, selects the study
condition, and returns structured replies. It also bounds request bodies,
checks browser origins, and serves the built frontend from dist/. Web history
is supplied by the browser; submitted reflections are saved to local SQLite."""

from contextlib import asynccontextmanager, contextmanager
from datetime import datetime, timezone
import os
from threading import Lock
from typing import Annotated, Literal

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool

from .agent import ClarificationAgent
from .config import ROOT, Settings, load_prompts
from .models import Message, ResultRequest
from .provider import ChatCompletionsProvider, ProviderError
from .storage import ResultConflict, ResultStore
# Study IDs select only the condition; task context comes from user messages.
STUDY_STRATEGIES = {
    "paris": "batch",
    "tokyo": "sequential",
    "retirement": "batch",
    "chicago": "sequential",
}


class ChatRequest(BaseModel):
    """Public request shape; the browser cannot override the model or strategy."""
    model_config = ConfigDict(extra="forbid")
    scenarioId: Literal["paris", "tokyo", "retirement", "chicago"]
    messages: Annotated[list[Message], Field(min_length=1, max_length=80)]


class RequestBoundary:
    """Bound streamed bodies before JSON parsing; enforce browser origin checks."""
    def __init__(self, app, allowed_origins):
        self.app, self.allowed_origins = app, allowed_origins

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        request = Request(scope, receive)
        api = scope["path"] == "/api" or scope["path"].startswith("/api/")
        if api:
            origin = request.headers.get("origin")
            same_origin = f'{scope["scheme"]}://{request.headers.get("host", "")}'
            if origin and origin not in self.allowed_origins and origin != same_origin:
                return await JSONResponse({"error": "Origin is not allowed."}, 403, headers={"Cache-Control": "no-store"})(scope, receive, send)
            # Count actual streamed bytes rather than trusting Content-Length.
            # Replay the bounded body so FastAPI can parse and validate it normally.
            chunks, size = [], 0
            async for chunk in request.stream():
                size += len(chunk)
                if size > 128 * 1024:
                    return await JSONResponse({"error": "Conversation is too large."}, 413, headers={"Cache-Control": "no-store"})(scope, receive, send)
                chunks.append(chunk)
            async def replay():
                return {"type": "http.request", "body": b"".join(chunks), "more_body": False}
            receive = replay
        elif any(part.startswith(".") for part in scope["path"].split("/") if part):
            return await JSONResponse({"error": "Not found."}, 404)(scope, receive, send)

        async def no_store(message):
            if api and message["type"] == "http.response.start":
                message.setdefault("headers", []).append((b"cache-control", b"no-store"))
            await send(message)
        await self.app(scope, receive, no_store)


class ChatCapacity:
    """Retain main's process-local daily and concurrent request caps."""
    def __init__(self, daily_limit=2000, concurrent_limit=6, today=None):
        self.daily_limit, self.concurrent_limit = daily_limit, concurrent_limit
        self.today = today or (lambda: datetime.now(timezone.utc).date())
        self.day, self.calls, self.active = None, 0, 0
        self.lock = Lock()

    @contextmanager
    def claim(self):
        # Hold the lock only while updating counters, never during model I/O.
        with self.lock:
            day = self.today()
            if day != self.day:
                self.day, self.calls = day, 0
            if self.active >= self.concurrent_limit or self.calls >= self.daily_limit:
                raise ProviderError("Study capacity reached. Please try again later.", 429)
            self.calls += 1
            self.active += 1
        try:
            yield
        finally:
            with self.lock:
                self.active -= 1


def create_app(*, provider=None, settings=None, allowed_origins=None, dist_dir=None,
               store=None, daily_chat_limit=2000, max_concurrent_chats=6):
    """Build an app without starting a listener; dependencies can be injected in tests."""
    settings = Settings.from_env() if settings is None else settings
    provider = ChatCompletionsProvider(settings) if provider is None else provider
    config = load_prompts()
    # Agents are stateless and can be shared across requests. Each request supplies
    # its own browser history; this is not server-owned participant session storage.
    agents = {s: ClarificationAgent(provider, s, config=config) for s in ("sequential", "batch")}
    @asynccontextmanager
    async def lifespan(app):
        # Production owns its database connection. Injected stores belong to tests
        # or callers, so this app must not close them on their behalf.
        owned_store = ResultStore() if store is None else None
        app.state.store = owned_store if owned_store is not None else store
        try:
            yield
        finally:
            if owned_store is not None:
                owned_store.close()

    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
    app.state.store = store
    capacity = ChatCapacity(daily_chat_limit, max_concurrent_chats)
    defaults = {"http://localhost:5173", "http://127.0.0.1:5173"}
    origins = defaults | {x.strip() for x in os.getenv("ALLOWED_ORIGINS", "").split(",") if x.strip()}
    if os.getenv("PUBLIC_ORIGIN"):
        origins.add(os.environ["PUBLIC_ORIGIN"].strip())
    app.add_middleware(RequestBoundary, allowed_origins=origins if allowed_origins is None else set(allowed_origins))

    @app.exception_handler(RequestValidationError)
    async def invalid_request(request, error):
        # Default validation errors can echo participant input; keep them generic.
        return JSONResponse({"error": "Invalid request fields or JSON."}, 400)

    @app.get("/api/health")
    def health():
        # This is process liveness/configuration, not an upstream readiness probe.
        return {"ok": True, "configured": True, "model": settings.model}

    @app.post("/api/results")
    def save_results(body: ResultRequest):
        if body.result.condition != STUDY_STRATEGIES[body.result.scenario]:
            return JSONResponse({"error": "Invalid scenario or condition."}, 400)
        if app.state.store is None:
            return JSONResponse({"error": "Result storage is unavailable. Please retry later."}, 503)
        try:
            return app.state.store.save(str(body.participantId), body.result.model_dump())
        except ResultConflict:
            return JSONResponse({"error": "This scenario was already submitted with different answers."}, 409)
        except Exception:
            # Database paths and participant data must not appear in error bodies.
            return JSONResponse({"error": "Could not save your responses. Please retry."}, 503)

    @app.post("/api/chat")
    async def chat(body: ChatRequest):
        strategy = STUDY_STRATEGIES[body.scenarioId]
        try:
            # Model HTTP calls are synchronous; keep them off the async event loop
            # so one participant does not block unrelated request handling.
            with capacity.claim():
                result = await run_in_threadpool(agents[strategy].reply, body.messages)
            return result.model_dump()
        except ValueError:
            return JSONResponse({"error": "Invalid conversation history."}, 400)
        except ProviderError as error:
            return JSONResponse({"error": str(error)}, error.status)

    @app.api_route("/api/{path:path}", methods=["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"])
    def unknown_api(path: str):
        return JSONResponse({"error": "API route not found."}, 404)

    # Mount only the built public assets, never the repository root or .env.
    dist = ROOT / "dist" if dist_dir is None else dist_dir
    if dist.is_dir():
        app.mount("/", StaticFiles(directory=dist, html=True), name="frontend")
    return app
