# Clarity — Human–AI Conversation Study

React + Vite frontend with a Node.js / Express backend and OpenAI Responses API. Use Node.js 24 LTS (Node.js 22.13+ on the 22.x line is also supported). The test tools require this newer runtime.

## Setup

Create `.env` in the project root (see `.env.example`):

```dotenv
OPENAI_API_KEY=your_key_here
# Optional; default is gpt-4.1-mini
OPENAI_MODEL=gpt-4.1-mini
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
- `POST /api/chat`: `{ scenarioId, messages }` → `{ text, questions, finished }`.
- Messages have `role` (`user` or `assistant`), `text`, optional assistant `questions`, and optional user `refusedQuestion`.
- Uses the official OpenAI Node SDK and Responses API, structured JSON output, `store: false`, 45-second upstream timeout, and no automatic SDK retries.
- Models must support Responses API and strict structured outputs. A configured key is not evidence of model access or available quota.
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

`.env` and its variants are gitignored; `.env.example` is safe to commit. Never use a `VITE_` prefix for the key. The backend serves only `dist/`, binds to loopback, limits request size and transcript length, validates messages, rejects unrelated browser origins, and sanitizes error responses. It does not log keys or transcripts.

Chat history is sent through the Node backend to OpenAI on each turn. Survey answers are not sent to the API. Current progress, transcripts, and surveys remain in browser sessionStorage and can be exported as JSON on completion. There is no database, authentication, public deployment, or research-data ingestion endpoint. The transcript is client-supplied: for a controlled/public study, add authenticated sessions and server-owned history, rate limits, participant consent and durable storage as needed. `store: false` is a Responses API setting, not a blanket promise about provider data retention.

The scenario order is fixed, not counterbalanced. Surveys remain prototype items. Real AI output is generated now; old mock-session storage is not loaded. The current interface still offers fictional sample answers to help demonstrate the UI; these are not personalized to dynamically generated questions.

## Validation

All tests live in `tests/`. See [tests/README.md](tests/README.md) for the coverage matrix, mock boundaries, and limitations.

- `npm test`: backend HTTP integration tests and frontend React interaction tests.
- `npm run test:backend` / `npm run test:frontend`: run one suite.
- `npm run test:watch`: watch frontend tests.
- `npm run test:coverage`: backend suite plus frontend HTML coverage in `coverage/frontend/`.
- `npm run build`: validate the production bundle.

Tests require no API key and make no OpenAI requests. Backend tests bind temporary local ports; frontend tests use jsdom with mocked fetch. Live model behavior and browser layout remain separate checks.

API references: [Responses structured outputs](https://developers.openai.com/api/docs/guides/structured-outputs), [GPT-4.1 mini](https://developers.openai.com/api/docs/models/gpt-4.1-mini).
