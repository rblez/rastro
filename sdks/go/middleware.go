package rastro

import (
	"fmt"
	"net/http"
	"time"
)

type statusWriter struct {
	http.ResponseWriter
	status int
}

func (w *statusWriter) WriteHeader(s int) { w.status = s; w.ResponseWriter.WriteHeader(s) }

// Middleware records one "request" custom event per HTTP request (method, route, status, duration)
// and an "error" event for panics, which it re-panics after recording.
func (c *Client) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		sw := &statusWriter{ResponseWriter: w, status: 200}
		defer func() {
			if rec := recover(); rec != nil {
				c.CaptureError(fmt.Errorf("panic: %v", rec), Props{"method": r.Method}, WithPath(r.URL.Path))
				panic(rec)
			}
			c.Track("request", Props{"method": r.Method, "status": sw.status, "durationMs": time.Since(start).Milliseconds()}, WithPath(r.URL.Path))
		}()
		next.ServeHTTP(sw, r)
	})
}
