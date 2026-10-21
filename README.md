# Clarity — Human–AI Conversation Study

React/Vite participant interface, Python/FastAPI backend, and **one Python agent** selected with `strategy="sequential"` or `strategy="batch"`. Web and CLI share the implementation and prompts. The backend calls a **gpt-oss-120b inference server** through OpenAI-compatible Chat Completions; it does not call OpenAI's hosted Responses API.

**Public study app:** [https://149.165.147.109.sslip.io](https://149.165.147.109.sslip.io). See [public HTTPS deployment](#make-the-web-app-public-jetstream-https) for setup and management.

## Setup

Use Python 3.12+ and Node.js 24 LTS (or the versions allowed in `package.json`). Node is needed to build/develop the UI, not to serve an already-built app.

```sh
cd /home/exouser/Agent-Clarification-Strategy
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.lock
cp .env.example .env  # only if .env does not already exist
```

Set `LLM_BASE_URL` to your inference server's `/v1` URL and `LLM_MODEL` to its exact served model identifier. Defaults are `https://llm.jetstream-cloud.org/gpt-oss-120b/v1` and `gpt-oss-120b`, using Jetstream’s managed inference service directly from your VM. No key is needed for direct access from the Jetstream network. `LLM_API_KEY` is optional and belongs to your inference service, not necessarily OpenAI. Existing `OPENAI_API_KEY` / `OPENAI_MODEL` variables are intentionally not used. Secrets stay in ignored `.env`; never use a `VITE_` variable for a key. Environment variables override `.env`.

The CS 562 VM serves the frontend/backend and calls Jetstream’s managed GPU service. No GPU or model download is needed on this VM. Direct inference access is restricted to Jetstream/IU Research Cloud networks; run the CLI over SSH on the VM. A direct call from a laptop may return 401. The setup and development commands do not expose the app publicly; the persistent HTTPS deployment is configured separately below.

Alternatively, after installing Python 3.12+ and a supported Node runtime, run `npm run setup`. It creates or reuses `.venv`, installs `requirements.lock`, installs the locked frontend dependencies, creates an empty `.env` without overwriting existing settings, and builds the UI. Set `PYTHON` if your Python executable has a different name.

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

For a local production build (the public VM already runs as a background service; use the management commands below instead of starting a second server on port 3001):

```sh
npm run build
.venv/bin/python -m backend.server
```

Open `http://127.0.0.1:3001`. Python serves only built `dist/` files and the API. Build the UI on another computer and copy `dist/` to this VM if Node is unavailable there. Node is unnecessary at runtime. `npm start` is an alias for the Python server. `npm run preview` is static-only without API proxying. Restart after changing `.env` or prompts.

The Python server binds to loopback. Public participants reach it through Caddy, which handles HTTPS as described below.

## Make the web app public (Jetstream HTTPS)

### Current deployment

Share **[https://149.165.147.109.sslip.io](https://149.165.147.109.sslip.io)** with participants. This is already configured on the VM; you do not need to rerun setup, start Python manually, keep SSH open, or use `npm run share`.

```text
Participant browser → HTTPS :443 → Caddy → Python 127.0.0.1:3001
                                           ├─ built React files in dist/
                                           ├─ Jetstream gpt-oss-120b requests
                                           └─ submitted results in data/study.sqlite
```

Caddy redirects HTTP to HTTPS and manages certificate renewal. Python and Caddy run as systemd services enabled at boot. Closing an SSH session does not stop them; the VM itself must remain running. The sslip.io hostname resolves to the embedded floating IP, so changing that IP requires updating the hostname and configuration.

Configuration files are kept in this repo:

- [`deployment/Caddyfile`](deployment/Caddyfile): public hostname and reverse proxy.
- [`deployment/clarity-study.service`](deployment/clarity-study.service): Python startup, allowed public origin, restart policy, and filesystem permissions.
- [`deployment/README.md`](deployment/README.md): deployment details and configuration update commands.

### First-time setup on a VM

These steps document how to reproduce the deployment. **They are already completed on the current VM.** The configuration files contain this VM's hostname, `exouser` account, and `/home/exouser/Agent-Clarification-Strategy` path. Update those values, including `PUBLIC_ORIGIN`, `ALLOWED_ORIGINS`, and the writable data path, before using them on another machine.

1. Complete the Python setup and frontend build above. The server needs `.venv/`, `requirements.lock`, and the built `dist/` directory. If Node is unavailable on the VM, build on another computer and copy `dist/` to the repo on the VM.
2. Choose a hostname that resolves to the VM's public IP. Allow inbound TCP **80 and 443** in the Jetstream security group and any host firewall. Keep Python port **3001** private; participants use HTTPS on 443.
3. Install Caddy using its [official Ubuntu instructions](https://caddyserver.com/docs/install#debian-ubuntu-raspbian):

```sh
# On the VM: install the official Caddy package and its signing key.
sudo apt-get install -y curl gnupg
curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key | sudo gpg --batch --yes --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo chmod 0644 /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list
sudo apt-get update
sudo apt-get install -y caddy
```

4. Back up any existing `/etc/caddy/Caddyfile` before replacing it. Stop any manually started study server on port 3001 with Ctrl+C in its terminal. Install the configurations from the repo root:

```sh
cd /home/exouser/Agent-Clarification-Strategy
# The service permits database writes in this directory, which must exist.
mkdir -p data
sudo install -m 0644 deployment/Caddyfile /etc/caddy/Caddyfile
sudo install -m 0644 deployment/clarity-study.service /etc/systemd/system/clarity-study.service
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemd-analyze verify /etc/systemd/system/clarity-study.service
sudo systemctl daemon-reload
sudo systemctl enable --now clarity-study caddy
sudo systemctl reload caddy
```

5. Confirm both services are active and check HTTPS from a device outside the VM. Caddy may need a short time to obtain its first certificate:

```sh
sudo systemctl is-active clarity-study caddy
curl --fail https://149.165.147.109.sslip.io/api/health
```

The health endpoint confirms the Python app is running; it does not test inference. Open the public page, begin a conversation to check the model connection, and verify a submitted reflection is saved. The current deployment has been checked for valid HTTPS, frontend assets, model responses, and SQLite saving; the synthetic verification record was removed.

### Manage and update the public app

Run these commands after connecting to the VM with SSH:

```sh
# Check or restart the app without keeping a terminal attached.
sudo systemctl status clarity-study caddy
sudo systemctl restart clarity-study

# Inspect service logs when startup, model access, or HTTPS fails.
sudo journalctl -u clarity-study -n 50 --no-pager
sudo journalctl -u caddy -n 50 --no-pager
```

After Python, prompt, or `.env` changes, restart `clarity-study`. After frontend changes, rebuild `dist/` with `npm run build` on a computer with Node and deploy the updated files. No separate Vite server is needed for public access. If you change the hostname or service settings, apply the configuration update commands in [`deployment/README.md`](deployment/README.md).

To stop public access, use `sudo systemctl stop caddy`; resume it with `sudo systemctl start caddy`. To stop Python too, use `sudo systemctl stop clarity-study`. Stopping services does not remove results. Preserve and back up `data/`; SQLite uses WAL mode, so use SQLite backup tooling or back up with the app stopped.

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
backend/storage.py    SQLite submission storage compatible with the Node export tool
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
- `POST /api/results`: validates and saves a submitted round to local SQLite; no public results-reading route is exposed.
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

Progress is cached in browser sessionStorage. Submitted rounds are saved to local SQLite before the interface advances and can be exported. Survey answers are not sent to inference. Main’s process-local caps of 2,000 chat calls per UTC day and six concurrent calls are retained in Python; they reset on process restart. Participant authentication and server-owned conversation history are not implemented. Browser-submitted results remain unverified research evidence. Model-request retention depends on the inference service.

The current study uses fixed scenario assignments/order and is not counterbalanced. Main’s simplified interface removes preset profile details and sample answers. Live model quality, prompt adherence, and concurrent participant capacity need separate evaluation against the actual endpoint. Public HTTPS access was verified for the deployment above.

## Collect participant results locally

Each reflection now POSTs its transcript, six ratings, optional comment, scenario and strategy to `/api/results`. The backend confirms a SQLite write before the UI advances. A random participant UUID groups four scenario records. Duplicate submissions of the same result are idempotent; different answers for an already-saved participant/scenario return 409 rather than overwriting data. Saving failures leave the form available for retry. Unsubmitted conversations are not saved to the database.

Database: `data/study.sqlite` (`results` table, one row per participant/scenario; `result_json` holds the JSON). SQLite uses WAL mode, so back up the directory with the app stopped or use SQLite's backup tooling. The database and exports are gitignored and outside the static web directory. There is no public results-reading API.

```sh
npm run export
```

This creates `exports/results-<timestamp>.json`, including partial studies. Four distinct scenarios for a participant mean a completed study. Keep the exported files private.

## Alternative: temporary sharing using ngrok

This is optional and is not needed for the public HTTPS deployment above. Use it when you want a separate temporary tunnel instead.

Ensure ngrok is installed and authenticated, and old study/ngrok processes are stopped. Jetstream inference works without a token when the Python backend runs on a Jetstream VM. Other endpoints may need LLM_API_KEY. Then run:

```sh
npm run share
```

To use the same URL on each restart, copy your account's assigned/reserved domain from https://dashboard.ngrok.com/domains and add this to `.env`:

```dotenv
NGROK_URL=https://YOUR-ASSIGNED-DOMAIN.ngrok-free.app
```

Use the exact domain shown in your account (it may have a different suffix). Do not invent a domain or assume an old randomly generated URL is reserved. `npm run share` passes this origin as ngrok's `--url` and still configures the backend automatically. If ngrok rejects the domain, startup fails instead of silently switching to another URL. Leaving `NGROK_URL` unset preserves the default behavior. A fixed address does not keep the app online after the local server/tunnel stops.

The command checks ports, builds the frontend, starts ngrok, discovers its HTTPS URL, and starts the local Python server with the correct `PUBLIC_ORIGIN`. It prints the shareable URL once the local server is ready. Readiness checks only that the backend is running; model access is not checked and no inference request is made. To test saving even when inference is unavailable, begin a scenario, select **End & reflect** after the chat error appears, fill all six ratings, and submit. The webpage and API share port **3002** (override with `SHARE_PORT`). There is no need to run `npm run dev` or copy a URL into a command.

Keep this terminal, computer and internet connection running during collection; prevent sleep. Press **Ctrl+C** once to stop both processes. Restart with `npm run share` after changing `.env` or source files. If the public URL changes, send participants the newly printed URL. Port conflicts produce a clear message; the script does not terminate unrelated processes. ngrok's local request inspection is disabled. Depending on the ngrok account/browser, a visit-site interstitial may appear.

This is a public pilot link: anyone with access can submit fabricated results or consume the study's inference capacity. A process-local cap limits chat to 2,000 requests per UTC day and six concurrent requests; it resets on restart and does not replace account billing limits or participant authentication. Results are client-submitted, not server-verified research evidence. Progress is browser-tab scoped; clearing storage or using another tab can produce a new participant. The study order remains fixed.

## Participant entry and JSON format

Participants first see a concise study description and must click **I agree — continue** before entering the scenarios. Every page load or refresh shows the study homepage first. Clicking Agree resumes the saved scenario, conversation, or reflection without clearing participant data. The interface uses a single column with one scenario progress indicator.

Both `npm run export` and the participant download group JSON by participant UUID:

```json
{
  "participant-uuid": {
    "results": {
      "paris": { "condition": "batch", "messages": [], "ratings": {}, "comment": "", "submitted_at": "..." },
      "tokyo": { "condition": "sequential", "messages": [], "ratings": {}, "comment": "", "submitted_at": "..." }
    }
  }
}
```

Researcher exports include database submission timestamps; browser downloads omit those timestamps. SQLite still stores one row per submitted scenario for safe incremental saves; existing data does not need migration. Re-export to get the grouped format; older export files are unchanged.
