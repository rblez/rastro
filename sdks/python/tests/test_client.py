import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

from rastro import Rastro
from rastro.client import scrub


class Sink:
    def __init__(self, status=204):
        self.batches = []
        self.calls = 0
        sink = self
        statuses = status if isinstance(status, list) else [status]

        class H(BaseHTTPRequestHandler):
            def do_POST(self):
                body = self.rfile.read(int(self.headers["content-length"]))
                code = statuses[min(sink.calls, len(statuses) - 1)]
                sink.calls += 1
                if code < 300:
                    sink.batches.append(json.loads(body))
                self.send_response(code)
                self.end_headers()

            def log_message(self, *a):
                pass

        self.srv = HTTPServer(("127.0.0.1", 0), H)
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.srv.server_port}/e"

    def close(self):
        self.srv.shutdown()


@pytest.fixture
def sink():
    s = Sink()
    yield s
    s.close()


def test_sends_protocol_batch(sink):
    r = Rastro(endpoint=sink.url, app_id="api", flush_interval=60)
    r.register({"service": "billing"})
    r.track("order_paid", {"total": 4.99}, user_id="u1", path="/orders")
    r.identify("u1", {"plan": "pro"})
    r.flush()
    b = sink.batches[0]
    assert b["appId"] == "api" and b["sdk"]["name"] == "rastro-python"
    e = b["events"][0]
    assert e["type"] == "custom" and e["name"] == "order_paid" and e["userId"] == "u1"
    assert e["props"] == {"service": "billing", "total": 4.99}
    assert e["path"] == "/orders" and isinstance(e["ts"], int) and e["sessionId"]
    assert b["events"][1]["type"] == "identify"


def test_masks_sensitive_keys():
    assert scrub({"password": "x", "contraseña": "y", "nested": {"api_key": "z", "ok": 1}, "shipping_city": "HAV"}) == {
        "password": "[masked]", "contraseña": "[masked]", "nested": {"api_key": "[masked]", "ok": 1}, "shipping_city": "HAV"}


def test_before_send_and_on_event():
    seen = []
    r = Rastro(on_event=seen.append, before_send=lambda e: None if e["name"] == "drop" else e)
    r.track("keep")
    r.track("drop")
    assert [e["name"] for e in seen] == ["keep"]


def test_capture_exception():
    seen = []
    r = Rastro(on_event=seen.append)
    try:
        1 / 0
    except ZeroDivisionError as exc:
        r.capture_exception(exc)
    assert seen[0]["type"] == "error" and "ZeroDivisionError" in seen[0]["name"] and "stack" in seen[0]["props"]


def test_retries_5xx_then_succeeds():
    s = Sink([503, 204])
    try:
        r = Rastro(endpoint=s.url, flush_interval=60, max_retries=2)
        r.track("x")
        r.flush()
        assert s.calls == 2 and len(s.batches) == 1
    finally:
        s.close()


def test_drops_on_4xx():
    s = Sink([400, 204])
    try:
        r = Rastro(endpoint=s.url, flush_interval=60, max_retries=2)
        r.track("x")
        r.flush()
        assert s.calls == 1 and s.batches == []
    finally:
        s.close()


def test_background_thread_flushes(sink):
    import time
    r = Rastro(endpoint=sink.url, flush_interval=0.3)
    r.track("bg")
    for _ in range(30):
        if sink.batches:
            break
        time.sleep(0.1)
    assert sink.batches and sink.batches[0]["events"][0]["name"] == "bg"
