"""Terminal interface for talking to either clarification strategy.

Loads deployment settings, constructs the shared agent and an in-memory session,
and translates commands such as /proceed and /refuse into explicit user events.
Interactive mode supports multiple turns; --message prints one JSON reply.
Run from the repo root with: python -m backend.cli --strategy sequential."""

import argparse
from dataclasses import replace
import json
import sys

from dotenv import load_dotenv

from .agent import AgentSession, ClarificationAgent
from .config import ROOT, Settings
from .provider import ChatCompletionsProvider, ProviderError


def run_cli(session, *, read=input, write=print):
    """Run a conversation; injectable input/output makes the loop unit-testable."""
    write("Commands: /proceed, /skip, /refuse N, /stop, /reset, /exit. Type your initial request.")
    while True:
        try:
            text = read("You> ").strip()
        except (EOFError, KeyboardInterrupt):
            return 0
        if text == "/exit":
            return 0
        if text == "/reset":
            session.messages.clear()
            write("Conversation reset.")
            continue
        if not text:
            continue
        # Commands become explicit metadata where possible, so proceed/stop do
        # not depend on the model recognizing the wording of a button or command.
        action, refused = None, None
        if text == "/proceed":
            text, action = "Please proceed with the information available.", "proceed"
        elif text == "/stop":
            text, action = "Please stop the interaction.", "stop"
        elif text == "/skip":
            text = "I prefer to skip this question." if session.agent.strategy == "sequential" else "I prefer to skip these questions. Please proceed."
            if session.agent.strategy == "batch":
                action = "proceed"
        elif text.startswith("/refuse "):
            asked = next((m.questions for m in reversed(session.messages) if m.questions), [])
            try:
                number = int(text.split()[1])
                if not 1 <= number <= len(asked):
                    raise ValueError()
                refused = asked[number - 1]
                text = "I refuse to answer this question"
            except (ValueError, IndexError):
                write("Use /refuse N with a displayed question number.")
                continue
        elif text.startswith("/"):
            write("Unknown command. Use /proceed, /skip, /refuse N, /stop, /reset, or /exit.")
            continue
        try:
            reply = session.send(text, action=action, refused_question=refused)
        except (ProviderError, ValueError):
            write("The assistant could not respond. Check the endpoint/configuration or retry your message; history was preserved.")
            continue
        write("Assistant> " + reply.text)
        for i, question in enumerate(reply.questions, 1):
            # Batch questions need numbers for individual refusals; sequential
            # mode shows a single question and does not need a list marker.
            prefix = f"{i}. " if session.agent.strategy == "batch" else ""
            write(f"  {prefix}{question}")
        if reply.finished:
            write("[Finished; follow up, /reset, or /exit.]")


def main(argv=None):
    """Parse CLI options and construct the same provider/agent used by the web API."""
    parser = argparse.ArgumentParser(description="Talk to the sequential or batch clarification agent")
    parser.add_argument("--strategy", choices=["sequential", "batch"], required=True)
    parser.add_argument("--base-url", help="Override LLM_BASE_URL")
    parser.add_argument("--model", help="Override the inference server's model identifier")
    parser.add_argument("--message", help="Send one initial request and print JSON, then exit")
    args = parser.parse_args(argv)
    # Existing environment variables take priority over the optional project file.
    load_dotenv(ROOT / ".env", override=False)
    try:
        settings = Settings.from_env()
        if args.base_url:
            settings = replace(settings, base_url=args.base_url)
        if args.model:
            settings = replace(settings, model=args.model)
        session = AgentSession(ClarificationAgent(ChatCompletionsProvider(settings), args.strategy))
        if args.message is not None:
            print(json.dumps(session.send(args.message).model_dump(), ensure_ascii=False))
            return 0
        return run_cli(session)
    except ProviderError as error:
        print(str(error), file=sys.stderr)
        return 1
    except ValueError:
        print("Invalid agent settings or input. Check .env and CLI arguments.", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
