"""Shared sequential/batch clarification logic used by the web API and CLI.

ClarificationAgent validates history, applies the selected YAML prompt, enforces
question limits, and validates model replies. AgentSession adds in-memory CLI
history. Model requests are delegated to an injected provider so the behavior
can be tested without a network connection or a real LLM."""

import re
from typing import Literal, Protocol

from pydantic import ValidationError

from .config import load_prompts
from .models import Message, Reply, validate_history
from .provider import ProviderError


class CompletionProvider(Protocol):
    """Minimal model interface implemented by both the real provider and test fakes."""
    def complete(self, messages: list[dict], schema: dict) -> dict: ...


class ClarificationAgent:
    """Stateless strategy runner; callers supply the full conversation each turn."""
    def __init__(self, provider: CompletionProvider, strategy: Literal["sequential", "batch"], *, config=None):
        self.config = load_prompts() if config is None else config
        if strategy not in {"sequential", "batch"}:
            raise ValueError("Strategy must be sequential or batch.")
        self.provider = provider
        self.strategy = strategy

    def reply(self, messages: list[Message | dict]) -> Reply:
        """Validate a conversation and produce one strategy-compliant reply."""
        # Accept dictionaries from adapters and Message objects from AgentSession.
        history = [m if isinstance(m, Message) else Message.model_validate(m) for m in messages]
        validate_history(history)
        assistant = [m for m in history if m.role == "assistant"]
        if self.strategy == "sequential" and any(len(m.questions) > 1 for m in assistant):
            raise ValueError("Sequential history may contain only one question per turn.")
        if self.strategy == "batch" and sum(bool(m.questions) for m in assistant) > 1:
            raise ValueError("Batch history may contain only one question list.")
        asked = [q for m in assistant for q in m.questions]
        # Explicit controls avoid relying on the LLM to recognize UI/CLI buttons.
        last = history[-1]
        if last.action == "stop":
            return Reply(text="The conversation has been stopped.", questions=[], finished=True)
        finished_before = any(m.finished is True for m in assistant)
        refused = {m.refusedQuestion for m in history if m.refusedQuestion}
        batch_wait = (self.strategy == "batch" and bool(asked) and last.refusedQuestion is not None
                      and bool(set(asked) - refused) and not finished_before and last.action != "proceed")
        if batch_wait:
            # A per-question refusal is not submission of the whole batch.
            return Reply(text="That question has been skipped. The remaining questions are still available.",
                         questions=[], finished=False)
        # Declined questions still count as asked. Completed sessions can answer
        # follow-ups, but must not start another clarification round.
        remaining = max(0, 6 - len(asked))
        must_finish = (finished_before or remaining == 0 or last.action == "proceed"
                       or (self.strategy == "batch" and bool(asked)))
        max_questions = 0 if must_finish else (min(1, remaining) if self.strategy == "sequential" else remaining)
        # Tell the inference server the allowed shape and current question cap;
        # validate again below because upstream structured output is not sufficient.
        schema = {
            "type": "object", "additionalProperties": False,
            "properties": {
                "text": {"type": "string"},
                "questions": {"type": "array", "items": {"type": "string"}, "maxItems": max_questions},
                "finished": {"type": "boolean"},
            }, "required": ["text", "questions", "finished"],
        }
        # Preserve the selected original prompt, then append the shared response
        # contract and turn-specific limits. Task context comes only from history.
        instructions = self.config["strategies"][self.strategy]["system_prompt"] + f"""

Use the user’s messages as the task context.
This is a fictional research role-play. Use only participant details actually disclosed in the conversation.
Never infer withheld profile answers. Financial content is educational. Do not invent current prices or verified market data.
Return ONLY a JSON object with text (string), questions (array of strings), and finished (boolean).
Put ALL clarification questions exclusively in questions, not text. Each item addresses one information need.
Do not number the question strings; the interface renders their numbers. Do not repeat a question in text.
text is an introduction, acknowledgment, or recommendation. finished is true for a recommendation or stopping.
Format recommendations with concise Markdown headings, paragraphs, and lists where useful.
Use normal JSON newline escapes, never double-escaped literal backslash-n sequences.
Do not include reminders about skipping, revising answers, or proceeding; the interface provides those controls.
No questions when finished is true. No extra fields, markdown fences, or reasoning in the JSON.
There are {remaining} questions left; ask at most {max_questions} in this response.
When no clarification questions are needed, provide the recommendation with finished: true.
Never repeat an asked or declined question. Refusal events identify the exact declined question.
For sequential refusals, skip that information need and adapt the next question or finish.
For batch, the original list is asked once; after the answer or all refusals, finish with explicit assumptions.
If the user asks to proceed or stop, return no questions. Support follow-ups after completion without restarting clarification.
This turn MUST finish: {str(must_finish).lower()}.
"""
        # Convert UI fields to ordinary chat messages, preserving the exact
        # refused question so the model knows which information was withheld.
        wire_messages = [{"role": "system", "content": instructions}]
        for m in history:
            parts = ([f"Regarding question: {m.refusedQuestion}"] if m.refusedQuestion else []) + [m.text] + m.questions
            wire_messages.append({"role": m.role, "content": "\n".join(p for p in parts if p)})
        try:
            reply = Reply.model_validate(self.provider.complete(wire_messages, schema))
            # The original batch prompt asks for a numbered list. JSON uses an
            # array instead; remove list markers so UI/CLI numbering is not doubled.
            def unnumber(question):
                return re.sub(r"^\s*\d+[.)]\s*", "", question).strip()
            reply.questions = [unnumber(q) for q in reply.questions]
            normalized_asked = {unnumber(q).casefold() for q in asked}
            normalized_new = [q.casefold().strip() for q in reply.questions]
            if (len(reply.questions) > max_questions or (must_finish and not reply.finished)
                    or (not reply.finished and not reply.questions)
                    or any(not q for q in reply.questions)
                    or len(set(normalized_new)) != len(normalized_new)
                    or any(q in normalized_asked for q in normalized_new)):
                raise ValueError("Model violated strategy contract")
            if reply.questions:
                # Questions already supply the clarification turn's content. An empty
                # introduction avoids repeating questions or UI control reminders.
                reply.text = ""
            return reply
        except (ValidationError, ValueError, TypeError):
            raise ProviderError("The model returned an invalid study response. Please retry.") from None


class AgentSession:
    """Owns CLI history; failed requests never mutate it, so retries are safe."""
    def __init__(self, agent: ClarificationAgent):
        self.agent = agent
        self.messages: list[Message] = []

    def send(self, text: str, *, action=None, refused_question=None) -> Reply:
        """Commit both turns only after generation and validation succeed."""
        message = Message(role="user", text=text, action=action, refusedQuestion=refused_question)
        reply = self.agent.reply([*self.messages, message])
        self.messages.extend([message, Message(role="assistant", **reply.model_dump())])
        return reply
