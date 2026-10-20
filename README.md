# Clarity — Human–AI Conversation Study

React/Vite participant interface, Python/FastAPI backend, and **one Python agent** selected with `strategy="sequential"` or `strategy="batch"`. Web and CLI share the implementation and prompts. The backend calls a **gpt-oss-120b inference server** through OpenAI-compatible Chat Completions; it does not call OpenAI's hosted Responses API.

## Setup

Use Python 3.12+ and Node.js 24 LTS (or the versions allowed in `package.json`). Node is needed to build/develop the UI, not to serve an already-built app.

```sh
cd /home/exouser/Agent-Clarification-Strategy
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.lock
cp .env.example .env  # only if .env does not already exist
```

Set `LLM_BASE_URL` to your inference server's `/v1` URL and `LLM_MODEL` to its exact served model identifier. Defaults are `https://llm.jetstream-cloud.org/gpt-oss-120b/v1` and `gpt-oss-120b`, using Jetstream’s managed inference service directly from your VM. No key is needed for direct access from the Jetstream network. `LLM_API_KEY` is optional and belongs to your inference service, not necessarily OpenAI. Existing `OPENAI_API_KEY` / `OPENAI_MODEL` variables are intentionally not used. Secrets stay in ignored `.env`; never use a `VITE_` variable for a key. Environment variables override `.env`.

The CS 562 VM serves the frontend/backend and calls Jetstream’s managed GPU service. No GPU or model download is needed on this VM. Direct inference access is restricted to Jetstream/IU Research Cloud networks; run the CLI over SSH on the VM. A direct call from a laptop may return 401. Nothing here opens public ports or starts a persistent service automatically.

## Talk to either agent from the CLI

From the repo root, after configuring a working inference endpoint:

```sh
.venv/bin/python -m backend.cli --strategy sequential
.venv/bin/python -m backend.cli --strategy batch
```

Type your initial request and answer normally. Commands:

- `/skip`: skip the current sequential question; in batch mode, skip the list and proceed.
- `/refuse N`: decline a displayed question; other batch questions remain answerable.
- `/proceed`: finish using available information.
- `/stop`: stop without a model call.
- `/reset`: clear this CLI conversation.
- `/exit`: leave the CLI.

The task context comes entirely from your messages. To send one initial request without entering interactive mode:

```sh
.venv/bin/python -m backend.cli --strategy batch --message "Help plan my first Paris trip."
```

`--message` prints one initial JSON reply and exits; omit it for multi-turn conversations. `--base-url` and `--model` override endpoint settings. A model failure leaves CLI history unchanged; resend your message to retry. CLI history is in memory and is not saved automatically.

## Run the web app

```sh
npm ci
npm run dev
```

Open `http://127.0.0.1:5173`. Vite proxies `/api` to Python on `127.0.0.1:3001`. Separate terminals also work: `npm run dev:server` and `npm run dev:client`.

For a production build:

```sh
npm run build
.venv/bin/python -m backend.server
```

Open `http://127.0.0.1:3001`. Python serves only built `dist/` files and the API. Build the UI on another computer and copy `dist/` to this VM if Node is unavailable there. Node is unnecessary at runtime. `npm start` is an alias for the Python server. `npm run preview` is static-only without API proxying. Restart after changing `.env` or prompts.

The server binds to loopback. Participant access needs an HTTPS reverse proxy and an exact `ALLOWED_ORIGINS=https://your-study-host` value. Public firewall changes and service installation are separate deployment steps.

## Jetstream model service

The default configuration is ready for the managed service:

```dotenv
LLM_BASE_URL=https://llm.jetstream-cloud.org/gpt-oss-120b/v1
LLM_MODEL=gpt-oss-120b
LLM_API_KEY=
```

Jetstream documents token-free direct access from its VMs. The browser talks to this project's Python backend; only the backend calls inference, so participants do not need Jetstream accounts or GPU access. For CLI use on your laptop, SSH into this VM and run the commands there. See [Jetstream API access](https://docs.jetstream-cloud.org/inference-service/api/).

The adapter sends `messages`, `model`, `reasoning_effort`, `temperature`, `max_tokens`, and `response_format: json_schema`. Only final `message.content` is shown; reasoning content is not exposed. Truncated or malformed output is rejected. Defaults allow 90 seconds upstream and 135 seconds in the browser; `LLM_TIMEOUT_SECONDS` supports up to 120. There are no automatic upstream retries.

For an independently hosted vLLM endpoint, override both variables (for example `http://127.0.0.1:8000/v1` and `openai/gpt-oss-120b`). Self-hosting the weights requires suitable GPU hardware; OpenAI describes the model as fitting on an H100. That hardware requirement does not apply to this web VM when using the managed API. Do not point this model at `api.openai.com`. [Model documentation](https://developers.openai.com/api/docs/models/gpt-oss-120b)

## Code and prompts

```text
backend/agent.py       ClarificationAgent + AgentSession; independent of FastAPI
backend/provider.py    Configurable inference transport
backend/cli.py         Interactive and one-shot CLI
backend/api.py         HTTP API and static frontend serving
backend/server.py      Loopback server entry point
backend/config.py     Validated settings and safe YAML loading
config/agents.yaml    Original prompts, version, six-question budget
```

The original prompts were moved verbatim into YAML block strings, normalizing trailing newlines. Markdown prompt files are not inherently wrong; YAML groups named strategies with validated settings and keeps prose readable. There is one parameterized agent implementation, with separate prompts because the strategy rules differ.

`ClarificationAgent(provider, strategy).reply(messages)` accepts an injected provider implementing `complete(messages, schema)`. `AgentSession` owns CLI history and commits turns only after validation. The web adapter accepts the browser transcript as before.

Code enforces one question per sequential turn, one batch list, six total questions, no repeated exact question strings (case-insensitive), explicit proceed/stop controls, and no clarification after completion. Prompts govern adaptation, relevance, consent wording, and free-text user requests. Semantic behaviors require live evaluation: string/schema validation cannot prove that differently worded questions ask the same thing or that a question is not compound.

Clarification turns use a fixed skip/revise/proceed introduction so questions are not duplicated in free text. Leading list numbers are removed from model question strings because the UI and CLI render their own numbering. The original prompt text is preserved; these are transport/display rules shared by both strategies.

Per-question batch refusals are acknowledged without a model call until the participant submits answers, proceeds, or declines all remaining questions. Invalid model output produces a retryable error; it never silently changes models or strategies.

## API

- `GET /api/health`: process liveness and configured model. `configured: true` means an endpoint is configured, **not** that it is reachable or authorized.
- `POST /api/chat`: `{scenarioId, messages}` → `{text, questions, finished}`.
- Messages contain `role`, `text`, optional assistant `questions` / `finished`, optional user `refusedQuestion`, and optional user `action` (`proceed` / `stop`). Frontend presentation flags such as `auto` are ignored.
- The web API maps its four study IDs to strategies; it does not inject a scenario description into the model prompt.
- Client-supplied system messages, strategy overrides, malformed histories, oversized requests, and unrelated browser origins are rejected. Errors do not echo transcripts or provider bodies.

| Scenario | Strategy |
| --- | --- |
| `paris` | batch |
| `tokyo` | sequential |
| `retirement` | batch |
| `chicago` | sequential |

## Tests and scope

```sh
.venv/bin/python -m unittest discover -s tests/backend -v
npm run test:frontend
npm run build
```

`npm test` runs both suites. `npm run agent -- --strategy batch` is an optional CLI alias. Tests require no endpoint or credentials and make no model requests. See [tests/README.md](tests/README.md). `requirements.lock` pins the tested Python dependencies; `requirements.txt` lists direct bounds.

Transcripts, progress, and surveys remain in browser sessionStorage and can be exported. Survey answers are not sent to inference. This change does not add a research database, participant authentication, server-owned web history, rate limits, or durable ingestion. Browser-supplied history and origin checks cannot prevent custom clients from fabricating requests; add server-owned sessions and abuse controls before public research use. Model-request retention depends on the inference service.

The current study uses fixed scenario assignments/order and fictional sample answers; it is not counterbalanced. Live model quality, prompt adherence, concurrent participant capacity, and public HTTPS access need separate verification against the actual endpoint.
