package rastro

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"
)

type sink struct {
	mu      sync.Mutex
	batches []map[string]any
	calls   int
	codes   []int
}

func (s *sink) handler(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	defer s.mu.Unlock()
	code := 204
	if len(s.codes) > 0 {
		code = s.codes[min(s.calls, len(s.codes)-1)]
	}
	s.calls++
	if code < 300 {
		var b map[string]any
		body, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(body, &b)
		s.batches = append(s.batches, b)
	}
	w.WriteHeader(code)
}

func TestSendsProtocolBatch(t *testing.T) {
	s := &sink{}
	srv := httptest.NewServer(http.HandlerFunc(s.handler))
	defer srv.Close()
	c := New(Config{Endpoint: srv.URL, AppID: "api", FlushInterval: time.Hour})
	c.Register(Props{"service": "billing"})
	c.Track("order_paid", Props{"total": 4.99, "card_number": "4111"}, WithUser("u1"), WithPath("/orders"))
	c.Close()
	if len(s.batches) != 1 {
		t.Fatalf("batches=%d", len(s.batches))
	}
	b := s.batches[0]
	if b["appId"] != "api" || b["sdk"].(map[string]any)["name"] != "rastro-go" {
		t.Fatalf("bad batch %v", b)
	}
	e := b["events"].([]any)[0].(map[string]any)
	p := e["props"].(map[string]any)
	if e["type"] != "custom" || e["name"] != "order_paid" || e["userId"] != "u1" || e["path"] != "/orders" {
		t.Fatalf("bad event %v", e)
	}
	if p["service"] != "billing" || p["card_number"] != "[masked]" {
		t.Fatalf("bad props %v", p)
	}
}

func TestRetriesThenDrops4xx(t *testing.T) {
	s := &sink{codes: []int{503, 204}}
	srv := httptest.NewServer(http.HandlerFunc(s.handler))
	defer srv.Close()
	c := New(Config{Endpoint: srv.URL, FlushInterval: time.Hour})
	c.Track("x", nil)
	c.Close()
	if s.calls != 2 || len(s.batches) != 1 {
		t.Fatalf("calls=%d batches=%d", s.calls, len(s.batches))
	}
	s2 := &sink{codes: []int{400, 204}}
	srv2 := httptest.NewServer(http.HandlerFunc(s2.handler))
	defer srv2.Close()
	c2 := New(Config{Endpoint: srv2.URL, FlushInterval: time.Hour})
	c2.Track("x", nil)
	c2.Close()
	if s2.calls != 1 || len(s2.batches) != 0 {
		t.Fatalf("4xx calls=%d batches=%d", s2.calls, len(s2.batches))
	}
}

func TestBeforeSendErrorAndMiddleware(t *testing.T) {
	var seen []Event
	c := New(Config{OnEvent: func(e Event) { seen = append(seen, e) }, BeforeSend: func(e *Event) *Event {
		if e.Name == "drop" {
			return nil
		}
		return e
	}})
	c.Track("drop", nil)
	c.CaptureError(errors.New("boom"), nil)
	h := c.Middleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(201) }))
	h.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest("POST", "/pay", nil))
	if len(seen) != 2 || seen[0].Type != "error" || seen[1].Name != "request" || seen[1].Props["status"] != 201 || seen[1].Path != "/pay" {
		t.Fatalf("seen=%+v", seen)
	}
}

func TestBackgroundFlush(t *testing.T) {
	s := &sink{}
	srv := httptest.NewServer(http.HandlerFunc(s.handler))
	defer srv.Close()
	c := New(Config{Endpoint: srv.URL, FlushInterval: 100 * time.Millisecond})
	defer c.Close()
	c.Track("bg", nil)
	for i := 0; i < 30; i++ {
		s.mu.Lock()
		n := len(s.batches)
		s.mu.Unlock()
		if n > 0 {
			return
		}
		time.Sleep(50 * time.Millisecond)
	}
	t.Fatal("no background flush")
}
