"""Load and validate prompt configuration and model connection settings.

Prompts come from config/agents.yaml. Settings supplies Jetstream defaults and
reads optional LLM_* environment overrides. CLI/server entry points load .env
before calling from_env(); importing this module does not read secret files.
The prompt schema currently requires version 1 and a fixed six-question budget."""

from dataclasses import dataclass, field
import math
import os
from pathlib import Path
from urllib.parse import urlsplit

import yaml

ROOT = Path(__file__).resolve().parents[1]


def load_prompts(path: Path = ROOT / "config/agents.yaml") -> dict:
    # Safe loading reads YAML data without constructing arbitrary Python objects.
    data = yaml.safe_load(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or data.get("version") != 1 or data.get("max_questions") != 6:
        raise ValueError("Agent config must use version 1 and a six-question budget.")
    strategies = data.get("strategies")
    if not isinstance(strategies, dict) or set(strategies) != {"sequential", "batch"}:
        raise ValueError("Agent config requires sequential and batch strategies.")
    for value in strategies.values():
        if not isinstance(value, dict) or not isinstance(value.get("system_prompt"), str) or not value["system_prompt"].strip():
            raise ValueError("Every strategy requires a non-empty system_prompt.")
    return data


@dataclass(frozen=True)
class Settings:
    """Immutable inference settings; keep credentials out of the generated repr."""
    base_url: str = "https://llm.jetstream-cloud.org/gpt-oss-120b/v1"
    model: str = "gpt-oss-120b"
    api_key: str = field(default="", repr=False)
    timeout: float = 90
    max_tokens: int = 4096
    temperature: float = 0.7
    reasoning_effort: str = "medium"

    def __post_init__(self):
        url = urlsplit(self.base_url)
        if url.scheme not in {"http", "https"} or not url.hostname or url.username or url.password or url.query or url.fragment:
            raise ValueError("LLM_BASE_URL must be an HTTP(S) URL without credentials, query, or fragment.")
        if url.hostname == "api.openai.com":
            raise ValueError("Use a gpt-oss inference endpoint; gpt-oss is not served by api.openai.com.")
        if not self.model.strip() or not math.isfinite(self.timeout) or not 0 < self.timeout <= 120:
            raise ValueError("Set a model and LLM_TIMEOUT_SECONDS between 0 and 120.")
        if not 1 <= self.max_tokens <= 32768 or not math.isfinite(self.temperature) or not 0 <= self.temperature <= 2:
            raise ValueError("Invalid token limit or temperature.")
        if self.reasoning_effort not in {"low", "medium", "high"}:
            raise ValueError("LLM_REASONING_EFFORT must be low, medium, or high.")

    @classmethod
    def from_env(cls):
        """Apply environment overrides without loading .env as an import side effect."""
        return cls(
            base_url=os.getenv("LLM_BASE_URL", cls.base_url).strip().rstrip("/"),
            model=os.getenv("LLM_MODEL", cls.model).strip(),
            api_key=os.getenv("LLM_API_KEY", "").strip(),
            timeout=float(os.getenv("LLM_TIMEOUT_SECONDS", "90")),
            max_tokens=int(os.getenv("LLM_MAX_TOKENS", "4096")),
            temperature=float(os.getenv("LLM_TEMPERATURE", "0.7")),
            reasoning_effort=os.getenv("LLM_REASONING_EFFORT", "medium"),
        )
