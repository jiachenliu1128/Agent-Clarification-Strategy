"""Offline tests for the inference provider's HTTP request/response contract.

HTTPX MockTransport inspects outbound requests and supplies controlled responses.
Tests verify model settings, authentication headers, JSON formatting, final-only
content handling, and sanitized errors. No real credentials or network calls
are used; these tests do not measure LLM answer quality."""

import json
import unittest

import httpx

from backend.config import Settings
from backend.provider import ChatCompletionsProvider, ProviderError


class ProviderTests(unittest.TestCase):
    """Exercise the actual adapter while replacing only the HTTP transport."""
    def test_chat_completions_wire_format_auth_and_final_channel_only(self):
        captured = []
        def handle(request):
            captured.append(request)
            return httpx.Response(200, json={"choices": [{"finish_reason": "stop", "message": {
                "content": json.dumps({"text": "Plan", "questions": [], "finished": True}),
                "reasoning_content": "Do not show this reasoning",
            }}]})
        provider = ChatCompletionsProvider(Settings(api_key="test-only-secret"), httpx.MockTransport(handle))
        result = provider.complete([{"role": "user", "content": "Hi"}], {"type": "object"})
        self.assertEqual(result["text"], "Plan")
        self.assertNotIn("reasoning", str(result))
        self.assertEqual(str(captured[0].url), "https://llm.jetstream-cloud.org/gpt-oss-120b/v1/chat/completions")
        body = json.loads(captured[0].content)
        self.assertEqual(body["model"], "gpt-oss-120b")
        self.assertEqual(body["response_format"]["type"], "json_schema")
        self.assertEqual(body["reasoning_effort"], "medium")
        self.assertEqual(captured[0].headers["authorization"], "Bearer test-only-secret")

    def test_auth_header_omitted_for_local_unauthenticated_service(self):
        def handle(request):
            self.assertNotIn("authorization", request.headers)
            return httpx.Response(200, json={"choices": [{"finish_reason": "stop", "message": {"content": "{}"}}]})
        ChatCompletionsProvider(Settings(), httpx.MockTransport(handle)).complete([], {})

    def test_status_and_transport_failures_are_sanitized_without_retry(self):
        for status, expected in [(401, 502), (403, 502), (429, 429), (500, 502), (302, 502)]:
            calls = []
            def handle(request):
                calls.append(request)
                return httpx.Response(status, text="secret transcript", headers={"Location": "https://other.example"})
            with self.subTest(status=status), self.assertRaises(ProviderError) as error:
                ChatCompletionsProvider(Settings(), httpx.MockTransport(handle)).complete([], {})
            self.assertEqual(error.exception.status, expected)
            self.assertNotIn("secret", str(error.exception))
            self.assertEqual(len(calls), 1)
        for exc, expected in [(httpx.ReadTimeout("secret"), 504), (httpx.ConnectError("secret"), 502)]:
            def handle(request):
                raise exc
            with self.assertRaises(ProviderError) as error:
                ChatCompletionsProvider(Settings(), httpx.MockTransport(handle)).complete([], {})
            self.assertEqual(error.exception.status, expected)
            self.assertNotIn("secret", str(error.exception))

    def test_truncated_refused_or_malformed_outputs_are_rejected(self):
        bodies = [{}, {"choices": []}, {"choices": [{"finish_reason": "length", "message": {"content": "{}"}}]},
                  {"choices": [{"finish_reason": "stop", "message": {"refusal": "no", "content": "{}"}}]},
                  {"choices": [{"finish_reason": "stop", "message": {"reasoning_content": "secret"}}]},
                  *({"choices": [{"finish_reason": "stop", "message": {"content": c}}]} for c in ["bad-json", "[]", None])]
        for body in bodies:
            with self.subTest(body=body), self.assertRaises(ProviderError):
                ChatCompletionsProvider(Settings(), httpx.MockTransport(lambda r: httpx.Response(200, json=body))).complete([], {})


if __name__ == "__main__":
    unittest.main()
