from __future__ import annotations

import atexit
import json
import logging
import platform
import queue
import re
import threading
import time
import traceback
import urllib.error
import urllib.request
import uuid
from typing import Any, Callable, Dict, List, Optional

VERSION = "0.1.0"
SENSITIVE = re.compile(r"pass|contrase|card|tarjeta|cvv|cvc|ssn|secret|token|apikey|api_key|iban|clave|otp|\bpin\b|cedula|dni|passport|pasaporte|authorization|cookie", re.I)
log = logging.getLogger("rastro")


def _now_ms() -> int:
    return int(time.time() * 1000)


def scrub(props: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """Replace values of sensitive-looking keys with "[masked]", recursively."""
    if props is None:
        return None
    out: Dict[str, Any] = {}
    for k, v in props.items():
        if SENSITIVE.search(str(k)):
            out[k] = "[masked]"
        elif isinstance(v, dict):
            out[k] = scrub(v)
        else:
            out[k] = v
    return out


class Rastro:
    """Batched, background-thread telemetry client speaking the Rastro v1 protocol."""

    def __init__(
        self,
        endpoint: Optional[str] = None,
        app_id: Optional[str] = None,
        headers: Optional[Dict[str, str]] = None,
        batch_size: int = 50,
        flush_interval: float = 5.0,
        max_queue: int = 10_000,
        timeout: float = 5.0,
        max_retries: int = 3,
        before_send: Optional[Callable[[Dict[str, Any]], Optional[Dict[str, Any]]]] = None,
        on_event: Optional[Callable[[Dict[str, Any]], None]] = None,
        anonymous_id: Optional[str] = None,
        enabled: bool = True,
        debug: bool = False,
    ) -> None:
        self.endpoint = endpoint
        self.app_id = app_id
        self.headers = headers or {}
        self.batch_size = batch_size
        self.flush_interval = flush_interval
        self.timeout = timeout
        self.max_retries = max_retries
        self.before_send = before_send
        self.on_event = on_event
        self.enabled = enabled
        self.debug = debug
        self.anonymous_id = anonymous_id or str(uuid.uuid4())
        self.session_id = str(uuid.uuid4())
        self._super: Dict[str, Any] = {}
        self._q: "queue.Queue[Dict[str, Any]]" = queue.Queue(maxsize=max_queue)
        self._lock = threading.Lock()
        self._stop = threading.Event()
        self._context = {"runtime": "python", "runtimeVersion": platform.python_version(), "os": platform.system(), "osVersion": platform.release()}
        self._thread: Optional[threading.Thread] = None
        if endpoint and enabled:
            self._thread = threading.Thread(target=self._loop, name="rastro", daemon=True)
            self._thread.start()
            atexit.register(self.shutdown)

    # ---------- public API ----------

    def track(self, name: str, props: Optional[Dict[str, Any]] = None, *, user_id: Optional[str] = None, path: Optional[str] = None) -> None:
        self._emit("custom", name=name, props=props, user_id=user_id, path=path)

    def identify(self, user_id: str, traits: Optional[Dict[str, Any]] = None) -> None:
        self._emit("identify", name=user_id, props=traits, user_id=user_id)

    def register(self, props: Dict[str, Any]) -> None:
        """Properties merged into every event (service, version, region…)."""
        with self._lock:
            self._super.update(props)

    def capture_exception(self, exc: BaseException, props: Optional[Dict[str, Any]] = None, *, user_id: Optional[str] = None) -> None:
        stack = "".join(traceback.format_exception(type(exc), exc, exc.__traceback__))[-1500:]
        self._emit("error", name=f"{type(exc).__name__}: {exc}"[:200], props={**(props or {}), "stack": stack}, user_id=user_id)

    def flush(self) -> None:
        while not self._q.empty():
            batch = self._drain()
            if batch:
                self._send(batch)

    def shutdown(self) -> None:
        self._stop.set()
        self.flush()

    # ---------- internals ----------

    def _emit(self, type_: str, *, name: Optional[str] = None, props: Optional[Dict[str, Any]] = None, user_id: Optional[str] = None, path: Optional[str] = None) -> None:
        if not self.enabled:
            return
        with self._lock:
            merged = {**self._super, **(props or {})}
        ev: Dict[str, Any] = {
            "type": type_,
            "ts": _now_ms(),
            "sessionId": self.session_id,
            "anonymousId": user_id or self.anonymous_id,
            "context": self._context,
        }
        if name is not None:
            ev["name"] = name
        if user_id:
            ev["userId"] = user_id
        if path:
            ev["path"] = path
            ev["url"] = path
        if merged:
            ev["props"] = scrub(merged)
        if self.before_send:
            ev = self.before_send(ev)  # type: ignore[assignment]
            if ev is None:
                return
        if self.on_event:
            try:
                self.on_event(ev)
            except Exception:  # never break the host app
                log.exception("rastro on_event failed")
        if not self.endpoint:
            return
        try:
            self._q.put_nowait(ev)
        except queue.Full:
            if self.debug:
                log.warning("rastro queue full, dropping event")
        if self._q.qsize() >= self.batch_size and not self._thread:
            self.flush()

    def _drain(self) -> List[Dict[str, Any]]:
        batch: List[Dict[str, Any]] = []
        while len(batch) < self.batch_size:
            try:
                batch.append(self._q.get_nowait())
            except queue.Empty:
                break
        return batch

    def _loop(self) -> None:
        last = time.monotonic()
        while not self._stop.is_set():
            time.sleep(0.2)
            if self._q.qsize() >= self.batch_size or (time.monotonic() - last >= self.flush_interval and not self._q.empty()):
                batch = self._drain()
                if batch:
                    self._send(batch)
                last = time.monotonic()

    def _send(self, batch: List[Dict[str, Any]]) -> bool:
        body = json.dumps({"appId": self.app_id, "sentAt": _now_ms(), "sdk": {"name": "rastro-python", "version": VERSION}, "events": batch}, default=str).encode()
        req = urllib.request.Request(self.endpoint or "", data=body, method="POST", headers={"content-type": "application/json", "user-agent": f"rastro-python/{VERSION}", **self.headers})
        for attempt in range(self.max_retries + 1):
            try:
                with urllib.request.urlopen(req, timeout=self.timeout) as res:
                    if 200 <= res.status < 300:
                        return True
            except urllib.error.HTTPError as e:
                if 400 <= e.code < 500:
                    if self.debug:
                        log.warning("rastro: server rejected batch (%s), dropping", e.code)
                    return False
            except Exception as e:  # network error: retry
                if self.debug:
                    log.warning("rastro: send failed (%s), retrying", e)
            time.sleep(min(0.25 * 2 ** attempt, 4))
        return False


_default: Optional[Rastro] = None


def init(**kwargs: Any) -> Rastro:
    """Create the global client once; later calls return the same instance."""
    global _default
    if _default is None:
        _default = Rastro(**kwargs)
    return _default


def get() -> Optional[Rastro]:
    return _default


def _require() -> Rastro:
    if _default is None:
        raise RuntimeError("rastro.init(...) must be called first")
    return _default


def track(name: str, props: Optional[Dict[str, Any]] = None, **kw: Any) -> None:
    _require().track(name, props, **kw)


def identify(user_id: str, traits: Optional[Dict[str, Any]] = None) -> None:
    _require().identify(user_id, traits)


def register(props: Dict[str, Any]) -> None:
    _require().register(props)


def capture_exception(exc: BaseException, props: Optional[Dict[str, Any]] = None, **kw: Any) -> None:
    _require().capture_exception(exc, props, **kw)


def flush() -> None:
    if _default:
        _default.flush()


def shutdown() -> None:
    if _default:
        _default.shutdown()
