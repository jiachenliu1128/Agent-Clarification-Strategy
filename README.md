# Clarity — Human–AI Conversation Study

React + Vite frontend, Node.js / Express backend, and SQLite study storage. The backend supports Jetstream's OpenAI-compatible Chat Completions API or the OpenAI Responses API. Use Node.js 24 LTS (Node.js 22.13+ on the 22.x line is also supported).

## Setup

Copy `.env.example` to `.env` in the project root. On the authorized Jetstream VM, use:

```dotenv
JETSTREAM_MODEL=gpt-oss-120b
JETSTREAM_BASE_URL=https://llm.jetstream-cloud.org/gpt-oss-120b/v1/
# Optional; default is data/clarity.sqlite
DATABASE_PATH=data/clarity.sqlite
PORT=3001
```

```sh
npm install
npm run dev
```

Open http://127.0.0.1:5173. This starts both the frontend and backend. Restart after editing `.env`. Stop any old Vite instance first if port 5173 is occupied.

Separate terminals are also supported: `npm run dev:server` and `npm run dev:client`.

For a built local app: `npm run build` then `npm start`; open http://127.0.0.1:3001. `npm run preview` previews static assets only and does not proxy API requests; use `npm start` for the full application.

## API and model behavior

- `GET /api/health`: readiness, key-presence boolean, and configured model; never the key.
- `POST /api/chat`: `{ sessionId, scenarioId, messages, retry? }` → `{ text, questions, finished }`; saves the submitted chat and model reply. `retry: true` records a retry without duplicating the pending user message.
- `POST /api/end`: `{ sessionId, scenarioId, messages, endReason }` → `{ saved: true }`; saves the final transcript and `completed` or `early_end` immediately, even if the participant has not submitted a reflection.
- `POST /api/reflection`: `{ sessionId, scenarioId, messages, ratings, comment, endReason? }` → `{ saved: true }`; saves the transcript and six 1–5 ratings atomically.
- Messages have `role` (`user` or `assistant`), `text`, optional assistant `questions` and `finished`, optional user `refusedQuestion`, and optional user `action` (`opening`, `answer`, `refuse`, `skip`, `proceed`, `followup`).
- With `JETSTREAM_BASE_URL` and `JETSTREAM_MODEL`, uses the OpenAI SDK's Chat Completions endpoint with structured JSON output. Without them, `OPENAI_API_KEY` selects the OpenAI Responses API (`store: false`).
- The configured model must support the corresponding endpoint and structured outputs. A configured URL or key is not evidence of model access or available quota.
- The server reads `System_Prompts/Batch.md` and `Sequential.md`. The client cannot choose a system prompt, strategy, or model.

| Order | Context | Scenario ID | Strategy |
| --- | --- | --- | --- |
| 1 | Travel | paris | Batch |
| 2 | Travel | tokyo | Sequential |
| 3 | Financial | retirement | Batch |
| 4 | Financial | chicago | Sequential |

Agents receive the scenario topic but not the fictional profile answers. Both strategies have a six-question total budget; sequential output is capped at one question per response. Batch asks its list once. Each question has a `refuse to answer` button; the visible message remains `I refuse to answer this question` and carries the specific declined question as context. A single batch refusal leaves other questions available. The integration prompt explicitly defines this UI behavior in addition to the original Batch prompt. Proceeding or submitting the remaining answer requests a recommendation.

The model controls completion via `finished`; no question-mark parsing is used. Network and API failures display an actionable error and a retry button. Retry reuses the pending message without duplicating it. Reloading a pending conversation also allows retry. A request that timed out after provider processing may still have incurred usage; this prototype does not guarantee exactly-once upstream execution.

## Data and scope

`.env`, its variants, and `data/` are gitignored; `.env.example` is safe to commit. Never use a `VITE_` prefix for a key. The backend serves only `dist/`, binds to loopback, limits request size and transcript length, validates messages, rejects unrelated browser origins, and sanitizes error responses. It does not log keys or transcripts.

Each browser tab gets a random session ID. The backend saves each submitted chat turn and assistant reply in SQLite at `data/clarity.sqlite` on the machine running the backend (or `DATABASE_PATH`). When a participant ends a conversation, its ending is saved immediately; when they submit a reflection, the backend saves six ratings, an optional comment, and the latest transcript before moving to the next scenario. The tables are `conversations` and `reflections`, keyed by session ID and scenario ID. `conversations.messages_json` holds the latest full transcript with user actions; `end_reason`, `ended_at`, `retry_count`, `error_count`, and `last_error_status` record other study branches. This is a latest-transcript record, not a separate immutable row per turn. Model errors are counted without storing provider error text. Existing database rows are preserved when the extra columns are added. Browser `sessionStorage` still supports reload recovery, and completion offers a JSON download. Older conversations made before database storage began are not retroactively stored; submitting an existing reflection sends its transcript to SQLite.

The database file is on the server, not in GitHub or the participant's browser. For the CS562 VM setup it is `~/cs598/Agent-Clarification-Strategy-main/data/clarity.sqlite`. To check counts on that VM, run from the project directory:

```sh
node --input-type=module -e "import {DatabaseSync} from 'node:sqlite'; const db=new DatabaseSync('data/clarity.sqlite'); console.log(db.prepare('SELECT scenario_id, COUNT(*) AS conversations FROM conversations GROUP BY scenario_id').all()); console.log(db.prepare('SELECT scenario_id, COUNT(*) AS reflections FROM reflections GROUP BY scenario_id').all()); db.close()"
```

To inspect the latest branch of each session, use `SELECT scenario_id, strategy, end_reason, retry_count, error_count, messages_json FROM conversations;`. Reflections can be matched on `(session_id, scenario_id)`. A conversation without `end_reason` is still in progress or was created before branch tracking.

This is still a loopback-only research prototype without participant login or server-owned chat history: the browser supplies the transcript and a random session ID. Before public deployment or real participant collection, add consent, authenticated sessions, access control, retention/deletion rules, and rate limits. `store: false` is a Responses API setting, not a blanket promise about provider data retention.

The scenario order is fixed, not counterbalanced. Surveys remain prototype items. Real AI output is generated now; old mock-session storage is not loaded. The current interface still offers fictional sample answers to help demonstrate the UI; these are not personalized to dynamically generated questions.

## Validation

All tests live in `tests/`. See [tests/README.md](tests/README.md) for the coverage matrix, mock boundaries, and limitations.

- `npm test`: backend HTTP integration tests and frontend React interaction tests.
- `npm run test:backend` / `npm run test:frontend`: run one suite.
- `npm run test:watch`: watch frontend tests.
- `npm run test:coverage`: backend suite plus frontend HTML coverage in `coverage/frontend/`.
- `npm run build`: validate the production bundle.

Tests require no API key and make no model requests. Backend tests bind temporary local ports and use in-memory SQLite; frontend tests use jsdom with mocked fetch. Live model behavior and browser layout remain separate checks.

API references: [Responses structured outputs](https://developers.openai.com/api/docs/guides/structured-outputs), [GPT-4.1 mini](https://developers.openai.com/api/docs/models/gpt-4.1-mini).
