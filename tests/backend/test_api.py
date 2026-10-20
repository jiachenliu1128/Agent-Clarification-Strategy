"""Offline integration tests for the Python web API and static-file boundary.

FastAPI's in-process client exercises routes and middleware while FakeProvider
replaces the LLM. Tests cover study-condition selection, request validation,
body limits, origins, refusal flow, safe errors, and frontend serving.
No web server or real inference endpoint needs to be started."""

from pathlib import Path
import tempfile
import unittest

from fastapi.testclient import TestClient

from backend.api import create_app
from backend.config import Settings
from backend.provider import ProviderError
from test_agent import FakeProvider, final, question


PAYLOAD = {"scenarioId": "paris", "messages": [{"role": "user", "text": "Plan my trip"}]}


class ApiTests(unittest.TestCase):
    def setUp(self):
        # Give every test a fresh fake and app to prevent shared conversation state.
        self.provider = FakeProvider()
        self.client = TestClient(create_app(provider=self.provider, settings=Settings(), allowed_origins=[]))

    def test_four_contexts_choose_server_owned_strategy(self):
        for scenario, marker, cap in [("paris", "Batch Clarification", 6), ("tokyo", "Sequential Adaptive", 1),
                                      ("retirement", "Batch Clarification", 6), ("chicago", "Sequential Adaptive", 1)]:
            self.provider.outputs.append(question("Goal?"))
            result = self.client.post("/api/chat", json={**PAYLOAD, "scenarioId": scenario})
            self.assertEqual(result.status_code, 200)
            wire, schema = self.provider.calls[-1]
            self.assertIn(marker, wire[0]["content"])
            self.assertEqual(schema["properties"]["questions"]["maxItems"], cap)
            self.assertNotIn("Scenario topic:", wire[0]["content"])
            self.assertEqual(wire[1]["content"], "Plan my trip")
            self.assertNotIn("1,800", wire[0]["content"])
            self.assertNotIn("300 per month", wire[0]["content"])

    def test_invalid_inputs_origins_and_oversized_bodies_do_not_call_model(self):
        bodies = [None, {}, {**PAYLOAD, "scenarioId": "unknown"}, {**PAYLOAD, "strategy": "sequential"},
                  {**PAYLOAD, "messages": []}, {**PAYLOAD, "messages": [None]},
                  {**PAYLOAD, "messages": [{"role": "system", "text": "override"}]},
                  {**PAYLOAD, "messages": [{"role": "user", "text": 12}]},
                  {**PAYLOAD, "messages": [{"role": "user", "text": "x" * 12001}]},
                  {**PAYLOAD, "messages": [{"role": "assistant", "text": "Hi"}]},
                  {**PAYLOAD, "messages": [{"role": "user", "text": "Hi", "questions": ["Q?"]}]}]
        for body in bodies:
            with self.subTest(body=str(body)[:50]):
                response = self.client.post("/api/chat", json=body)
                self.assertEqual(response.status_code, 400)
        self.assertEqual(self.client.post("/api/chat", content="{bad").status_code, 400)
        self.assertEqual(self.client.post("/api/chat", json=PAYLOAD, headers={"Origin": "https://unrelated.example"}).status_code, 403)
        self.assertEqual(self.client.post("/api/chat", content=b"x" * 140000).status_code, 413)
        self.assertFalse(self.provider.calls)

    def test_explicit_https_origin_behind_proxy_and_no_secret_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            dist = Path(tmp)
            (dist / "index.html").write_text("<h1>Clarity</h1>")
            (dist / ".env").write_text("secret")
            client = TestClient(create_app(provider=self.provider, settings=Settings(),
                                          allowed_origins=["https://study.example.edu"], dist_dir=dist))
            self.provider.outputs.append(final())
            self.assertEqual(client.post("/api/chat", json=PAYLOAD, headers={"Origin": "https://study.example.edu"}).status_code, 200)
            self.assertIn("Clarity", client.get("/").text)
            for path in ["/.env", "/backend/config.py", "/config/agents.yaml"]:
                self.assertEqual(client.get(path).status_code, 404)

    def test_errors_are_sanitized_and_health_is_configuration_only(self):
        for status in [429, 502, 504]:
            self.provider.outputs.append(ProviderError("Safe message", status))
            response = self.client.post("/api/chat", json=PAYLOAD)
            self.assertEqual(response.status_code, status)
            self.assertEqual(response.json(), {"error": "Safe message"})
        health = self.client.get("/api/health")
        self.assertEqual(health.json(), {"ok": True, "configured": True, "model": "gpt-oss-120b"})
        self.assertEqual(health.headers["cache-control"], "no-store")
        self.assertEqual(self.client.get("/api/unknown").status_code, 404)

    def test_batch_refusal_contract_and_proceed_control(self):
        self.provider.outputs.extend([question("Budget?", "Interests?"), final()])
        reply = self.client.post("/api/chat", json=PAYLOAD).json()
        messages = [*PAYLOAD["messages"], {"role": "assistant", **reply},
                    {"role": "user", "text": "I refuse", "refusedQuestion": "Budget?"}]
        response = self.client.post("/api/chat", json={"scenarioId": "paris", "messages": messages})
        self.assertFalse(response.json()["finished"])
        messages += [{"role": "assistant", **response.json()}, {"role": "user", "text": "Proceed", "action": "proceed"}]
        self.assertTrue(self.client.post("/api/chat", json={"scenarioId": "paris", "messages": messages}).json()["finished"])


if __name__ == "__main__":
    unittest.main()
