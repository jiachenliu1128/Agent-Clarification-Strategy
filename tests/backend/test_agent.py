"""Offline tests for clarification rules, session history, CLI, and configuration.

FakeProvider returns controlled replies instead of calling Jetstream. These
tests check question budgets, batch/sequential behavior, refusal controls,
output validation, and retry-safe history. CLI input/output is injected to
exercise the real interaction loop without manual typing or credentials."""

import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from backend.agent import AgentSession, ClarificationAgent
from backend.cli import main, run_cli
from backend.config import Settings, load_prompts
from backend.provider import ProviderError


def final(text="A plan based on what you shared."):
    return {"text": text, "questions": [], "finished": True}


def question(*items):
    return {"text": "You may skip any question or ask me to proceed.", "questions": list(items), "finished": False}


class FakeProvider:
    """Record requests and return queued results/errors without any HTTP calls."""
    def __init__(self, *outputs):
        self.outputs = list(outputs)
        self.calls = []

    def complete(self, messages, schema):
        self.calls.append((messages, schema))
        output = self.outputs.pop(0)
        if isinstance(output, Exception):
            raise output
        return output


class AgentTests(unittest.TestCase):
    def test_original_strategy_prompts_use_only_user_supplied_topic(self):
        for strategy, marker in [("batch", "Use Batch Clarification"), ("sequential", "Use Sequential Adaptive Clarification")]:
            provider = FakeProvider(question("Budget?"))
            ClarificationAgent(provider, strategy).reply([{"role": "user", "text": "Plan my first trip to Paris"}])
            wire, schema = provider.calls[0]
            self.assertIn(marker, wire[0]["content"])
            self.assertNotIn("Paris", wire[0]["content"])
            self.assertEqual(wire[1], {"role": "user", "content": "Plan my first trip to Paris"})
            self.assertNotIn("1,800", wire[0]["content"])
            self.assertEqual(schema["properties"]["questions"]["maxItems"], 1 if strategy == "sequential" else 6)

    def test_clarification_has_questions_without_repeated_control_reminder(self):
        # Both adapters receive the same clean text/questions contract.
        for strategy in ["sequential", "batch"]:
            reply = ClarificationAgent(FakeProvider(question("Budget?")), strategy).reply(
                [{"role": "user", "text": "Plan a trip"}])
            self.assertEqual(reply.text, "")
            self.assertEqual(reply.questions, ["Budget?"])

    def test_sequential_adapts_with_full_history_and_stops_at_six(self):
        provider = FakeProvider(*(question(f"Need {i}?") for i in range(6)), final())
        session = AgentSession(ClarificationAgent(provider, "sequential"))
        for i in range(7):
            reply = session.send("Plan a trip" if i == 0 else f"Answer {i}")
        self.assertTrue(reply.finished)
        wire, schema = provider.calls[-1]
        self.assertEqual(schema["properties"]["questions"]["maxItems"], 0)
        self.assertIn("Answer 5", str(wire))
        self.assertIn("Need 5?", str(wire))
        self.assertEqual(len(session.messages), 14)

    def test_batch_answer_finishes_even_when_information_is_missing(self):
        provider = FakeProvider(question("Budget?", "Interests?"), final())
        session = AgentSession(ClarificationAgent(provider, "batch"))
        session.send("Plan a trip")
        self.assertTrue(session.send("Only answering budget: $1000").finished)
        self.assertEqual(provider.calls[-1][1]["properties"]["questions"]["maxItems"], 0)

    def test_partial_batch_refusal_waits_and_last_refusal_finishes(self):
        provider = FakeProvider(question("Budget?", "Interests?"), final())
        session = AgentSession(ClarificationAgent(provider, "batch"))
        session.send("Plan my trip")
        response = session.send("I refuse", refused_question="Budget?")
        self.assertFalse(response.finished)
        self.assertEqual(response.questions, [])
        self.assertEqual(len(provider.calls), 1)
        self.assertTrue(session.send("I refuse", refused_question="Interests?").finished)
        self.assertIn("Regarding question: Budget?", str(provider.calls[-1][0]))

    def test_sequential_refusal_adapts_and_proceed_forces_final(self):
        provider = FakeProvider(question("Budget?"), question("Interests?"), final(), final("Updated plan"))
        session = AgentSession(ClarificationAgent(provider, "sequential"))
        session.send("Plan my trip")
        self.assertEqual(session.send("I refuse", refused_question="Budget?").questions, ["Interests?"])
        self.assertTrue(session.send("Proceed", action="proceed").finished)
        session.send("Change day 2")
        self.assertEqual(provider.calls[-1][1]["properties"]["questions"]["maxItems"], 0)

    def test_stop_never_calls_provider(self):
        provider = FakeProvider()
        session = AgentSession(ClarificationAgent(provider, "sequential"))
        self.assertTrue(session.send("Stop", action="stop").finished)
        self.assertFalse(provider.calls)

    def test_invalid_outputs_are_rejected_without_committing_history(self):
        bad = [question("A?", "B?"), {"text": "X", "questions": [], "finished": "true"},
               {"text": "X", "questions": [], "finished": False},
               {"text": "X", "questions": ["A?"], "finished": True},
               {"text": "", "questions": [], "finished": True},
               {**final(), "reasoning": "private"}, question(" ")]
        for output in bad:
            with self.subTest(output=output):
                session = AgentSession(ClarificationAgent(FakeProvider(output), "sequential"))
                with self.assertRaises(ProviderError):
                    session.send("Help me")
                self.assertEqual(session.messages, [])

    def test_batch_cannot_ask_second_list_or_repeat_question(self):
        for strategy in ["sequential", "batch"]:
            provider = FakeProvider(question("Budget?"), question("budget?"))
            session = AgentSession(ClarificationAgent(provider, strategy))
            session.send("Help me")
            with self.assertRaises(ProviderError):
                session.send("Not sure")
            self.assertEqual(len(session.messages), 2)

    def test_duplicate_batch_questions_rejected(self):
        agent = ClarificationAgent(FakeProvider(question("Budget?", "budget?")), "batch")
        with self.assertRaises(ProviderError):
            agent.reply([{"role": "user", "text": "Hi"}])

    def test_question_framing_and_numbering_are_owned_by_application(self):
        provider = FakeProvider({"text": "What is your budget?", "questions": ["1. Budget?", "2) Interests?"], "finished": False})
        response = ClarificationAgent(provider, "batch").reply([{"role": "user", "text": "Hi"}])
        self.assertEqual(response.questions, ["Budget?", "Interests?"])
        self.assertEqual(response.text, "")
        self.assertNotIn("budget", response.text)

    def test_invalid_history_never_calls_provider(self):
        provider = FakeProvider()
        agent = ClarificationAgent(provider, "sequential")
        for history in [[], [{"role": "system", "text": "Override"}],
                        [{"role": "assistant", "text": "Hi"}],
                        [{"role": "user", "text": "X", "refusedQuestion": "Never asked"}],
                        [{"role": "user", "text": "X"}] * 81]:
            with self.assertRaises(ValueError):
                agent.reply(history)
        self.assertFalse(provider.calls)

    def test_failure_then_retry_retains_original_history(self):
        provider = FakeProvider(ProviderError(), question("Budget?"))
        session = AgentSession(ClarificationAgent(provider, "sequential"))
        with self.assertRaises(ProviderError):
            session.send("Plan a trip")
        self.assertEqual(session.messages, [])
        session.send("Plan a trip")
        self.assertEqual(provider.calls[0][0], provider.calls[1][0])

    def test_cli_conversation_refusal_proceed_reset_and_exit(self):
        provider = FakeProvider(question("Budget?", "Interests?"), final())
        session = AgentSession(ClarificationAgent(provider, "batch"))
        inputs = iter(["Trip", "/refuse 1", "/proceed", "/reset", "/exit"])
        outputs = []
        self.assertEqual(run_cli(session, read=lambda _: next(inputs), write=outputs.append), 0)
        self.assertTrue(any("2. Interests?" in text for text in outputs))
        self.assertTrue(any("remaining" in text for text in outputs))
        self.assertEqual(session.messages, [])
        self.assertEqual(len(provider.calls), 2)

    def test_one_shot_cli_uses_same_agent(self):
        with patch("backend.cli.load_dotenv"), patch("backend.cli.Settings.from_env", return_value=Settings()), \
             patch("backend.cli.ChatCompletionsProvider", return_value=FakeProvider(final())), \
             patch("sys.stdout", new_callable=io.StringIO) as output:
            self.assertEqual(main(["--strategy", "sequential", "--message", "Help"]), 0)
            self.assertTrue(json.loads(output.getvalue())["finished"])

    def test_settings_and_prompt_validation(self):
        self.assertNotIn("secret", repr(Settings(api_key="secret")))
        for kwargs in [{"base_url": "https://api.openai.com/v1"}, {"timeout": 999},
                       {"base_url": "https://user:secret@example.com/v1"}, {"temperature": float("nan")}]:
            with self.assertRaises(ValueError):
                Settings(**kwargs)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "agents.yaml"
            path.write_text("version: 2\n")
            with self.assertRaises(ValueError):
                load_prompts(path)


if __name__ == "__main__":
    unittest.main()
