"""HTTP transport for Jetstream's OpenAI-compatible gpt-oss inference API.

Builds Chat Completions requests with a JSON response schema and parses only
the final answer channel. Handles timeouts, access failures, and invalid output
without exposing provider bodies or credentials. An optional HTTPX transport
allows tests to simulate requests without contacting a real model."""

import json

import httpx

from .config import Settings


class ProviderError(Exception):
    """Sanitized error with an HTTP status the API can safely return to users."""
    def __init__(self, message="The assistant could not respond. Check the inference endpoint and model configuration.", status=502):
        super().__init__(message)
        self.status = status


class ChatCompletionsProvider:
    """Translate the shared agent interface into an HTTP Chat Completions call."""
    def __init__(self, settings: Settings, transport=None):
        self.settings = settings
        self.transport = transport

    def complete(self, messages: list[dict], schema: dict) -> dict:
        s = self.settings
        # Direct Jetstream access from the VM needs no token. Other compatible
        # endpoints may require the optional key supplied through settings.
        headers = {"Content-Type": "application/json"}
        if s.api_key:
            headers["Authorization"] = f"Bearer {s.api_key}"
        payload = {
            "model": s.model,
            "messages": messages,
            "temperature": s.temperature,
            "max_tokens": s.max_tokens,
            "reasoning_effort": s.reasoning_effort,
            "stream": False,
            "response_format": {"type": "json_schema", "json_schema": {
                "name": "study_reply", "strict": True, "schema": schema,
            }},
        }
        try:
            # Do not follow redirects with participant content or authorization.
            # No automatic retries: repeated generation may create extra usage.
            with httpx.Client(timeout=s.timeout, transport=self.transport, follow_redirects=False) as client:
                response = client.post(s.base_url.rstrip("/") + "/chat/completions", json=payload, headers=headers)
            if response.status_code == 429:
                raise ProviderError("Inference rate or quota limit reached. Try again later.", 429)
            if response.status_code in {401, 403}:
                raise ProviderError("Inference access was denied. Use a Jetstream VM for the default endpoint, or check LLM_API_KEY for an authenticated endpoint.")
            response.raise_for_status()
            choice = response.json()["choices"][0]
            # Never expose the separate reasoning_content channel to participants.
            if choice.get("finish_reason") != "stop" or choice["message"].get("refusal"):
                raise ProviderError("The model response was incomplete or refused. Please retry.")
            content = choice["message"]["content"]
            if not isinstance(content, str):
                raise ValueError("Missing final content")
            result = json.loads(content)
            if not isinstance(result, dict):
                raise ValueError("Expected JSON object")
            return result
        except httpx.TimeoutException:
            raise ProviderError("The assistant timed out. Please retry.", 504) from None
        except (httpx.HTTPError, ValueError, KeyError, IndexError, TypeError):
            # Do not surface provider response bodies, transcripts, URLs, or headers.
            raise ProviderError() from None
