"""Shared fixtures: a real PromptPilot server on a free port, a throwaway database, and fake providers.

Nothing here reaches the internet or touches data/.
"""
import http.client
import json
import sys
import threading
import time
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import app  # noqa: E402


class FakeProvider:
    """Stands in for the text model. Tests change its fields to shape the reply."""

    def __init__(self):
        self.calls = []
        self.answer = "Fake answer."
        self.error = None
        self.delay = 0.0

    def __call__(self, messages, model, temperature, effort, top_p, top_k, connection=None, on_delta=None):
        self.calls.append(messages)
        if self.error:
            raise self.error
        if on_delta:
            for word in self.answer.split(" "):
                time.sleep(self.delay)
                on_delta(word + " ")
        return self.answer, "fake-model", {"input_tokens": 3, "output_tokens": 2, "total_tokens": 5}


@pytest.fixture
def provider():
    return FakeProvider()


@pytest.fixture
def server(tmp_path, monkeypatch, provider):
    def no_network(*args, **kwargs):
        raise AssertionError("a test tried to reach the internet")

    monkeypatch.setattr(app, "DATA_DIR", tmp_path / "data")
    monkeypatch.setattr(app, "DATABASE", tmp_path / "data" / "test.sqlite3")
    monkeypatch.setattr(app, "_provider_keys", {})
    monkeypatch.setattr(app, "_provider_config", {"provider": "openrouter", "base_url": "https://openrouter.ai/api/v1"})
    monkeypatch.setattr(app, "call_model", provider)
    monkeypatch.setattr(app, "build_opener", no_network)
    monkeypatch.setattr(app.Handler, "log_message", lambda *args: None)
    httpd = app.ThreadingHTTPServer(("127.0.0.1", 0), app.Handler)
    httpd.handle_error = lambda *args: None
    port = httpd.server_address[1]
    monkeypatch.setattr(app, "PORT", port)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{port}"
    httpd.shutdown()
    httpd.server_close()


@pytest.fixture
def call(server):
    """call(method, path, body) -> (status, decoded JSON or text). A dropped connection fails the test."""
    port = int(server.rsplit(":", 1)[1])

    def request(method, path, body=None, headers=None, raw=None):
        connection = http.client.HTTPConnection("127.0.0.1", port, timeout=4)
        data = raw if raw is not None else (None if body is None else json.dumps(body))
        connection.request(method, path, body=data, headers=headers or {})
        response = connection.getresponse()
        content = response.read().decode("utf-8")
        connection.close()
        if "application/json" in response.headers.get("Content-Type", ""):
            return response.status, json.loads(content)
        return response.status, content

    return request
