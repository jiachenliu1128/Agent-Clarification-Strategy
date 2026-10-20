# Clarity — Human–AI Conversation Study

React + Vite frontend with a Node.js / Express backend and OpenAI Responses API. Use Node.js 24 LTS (Node.js 22.13+ on the 22.x line is also supported). The test tools require this newer runtime.

## Setup on another computer

1. Install **Node.js 24 LTS** (includes npm), download or clone this project, and open a terminal in the project directory.
2. Install dependencies and build:

```sh
npm run setup
```

The setup script works without an existing `node_modules` directory. It checks the Node version, installs locked dependencies with `npm ci`, creates `.env` from `.env.example` without overwriting existing settings, and builds the webpage. Installation requires internet access. If it fails, resolve the reported error and rerun the command. Stop development servers before reinstalling dependencies.

3. Start local development:

```sh
npm run dev
```

Open http://127.0.0.1:5173. Alternatively, run `npm start` and open http://127.0.0.1:3001 to use the built webpage.

AI chat requires `OPENAI_API_KEY` in the local `.env` file. Without a key, you can still test the webpage and survey saving. SQLite is created automatically when the backend first starts; no separate database installation is needed. Each computer has its own database, which is not automatically synchronized with other computers.

For public sharing, install ngrok on that computer and configure your account's authtoken, then run `npm run share`. For a fixed URL, set `NGROK_URL` in `.env` to your own account's assigned domain. Do not copy another person's key or domain configuration. Local `.env` files, databases, and exports are not distributed through Git.

Restart after editing `.env`. Stop old processes first if the ports are occupied.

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

Scenarios provide only a goal. Budget, duration, preferences, and financial circumstances are elicited during the conversation, not predetermined. Both strategies have a six-question total budget; sequential output is capped at one question per response. Batch asks its list once. Each question has a `refuse to answer` button; the visible message remains `I refuse to answer this question` and carries the specific declined question as context. A single batch refusal leaves other questions available. The integration prompt explicitly defines this UI behavior in addition to the original Batch prompt. Proceeding or submitting the remaining answer requests a recommendation.

The model controls completion via `finished`; no question-mark parsing is used. Network and API failures display an actionable error and a retry button. Retry reuses the pending message without duplicating it. Reloading a pending conversation also allows retry. A request that timed out after provider processing may still have incurred usage; this prototype does not guarantee exactly-once upstream execution.

## Data and scope

`.env` and its variants are gitignored; `.env.example` is safe to commit. Never use a `VITE_` prefix for the key. The backend serves only `dist/`, binds to loopback, limits request size and transcript length, validates messages, rejects unrelated browser origins, and sanitizes error responses. It does not log keys or transcripts.

Chat history is sent through the Node backend to OpenAI on each turn. Survey answers are sent to the local results API, not to OpenAI. Current progress is cached in browser sessionStorage; submitted rounds are also saved in local SQLite and can be exported. SQLite stores submitted rounds locally; there is no participant authentication. The transcript is client-supplied: for a controlled/public study, add authenticated sessions and server-owned history, rate limits, participant consent and durable storage as needed. `store: false` is a Responses API setting, not a blanket promise about provider data retention.

The scenario order is fixed, not counterbalanced. Surveys remain prototype items. Real AI output is generated now; old mock-session storage is not loaded. The interface does not offer preset profile details or sample answers.

## Validation

All tests live in `tests/`. See [tests/README.md](tests/README.md) for the coverage matrix, mock boundaries, and limitations.

- `npm test`: backend HTTP integration tests and frontend React interaction tests.
- `npm run test:backend` / `npm run test:frontend`: run one suite.
- `npm run test:watch`: watch frontend tests.
- `npm run test:coverage`: backend suite plus frontend HTML coverage in `coverage/frontend/`.
- `npm run build`: validate the production bundle.

Tests require no API key and make no OpenAI requests. Backend tests bind temporary local ports; frontend tests use jsdom with mocked fetch. Live model behavior and browser layout remain separate checks.

API references: [Responses structured outputs](https://developers.openai.com/api/docs/guides/structured-outputs), [GPT-4.1 mini](https://developers.openai.com/api/docs/models/gpt-4.1-mini).

## Collect participant results locally

Each reflection now POSTs its transcript, six ratings, optional comment, scenario and strategy to `/api/results`. The backend confirms a SQLite write before the UI advances. A random participant UUID groups four scenario records. Duplicate submissions of the same result are idempotent; different answers for an already-saved participant/scenario return 409 rather than overwriting data. Saving failures leave the form available for retry. Unsubmitted conversations are not saved to the database.

Database: `data/study.sqlite` (`results` table, one row per participant/scenario; `result_json` holds the JSON). SQLite uses WAL mode, so back up the directory with the app stopped or use SQLite's backup tooling. The database and exports are gitignored and outside the static web directory. There is no public results-reading API.

```sh
npm run export
```

This creates `exports/results-<timestamp>.json`, including partial studies. Four distinct scenarios for a participant mean a completed study. Keep the exported files private.

## Share using ngrok

Ensure ngrok is installed and authenticated, and old study/ngrok processes are stopped. An API key is not required to test sharing and saving; it is only needed for AI chat. Then run:

```sh
npm run share
```

To use the same URL on each restart, copy your account's assigned/reserved domain from https://dashboard.ngrok.com/domains and add this to `.env`:

```dotenv
NGROK_URL=https://YOUR-ASSIGNED-DOMAIN.ngrok-free.app
```

Use the exact domain shown in your account (it may have a different suffix). Do not invent a domain or assume an old randomly generated URL is reserved. `npm run share` passes this origin as ngrok's `--url` and still configures the backend automatically. If ngrok rejects the domain, startup fails instead of silently switching to another URL. Leaving `NGROK_URL` unset preserves the default behavior. A fixed address does not keep the app online after the local server/tunnel stops.

The command checks ports, builds the frontend, starts ngrok, discovers its HTTPS URL, and starts the local Node server with the correct `PUBLIC_ORIGIN`. It prints the shareable URL once the local server is ready. Readiness checks only that the backend is running; no API key is checked and no OpenAI request is made. To test saving without a key, begin a scenario, select **End & reflect** after the chat error appears, fill all six ratings, and submit. The webpage and API share port **3002** (override with `SHARE_PORT`). There is no need to run `npm run dev` or copy a URL into a command.

Keep this terminal, computer and internet connection running during collection; prevent sleep. Press **Ctrl+C** once to stop both processes. Restart with `npm run share` after changing `.env` or source files. If the public URL changes, send participants the newly printed URL. Port conflicts produce a clear message; the script does not terminate unrelated processes. ngrok's local request inspection is disabled. Depending on the ngrok account/browser, a visit-site interstitial may appear.

This is a public pilot link: anyone with access can submit fabricated results or consume the study's API quota. A process-local cap limits chat to 2,000 requests per UTC day and six concurrent requests; it resets on restart and does not replace account billing limits or participant authentication. Results are client-submitted, not server-verified research evidence. Progress is browser-tab scoped; clearing storage or using another tab can produce a new participant. The study order remains fixed.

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
