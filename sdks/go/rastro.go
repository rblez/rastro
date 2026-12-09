// Package rastro is the Go telemetry client for Rastro. Standard library only,
// batched in a background goroutine, same wire protocol as the web SDK.
//
//	r := rastro.New(rastro.Config{Endpoint: "https://api.example.com/events", AppID: "my-api"})
//	defer r.Close()
//	r.Track("order_paid", rastro.Props{"total": 4.99}, rastro.WithUser("user_42"))
package rastro

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"regexp"
	"runtime"
	"runtime/debug"
	"sync"
	"time"
)

const Version = "0.1.0"

var sensitive = regexp.MustCompile(`(?i)pass|contrase|card|tarjeta|cvv|cvc|ssn|secret|token|apikey|api_key|iban|clave|otp|\bpin\b|cedula|dni|passport|pasaporte|authorization|cookie`)

// Props are free-form event properties.
type Props map[string]any

// Event follows the Rastro v1 protocol.
type Event struct {
	Type        string         `json:"type"`
	Name        string         `json:"name,omitempty"`
	Ts          int64          `json:"ts"`
	SessionID   string         `json:"sessionId"`
	AnonymousID string         `json:"anonymousId"`
	UserID      string         `json:"userId,omitempty"`
	URL         string         `json:"url,omitempty"`
	Path        string         `json:"path,omitempty"`
	Props       Props          `json:"props,omitempty"`
	Context     map[string]any `json:"context,omitempty"`
}

// Config configures a Client. Only Endpoint is needed to send.
type Config struct {
	Endpoint      string
	AppID         string
	Headers       map[string]string
	BatchSize     int           // default 50
	FlushInterval time.Duration // default 5s
	MaxQueue      int           // default 10000
	MaxRetries    int           // default 3
	HTTPClient    *http.Client
	BeforeSend    func(*Event) *Event // return nil to drop
	OnEvent       func(Event)
	AnonymousID   string
	Disabled      bool
}

// Client is safe for concurrent use.
type Client struct {
	cfg     Config
	session string
	anon    string
	mu      sync.Mutex
	queue   []Event
	super   Props
	wake    chan struct{}
	done    chan struct{}
	wg      sync.WaitGroup
	once    sync.Once
	ctx     map[string]any
}

// Option customises one event.
type Option func(*Event)

// WithUser sets the event's user id.
func WithUser(id string) Option { return func(e *Event) { e.UserID = id; e.AnonymousID = id } }

// WithPath sets the route or endpoint the event happened on.
func WithPath(p string) Option { return func(e *Event) { e.Path = p; e.URL = p } }

func uid() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// New creates a client and starts its sender goroutine when Endpoint is set.
func New(cfg Config) *Client {
	if cfg.BatchSize <= 0 {
		cfg.BatchSize = 50
	}
	if cfg.FlushInterval <= 0 {
		cfg.FlushInterval = 5 * time.Second
	}
	if cfg.MaxQueue <= 0 {
		cfg.MaxQueue = 10000
	}
	if cfg.MaxRetries < 0 {
		cfg.MaxRetries = 0
	} else if cfg.MaxRetries == 0 {
		cfg.MaxRetries = 3
	}
	if cfg.HTTPClient == nil {
		cfg.HTTPClient = &http.Client{Timeout: 5 * time.Second}
	}
	c := &Client{cfg: cfg, session: uid(), anon: cfg.AnonymousID, super: Props{}, wake: make(chan struct{}, 1), done: make(chan struct{}),
		ctx: map[string]any{"runtime": "go", "runtimeVersion": runtime.Version(), "os": runtime.GOOS, "arch": runtime.GOARCH}}
	if c.anon == "" {
		c.anon = uid()
	}
	if cfg.Endpoint != "" && !cfg.Disabled {
		c.wg.Add(1)
		go c.loop()
	}
	return c
}

// Track records a custom event.
func (c *Client) Track(name string, props Props, opts ...Option) { c.emit("custom", name, props, opts) }

// Identify links later events to a user.
func (c *Client) Identify(userID string, traits Props) {
	c.emit("identify", userID, traits, []Option{WithUser(userID)})
}

// Register merges props into every following event.
func (c *Client) Register(props Props) {
	c.mu.Lock()
	for k, v := range props {
		c.super[k] = v
	}
	c.mu.Unlock()
}

// CaptureError records an error with the current stack.
func (c *Client) CaptureError(err error, props Props, opts ...Option) {
	if err == nil {
		return
	}
	p := Props{}
	for k, v := range props {
		p[k] = v
	}
	st := string(debug.Stack())
	if len(st) > 1500 {
		st = st[:1500]
	}
	p["stack"] = st
	name := fmt.Sprintf("%T: %v", err, err)
	if len(name) > 200 {
		name = name[:200]
	}
	c.emit("error", name, p, opts)
}

// Flush sends everything queued now.
func (c *Client) Flush() {
	for {
		b := c.drain()
		if len(b) == 0 {
			return
		}
		c.send(b)
	}
}

// Close stops the sender and flushes pending events.
func (c *Client) Close() {
	c.once.Do(func() {
		close(c.done)
		c.wg.Wait()
		c.Flush()
	})
}

func scrub(p Props) Props {
	if p == nil {
		return nil
	}
	out := Props{}
	for k, v := range p {
		switch {
		case sensitive.MatchString(k):
			out[k] = "[masked]"
		default:
			if m, ok := v.(map[string]any); ok {
				out[k] = map[string]any(scrub(Props(m)))
			} else if m, ok := v.(Props); ok {
				out[k] = scrub(m)
			} else {
				out[k] = v
			}
		}
	}
	return out
}

func (c *Client) emit(typ, name string, props Props, opts []Option) {
	if c.cfg.Disabled {
		return
	}
	c.mu.Lock()
	merged := Props{}
	for k, v := range c.super {
		merged[k] = v
	}
	c.mu.Unlock()
	for k, v := range props {
		merged[k] = v
	}
	e := &Event{Type: typ, Name: name, Ts: time.Now().UnixMilli(), SessionID: c.session, AnonymousID: c.anon, Context: c.ctx}
	if len(merged) > 0 {
		e.Props = scrub(merged)
	}
	for _, o := range opts {
		o(e)
	}
	if c.cfg.BeforeSend != nil {
		if e = c.cfg.BeforeSend(e); e == nil {
			return
		}
	}
	if c.cfg.OnEvent != nil {
		c.cfg.OnEvent(*e)
	}
	if c.cfg.Endpoint == "" {
		return
	}
	c.mu.Lock()
	if len(c.queue) < c.cfg.MaxQueue {
		c.queue = append(c.queue, *e)
	}
	full := len(c.queue) >= c.cfg.BatchSize
	c.mu.Unlock()
	if full {
		select {
		case c.wake <- struct{}{}:
		default:
		}
	}
}

func (c *Client) drain() []Event {
	c.mu.Lock()
	defer c.mu.Unlock()
	n := len(c.queue)
	if n > c.cfg.BatchSize {
		n = c.cfg.BatchSize
	}
	b := append([]Event(nil), c.queue[:n]...)
	c.queue = c.queue[n:]
	return b
}

func (c *Client) loop() {
	defer c.wg.Done()
	t := time.NewTicker(c.cfg.FlushInterval)
	defer t.Stop()
	for {
		select {
		case <-c.done:
			return
		case <-t.C:
		case <-c.wake:
		}
		if b := c.drain(); len(b) > 0 {
			c.send(b)
		}
	}
}

func (c *Client) send(batch []Event) bool {
	body, err := json.Marshal(map[string]any{"appId": c.cfg.AppID, "sentAt": time.Now().UnixMilli(),
		"sdk": map[string]string{"name": "rastro-go", "version": Version}, "events": batch})
	if err != nil {
		return false
	}
	for attempt := 0; attempt <= c.cfg.MaxRetries; attempt++ {
		req, _ := http.NewRequestWithContext(context.Background(), http.MethodPost, c.cfg.Endpoint, bytes.NewReader(body))
		req.Header.Set("content-type", "application/json")
		req.Header.Set("user-agent", "rastro-go/"+Version)
		for k, v := range c.cfg.Headers {
			req.Header.Set(k, v)
		}
		res, err := c.cfg.HTTPClient.Do(req)
		if err == nil {
			res.Body.Close()
			if res.StatusCode < 300 {
				return true
			}
			if res.StatusCode < 500 {
				return false // rejected: do not retry
			}
		}
		d := time.Duration(250<<attempt) * time.Millisecond
		if d > 4*time.Second {
			d = 4 * time.Second
		}
		time.Sleep(d)
	}
	return false
}
