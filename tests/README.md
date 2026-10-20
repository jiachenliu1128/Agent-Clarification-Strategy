# Automated tests

Tests do not require a real API key or make OpenAI requests. Node.js 24 LTS is recommended; Node.js 22.13+ on the 22.x line is also supported.

## Commands

```sh
npm test                 # Backend and frontend suites
npm run test:backend     # HTTP API and backend utility tests
npm run test:frontend    # React interaction tests
npm run test:watch       # Frontend watch mode
npm run test:coverage    # Backend tests and frontend coverage
npm run build            # Production build validation
```

Install dependencies first. No development server or `.env` file is required for the API and frontend suites. Backend HTTP tests use temporary loopback ports allocated by the operating system and close them afterward; they do not occupy development ports 3001 or 5173. Restricted sandboxes must allow local listeners. Share-launcher tests supply explicit environment overrides and fail before starting external services.

## Files

- `backend/app.test.js`: real Express HTTP requests with an injected fake OpenAI client.
- `backend/storage.test.js`: SQLite persistence, duplicate submissions, participant isolation, overwrite protection, and submission requests with a configured HTTPS origin.
- `backend/results-export.test.js`: participant-grouped JSON exports.
- `backend/share.test.js` and `backend/share-config.test.js`: launcher preflight failures and fixed-domain arguments.
- `backend/setup.test.js`: supported Node versions and preservation of existing environment files.
- `frontend/app.test.jsx`: real React components operated through Vitest, React Testing Library, and user-event in jsdom.
- `frontend/setup.js`: DOM, sessionStorage, and mock cleanup, plus a replacement for scrolling that jsdom does not implement.

## Coverage

| Area | Checks | Mock boundary |
| --- | --- | --- |
| Homepage | Agreement before scenarios, homepage on reload, progress preserved | Frontend fetch |
| Four scenarios | Briefs, automatic openings, scenario IDs, isolated histories, no preset profile answers | Frontend fetch |
| Conversation | Text input, Enter, Shift+Enter, input composition, empty messages, completion and follow-up | Frontend fetch |
| Refusal | Exact refusal text and question context, remaining batch questions, next sequential question, duplicate-click prevention | Frontend fetch / backend provider |
| Flow controls | Skip, proceed, early completion, pending-request controls | Frontend fetch |
| Recovery | API errors, network failures, timeouts, non-JSON responses, invalid replies, retry without duplicate messages | Frontend fetch |
| Session | Reload recovery, pending-message recovery, invalid-state fallback | Browser sessionStorage |
| Survey | Six required ratings, optional comments, back navigation, next-round reset, all four rounds | React state is not mocked |
| Completion | Thank-you page, grouped JSON download, restart confirmation and cancellation | Blob / URL / download click |
| Prompts | Strategy mapping, scenario topics, no preset participant answers, history order, model parameters | Fake OpenAI client |
| Question budget | Six-question total, per-turn limits, invalid model response rejection | Fake OpenAI client |
| API validation | Scenario, roles, field lengths, transcript size, JSON, request body limits | No external service |
| API errors | Missing key, authentication, quota, timeout, connection failures, incomplete output, sanitized errors | Fake OpenAI client |
| Local service | Health, no-store headers, unknown routes, origins, blocked environment and source files | No external service |
| Saving | Form retained on failure, same participant on retry, SQLite reopen, deduplication, no public reads | Temporary SQLite files / in-memory databases |
| Help | Open and dismiss without changing progress | None |

The HTML coverage report is at `coverage/frontend/index.html`. Coverage percentages describe frontend source only; backend integration results are not combined into that percentage.

## Limits

jsdom tests verify interaction logic, not CSS layout, mobile appearance, native downloads, or browser compatibility. Controlled model responses test request and response handling; they do not establish that a real model follows every natural-language instruction. Real API credentials, billing, model access, output quality, ngrok connectivity, and deployment environment loading require separate integration checks.

For new tests, inject a fake OpenAI client and mock frontend `fetch`. Do not read real secrets or import the listening server entry point into API tests. Setup tests use temporary environment files; share tests must remain isolated from actual network services.
