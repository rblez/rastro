"""Rastro telemetry client for Python. Standard library only, thread-safe, batched.

    import rastro
    rastro.init(endpoint="https://api.example.com/events", app_id="my-api")
    rastro.track("order_paid", {"total": 4.99}, user_id="user_42")
    rastro.flush()
"""
from .client import Rastro, init, get, track, identify, register, capture_exception, flush, shutdown

__all__ = ["Rastro", "init", "get", "track", "identify", "register", "capture_exception", "flush", "shutdown"]
__version__ = "0.1.0"
