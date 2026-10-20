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

The backend command is `.venv/bin/python -m unittest discover -s tests/backend -v`. No test reads `.env` or uses real credentials. Backend tests inject providers or `httpx.MockTransport`; API tests use FastAPI's in-process client. CLI tests drive the actual interaction loop with injected input/output and use the same agent as HTTP requests.

| Suite | Checks |
| --- | --- |
| `backend/test_agent.py` | Original prompts, sequential multi-turn history, question budget, one batch list, refusals, proceed/stop, follow-ups, invalid output, failure recovery, CLI, config |
| `backend/test_provider.py` | Wire format, auth, final-channel handling, truncated/refused/malformed output, sanitized errors, timeout, no redirects/retries |
| `backend/test_api.py` | Four scenarios, server-owned strategy, input/body limits, origins including HTTPS, safe errors, static-file boundaries, batch refusal flow |
| `frontend/app.test.jsx` | Scenario flow, messages, examples, refusals, skip/proceed, completion, retry, session restoration, surveys, export/reset, help |

Frontend tests use Vitest/jsdom, React Testing Library, and mocked `fetch`. Coverage remains frontend-only in `coverage/frontend/`.

Tests verify application contracts, not LLM semantic quality. Before recruitment, test both strategies on the real endpoint: multilingual stop/proceed, paraphrased refusals, compound questions, skipped/revised answers, recommendation quality, timeout behavior, concurrent sessions, and isolation. Public deployment also needs authenticated server-owned sessions and a durable data collection plan.
