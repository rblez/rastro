# rastro (Go)

Rastro telemetry client for Go services. Standard library only, batched in a background goroutine, same wire protocol as the web SDK ([PROTOCOL.md](../../PROTOCOL.md)).

```bash
go get github.com/rblez/rastro/sdks/go
```

```go
import rastro "github.com/rblez/rastro/sdks/go"

r := rastro.New(rastro.Config{Endpoint: "https://api.example.com/events", AppID: "my-api"})
defer r.Close()

r.Register(rastro.Props{"service": "billing"})
r.Track("order_paid", rastro.Props{"total": 4.99}, rastro.WithUser("user_42"))
r.CaptureError(err, nil, rastro.WithPath("/pay"))

http.ListenAndServe(":8080", r.Middleware(mux)) // one "request" event per request + panics
```

**Español:** cliente de telemetría para Go con el mismo protocolo que el SDK web. Sin dependencias; incluye middleware HTTP que mide cada petición y captura panics.
