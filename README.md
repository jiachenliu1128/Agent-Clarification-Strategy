# Clarity — Human–AI Conversation Study

A React + Vite static prototype for the Group 05 HCAI 2 × 2 study. All assistant responses are local mock data; no API key, account, or backend is required.

## Run

```sh
npm install
npm run dev
```

Open the local URL printed by Vite. `npm run build` produces `dist/`; `npm run preview` serves that build.

## Participant flow

Each of four scenarios has a briefing, an automatically sent opening question, a mock agent conversation, and a required six-item reflection. A thank-you screen follows the final reflection. Survey comments are optional. Participants can skip questions, proceed early, or end a conversation and reflect.

| Order | Context | Scenario | Mock strategy |
| --- | --- | --- | --- |
| 1 | Travel | Paris | Batch |
| 2 | Travel | Tokyo | Sequential |
| 3 | Financial | Retirement funds | Batch |
| 4 | Financial | Chicago rental property | Sequential |

`src/data.js` contains fictional profiles, opening prompts, questions, sample answers, and example recommendations. `src/main.jsx` implements the flow; `src/styles.css` contains responsive styling and original SVG scenes are in the Scene component.

Batch asks four questions together and gives an example after one reply. Sequential asks up to four questions, one per reply, with a small keyword-based Tokyo branch to demonstrate adaptation. Recommendations are explicitly fixed examples; this is not a language model and does not interpret arbitrary messages. Participants may send corrections in chat, which are retained in the transcript, but these do not personalize the fixed plan. Agent labels conceal strategy names in the participant interface.

Progress and responses are stored in sessionStorage in the current browser tab, including across reloads. No study results are transmitted. On completion, download the demo transcript and survey responses as JSON or start a fresh session. Google Fonts is the only optional external UI asset; system sans-serif fonts are used if unavailable.

## Prototype limits

The order and scenario-to-strategy mapping are fixed for demonstration, not counterbalanced. Survey items are placeholders, not a validated instrument. This prototype has no participant recruitment, consent workflow, backend collection, timing analysis, or real financial recommendations. Before a real study, add those pieces and review the scenario/strategy assignment for confounding.

The supplied proposal is research context. Its suggested Python/Streamlit stack is superseded by the explicit request for a React static prototype. Existing `System_Prompts/` files remain unchanged and can inform a future real model integration.
