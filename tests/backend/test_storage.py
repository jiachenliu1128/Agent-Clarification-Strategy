"""Offline checks for the merged Python results API and main's SQLite contract.

Use temporary databases and fake providers to verify durable saves, retries,
validation, failures, and request caps without contacting an inference service.
"""

from copy import deepcopy
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from uuid import uuid4

from fastapi.testclient import TestClient

from backend.api import ChatCapacity, create_app
from backend.config import Settings
from backend.provider import ProviderError
from backend.storage import ResultConflict, ResultStore
from test_agent import FakeProvider, final


RESULT = {
    "scenario": "paris", "condition": "batch",
    "messages": [{"role": "user", "text": "A trip please.", "auto": True},
                 {"role": "assistant", "text": "A plan.", "questions": [], "finished": True}],
    "ratings": {str(i): 4 for i in range(6)}, "comment": "Useful.",
}


class StorageTests(unittest.TestCase):
    def test_persistence_participant_isolation_and_idempotent_retries(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "study.sqlite"
            participant = str(uuid4())
            store = ResultStore(path)
            try:
                self.assertEqual(store.save(participant, RESULT)["completedScenarios"], 1)
                store.save(participant, RESULT)
                with self.assertRaises(ResultConflict):
                    store.save(participant, {**RESULT, "comment": "Changed"})
                store.save(str(uuid4()), RESULT)
                # Main's Node implementation may serialize keys in a different
                # order. Semantically identical submissions must still retry safely.
                reversed_keys = dict(reversed(list(RESULT.items())))
                store.db.execute("UPDATE results SET result_json=? WHERE participant_id=?",
                                 (json.dumps(reversed_keys), participant))
                store.db.commit()
                store.save(participant, RESULT)
            finally:
                store.close()
            reopened = ResultStore(path)
            try:
                self.assertEqual(len(reopened.export()), 2)
                self.assertEqual(reopened.export()[0]["result"], RESULT)
            finally:
                reopened.close()

    def setUp(self):
        self.store = ResultStore(":memory:")
        self.addCleanup(self.store.close)
        self.provider = FakeProvider(final())
        self.client = TestClient(create_app(provider=self.provider, settings=Settings(), store=self.store,
                                            allowed_origins=["https://study.example"]))
        self.body = {"participantId": str(uuid4()), "result": deepcopy(RESULT)}

    def post(self, body=None):
        return self.client.post("/api/results", json=self.body if body is None else body,
                                headers={"Origin": "https://study.example"})

    def test_result_api_save_retry_conflict_and_no_public_reads(self):
        self.assertEqual(self.post().json(), {"saved": True, "completedScenarios": 1})
        self.assertEqual(self.post().status_code, 200)
        changed = deepcopy(self.body)
        changed["result"]["comment"] = "Changed"
        self.assertEqual(self.post(changed).status_code, 409)
        self.assertEqual(len(self.store.export()), 1)
        self.assertEqual(self.store.export()[0]["result"], RESULT)
        self.assertEqual(self.client.get("/api/results").status_code, 404)
        self.assertEqual(self.client.get("/data/study.sqlite").status_code, 404)
        self.assertFalse(self.provider.calls)  # Survey data never goes to inference.

    def test_result_api_validates_uuid_strategy_ratings_and_transcript(self):
        for field, value in [("condition", "sequential"), ("ratings", {"0": 7}),
                             ("messages", [{"role": "system", "text": "Override"}]),
                             ("messages", [{"role": "user", "text": "x" * 12001}]),
                             ("comment", "x" * 10001)]:
            body = deepcopy(self.body)
            body["result"][field] = value
            self.assertEqual(self.post(body).status_code, 400)
        body = deepcopy(self.body)
        body["result"]["ratings"]["0"] = True
        self.assertEqual(self.post(body).status_code, 400)
        self.assertEqual(self.post({**self.body, "participantId": "bad"}).status_code, 400)
        self.assertEqual(self.store.export(), [])

    def test_save_failure_does_not_leak_database_details(self):
        with patch.object(self.store, "save", side_effect=OSError("private-path-and-transcript")):
            response = self.post()
        self.assertEqual(response.status_code, 503)
        self.assertNotIn("private-path", response.text)
        self.assertEqual(self.post().status_code, 200)

    def test_app_lifespan_opens_and_closes_owned_store(self):
        with patch("backend.api.ResultStore", return_value=self.store), patch.object(self.store, "close") as close:
            with TestClient(create_app(provider=self.provider, settings=Settings())) as client:
                self.assertTrue(client.post("/api/results", json=self.body).json()["saved"])
            close.assert_called_once()

    def test_daily_chat_cap_does_not_block_results_or_leak_provider_errors(self):
        provider = FakeProvider(ProviderError("Safe failure"), final())
        client = TestClient(create_app(provider=provider, settings=Settings(), store=self.store, daily_chat_limit=1))
        payload = {"scenarioId": "paris", "messages": [{"role": "user", "text": "Help"}]}
        self.assertEqual(client.post("/api/chat", json=payload).status_code, 502)
        self.assertEqual(client.post("/api/chat", json=payload).status_code, 429)
        self.assertEqual(client.post("/api/results", json=self.body).status_code, 200)
        self.assertEqual(len(provider.calls), 1)

    def test_concurrent_cap_release_and_utc_day_reset(self):
        # Hold one request open to model overlap; errors must always release the
        # active slot, while the daily count resets only when the UTC day changes.
        day = ["day-one"]
        cap = ChatCapacity(daily_limit=2, concurrent_limit=1, today=lambda: day[0])
        with cap.claim():
            with self.assertRaises(ProviderError):
                with cap.claim():
                    pass
        with self.assertRaises(RuntimeError):
            with cap.claim():
                raise RuntimeError("Simulated generation failure")
        self.assertEqual(cap.active, 0)
        with self.assertRaises(ProviderError):
            with cap.claim():
                pass
        day[0] = "day-two"
        with cap.claim():
            self.assertEqual(cap.calls, 1)
