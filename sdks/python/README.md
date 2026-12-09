# rastro (Python)

Rastro telemetry client for Python servers, workers and scripts. Standard library only, batched on a background thread, same wire protocol as the web SDK ([PROTOCOL.md](../../PROTOCOL.md)).

```bash
pip install rastro
```

```python
import rastro

rastro.init(endpoint="https://api.example.com/events", app_id="my-api")
rastro.register({"service": "billing", "version": "1.4.0"})
rastro.track("order_paid", {"total": 4.99}, user_id="user_42", path="/orders")

try:
    charge()
except Exception as e:
    rastro.capture_exception(e, user_id="user_42")
```

Keys that look sensitive (`password`, `contraseña`, `token`, `api_key`, `cvv`…) are masked before sending. Pending events are flushed on exit.

**Español:** cliente de telemetría para Python con el mismo protocolo que el SDK web. Solo librería estándar; envía en lotes desde un hilo en segundo plano y enmascara claves sensibles.
