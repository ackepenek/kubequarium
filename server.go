package main

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"
)

func newHandler(k *kube, page []byte) (http.Handler, error) {
	show, err := html(page)
	if err != nil {
		return nil, err
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /{$}", show)
	mux.HandleFunc("GET /api/info", func(w http.ResponseWriter, _ *http.Request) { sendJSON(w, http.StatusOK, k.info()) })
	mux.HandleFunc("GET /api/watch", stream(k.watch))
	mux.HandleFunc("GET /api/log", stream(k.log))
	mux.HandleFunc("GET /api/history", k.history)
	mux.HandleFunc("GET /api/object", k.object)
	mux.HandleFunc("GET /api/configmaps", k.configMaps)
	mux.HandleFunc("POST /api/action", k.action)

	return localOnly(mux), nil
}

func (k *kube) watch(ctx context.Context, r *http.Request, send func(any)) {
	fail := func(e apiError) { send(apiMessage{Kind: "cluster", Type: "ERROR", Object: e}) }
	ns, ok := k.scope(r.URL.Query().Get("ns"))
	if !ok {
		fail(apiError{Code: "outside", Text: k.outsideText()})
		return
	}
	client, err := k.client(r.URL.Query().Get("context"))
	if err != nil {
		fail(explainError(err))
		return
	}
	watchCluster(ctx, client, ns, k.namespace, send)
}

func (k *kube) log(ctx context.Context, r *http.Request, send func(any)) {
	query := r.URL.Query()
	ns, ok := k.scope(query.Get("ns"))
	if !ok {
		send(apiLogLine{Note: k.outsideText(), Code: "outside"})
		return
	}
	client, err := k.client(query.Get("context"))
	if err != nil {
		send(logProblem("", err))
		return
	}
	sendLog(ctx, client, ns, query.Get("pod"), query.Get("container"), query.Get("previous") == "1", send)
}

// readQuery gives the fields of an address: each needed one, and perhaps the optional ones, one time each.
func readQuery(r *http.Request, needed, optional []string) (url.Values, error) {
	query, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil {
		return nil, invalid("the address is not valid")
	}
	for _, name := range needed {
		if len(query[name]) != 1 || query[name][0] == "" {
			return nil, invalid(name + " is needed, one time")
		}
	}
	for name, values := range query {
		if !slices.Contains(needed, name) && !slices.Contains(optional, name) {
			return nil, invalid("there is an unknown field in the address")
		}
		if len(values) != 1 {
			return nil, invalid(name + " can be there one time only")
		}
	}
	return query, nil
}

func invalid(message string) error { return &apiProblem{Code: "invalid", Message: message} }

func sendProblem(w http.ResponseWriter, err error) {
	problem := explainWrite(err)
	sendJSON(w, problemStatus[problem.Code], problem)
}

func sendJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(value)
}

// html sends a page that can run only its own script.
func html(page []byte) (http.HandlerFunc, error) {
	script, err := onlyScript(string(page))
	if err != nil {
		return nil, err
	}
	hash := sha256.Sum256([]byte(script))
	policy := "default-src 'none'; script-src 'sha256-" + base64.StdEncoding.EncodeToString(hash[:]) + "'; style-src 'unsafe-inline'; " +
		"font-src data:; img-src data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
	return func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Content-Security-Policy", policy)
		w.Write(page)
	}, nil
}

func onlyScript(page string) (string, error) {
	before, rest, _ := strings.Cut(page, "<script>")
	script, after, ok := strings.Cut(rest, "</script>")
	if !ok || strings.Contains(before, "<script") || strings.Contains(after, "<script") {
		return "", errors.New("a page of this program must have exactly one <script>: build it again with node build.mjs")
	}
	return script, nil
}

// localOnly keeps other web sites out. A site can point its own name at 127.0.0.1, or
// start a request to this server from the browser of the user.
func localOnly(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		host, _, err := net.SplitHostPort(r.Host)
		if err != nil {
			host = r.Host
		}
		isPage := r.URL.Path == "/"
		site := r.Header.Get("Sec-Fetch-Site")
		if (host != "127.0.0.1" && host != "localhost") || (!isPage && site != "" && site != "same-origin" && site != "none") {
			http.Error(w, "only for this computer", http.StatusForbidden)
			return
		}
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Cache-Control", "no-store")
		next.ServeHTTP(w, r)
	})
}

// stream sends what produce gives as server-sent events. Everything stops when the browser goes away.
// A browser cannot read the body of a failed event stream, so produce sends errors as events.
func stream(produce func(ctx context.Context, r *http.Request, send func(any))) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ctx := r.Context()
		queue := make(chan any, 256)
		go produce(ctx, r, func(m any) {
			select {
			case queue <- m:
			case <-ctx.Done():
			}
		})

		w.Header().Set("Content-Type", "text/event-stream")
		out := http.NewResponseController(w)
		out.Flush()
		alive := time.NewTicker(15 * time.Second)
		defer alive.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-alive.C:
				w.Write([]byte(": still here\n\n"))
			case m := <-queue:
				data, err := json.Marshal(m)
				if err != nil {
					return
				}
				w.Write([]byte("data: "))
				w.Write(data)
				w.Write([]byte("\n\n"))
			}
			if len(queue) == 0 {
				if out.Flush() != nil {
					return
				}
			}
		}
	}
}
