# Tests

Install `requirements.lock` in `.venv` and frontend dependencies with `npm ci`.

```sh
npm test
npm run test:backend
npm run test:frontend
npm run test:watch
npm run test:coverage
npm run build
```

The Python backend command is `.venv/bin/python -m unittest discover -s tests/backend -v`. `npm run test:backend` also runs main’s Node tooling tests with `node --test tests/backend/*.test.js`. Model tests do not read `.env` or use real credentials. Sharing-script tests stop before creating any real services. Backend tests inject providers or `httpx.MockTransport`; API tests use FastAPI's in-process client. CLI tests drive the actual interaction loop with injected input/output and use the same agent as HTTP requests.

| Suite | Checks |
| --- | --- |
| `backend/test_agent.py` | Original prompts, sequential multi-turn history, question budget, one batch list, refusals, proceed/stop, follow-ups, invalid output, failure recovery, CLI, config |
| `backend/test_provider.py` | Wire format, auth, final-channel handling, truncated/refused/malformed output, sanitized errors, timeout, no redirects/retries |
| `backend/test_api.py` | Four scenarios, server-owned strategy, input/body limits, origins including HTTPS, safe errors, static-file boundaries, batch refusal flow |
| `backend/test_storage.py` | SQLite persistence, API validation, deduplication/conflicts, failure recovery, startup/shutdown, daily and concurrent caps |
| `backend/*.test.js` | Setup and Python runtime paths, ngrok argument validation/failure handling, grouped exports, Node/Python SQLite compatibility |
| `frontend/app.test.jsx` | Scenario flow, messages, examples, refusals, skip/proceed, completion, retry, session restoration, surveys, export/reset, help |

Frontend tests use Vitest/jsdom, React Testing Library, and mocked `fetch`. Coverage remains frontend-only in `coverage/frontend/`.

Tests verify application contracts, not LLM semantic quality. Before recruitment, test both strategies on the real endpoint: multilingual stop/proceed, paraphrased refusals, compound questions, skipped/revised answers, recommendation quality, timeout behavior, concurrent sessions, and isolation. The merged app saves submitted rounds durably in local SQLite; public deployment still needs appropriate authenticated server-owned sessions and database backup procedures.
