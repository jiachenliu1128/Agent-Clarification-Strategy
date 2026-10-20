"""HTTP adapter connecting the React study interface to the Python agent.

Creates the FastAPI app, validates incoming chat requests, selects the study
condition, and returns structured replies. It also bounds request bodies,
checks browser origins, and serves the built frontend from dist/. Web history
is supplied by the browser; this file does not implement participant storage."""

import os
from typing import Annotated, Literal

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool

from .agent import ClarificationAgent
from .config import ROOT, Settings, load_prompts
from .models import Message
from .provider import ChatCompletionsProvider, ProviderError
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


def create_app(*, provider=None, settings=None, allowed_origins=None, dist_dir=None):
    """Build an app without starting a listener; dependencies can be injected in tests."""
    settings = Settings.from_env() if settings is None else settings
    provider = ChatCompletionsProvider(settings) if provider is None else provider
    config = load_prompts()
    # Agents are stateless and can be shared across requests. Each request supplies
    # its own browser history; this is not server-owned participant session storage.
    agents = {s: ClarificationAgent(provider, s, config=config) for s in ("sequential", "batch")}
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    defaults = {"http://localhost:5173", "http://127.0.0.1:5173"}
    origins = defaults | {x.strip() for x in os.getenv("ALLOWED_ORIGINS", "").split(",") if x.strip()}
    app.add_middleware(RequestBoundary, allowed_origins=origins if allowed_origins is None else set(allowed_origins))

    @app.exception_handler(RequestValidationError)
    async def invalid_request(request, error):
        # Default validation errors can echo participant input; keep them generic.
        return JSONResponse({"error": "Invalid scenario, messages, or JSON request."}, 400)

    @app.get("/api/health")
    def health():
        # This is process liveness/configuration, not an upstream readiness probe.
        return {"ok": True, "configured": True, "model": settings.model}

    @app.post("/api/chat")
    async def chat(body: ChatRequest):
        strategy = STUDY_STRATEGIES[body.scenarioId]
        try:
            # Model HTTP calls are synchronous; keep them off the async event loop
            # so one participant does not block unrelated request handling.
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
