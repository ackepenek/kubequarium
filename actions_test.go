package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"regexp"
	"strings"
	"testing"
	"time"

	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
)

const (
	scaleWeb    = `{"verb":"scale","kind":"Deployment","ns":"shop","name":"web","replicas":5}`
	restartWeb  = `{"verb":"restart","kind":"Deployment","ns":"shop","name":"web"}`
	deleteWeb   = `{"verb":"delete","kind":"Pod","ns":"shop","name":"web-1","uid":"u1"}`
	pauseWeb    = `{"verb":"pause","kind":"Deployment","ns":"shop","name":"web"}`
	evictWeb    = `{"verb":"evict","kind":"Pod","ns":"shop","name":"web-1","uid":"u1"}`
	cordonNode  = `{"verb":"cordon","kind":"Node","ns":"","name":"n1.example","uid":"u1"}`
	rollbackWeb = `{"verb":"rollback","kind":"Deployment","ns":"shop","name":"web","revision":1,"uid":"u1","generation":7}`
)

// do sends an action as the page does. change can break it.
func do(t *testing.T, k *kube, context, body string, change func(*http.Request)) (int, string) {
	t.Helper()
	r := httptest.NewRequest("POST", "/api/action?context="+url.QueryEscape(context), strings.NewReader(body))
	r.Host = "127.0.0.1:7878"
	r.Header.Set("Origin", "http://127.0.0.1:7878")
	r.Header.Set("Sec-Fetch-Site", "same-origin")
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set(keyHeader, k.key)
	if change != nil {
		change(r)
	}
	w := httptest.NewRecorder()
	testHandler(t, k).ServeHTTP(w, r)
	return w.Code, strings.TrimSpace(w.Body.String())
}

func code(t *testing.T, body string) string {
	var p apiProblem
	if err := json.Unmarshal([]byte(body), &p); err != nil {
		t.Errorf("not a problem: %s", body)
	}
	return p.Code
}

// workload answers every request with an object of generation 7.
func workload(w http.ResponseWriter, r *http.Request) bool {
	switch {
	case strings.Contains(r.URL.Path, "/nodes/"):
		io.WriteString(w, `{"metadata":{"uid":"u1"}}`) // a node has no generation
	case strings.HasSuffix(r.URL.Path, "/eviction"):
		io.WriteString(w, `{"kind":"Status","apiVersion":"v1","metadata":{},"status":"Success","code":201}`)
	default:
		io.WriteString(w, `{"metadata":{"generation":7}}`)
	}
	return true
}

func TestAllowWriteNeedsAKnownContext(t *testing.T) {
	file := writeConfig(t, "a=https://hidden.example")
	for _, name := range []string{"nope", "", "A"} {
		if _, err := newKube(file, "", []string{name}); err == nil {
			t.Errorf("-allow-write %q was accepted", name)
		}
	}
	if _, err := newKube(file+"-missing", "", []string{"a"}); err == nil {
		t.Error("a kubeconfig that cannot be read was accepted")
	}
	one, two := openKube(t, file, "", "a"), openKube(t, file, "", "a")
	if len(one.key) != 64 || one.key == two.key {
		t.Errorf("keys %q and %q", one.key, two.key)
	}
	if k := openKube(t, file, ""); len(k.key) != 64 || len(k.writable) != 0 { // the key is also for the values of an object
		t.Errorf("a read-only program has the key %q and can change %v", k.key, k.writable)
	}
}

func TestActions(t *testing.T) {
	for _, c := range []struct {
		body, answer string
		want         []request // path and body are patterns
	}{
		{scaleWeb, `{"ok":true,"generation":7}`, []request{
			{"PATCH", "/apis/apps/v1/namespaces/shop/deployments/web/scale", "", "application/merge-patch+json", `\{"spec":\{"replicas":5\}\}`},
			{"GET", "/apis/apps/v1/namespaces/shop/deployments/web", "", "", ""}}},
		{`{"verb":"scale","kind":"StatefulSet","ns":"shop","name":"db","replicas":0}`, `{"ok":true,"generation":7}`, []request{
			{"PATCH", "/apis/apps/v1/namespaces/shop/statefulsets/db/scale", "", "application/merge-patch+json", `\{"spec":\{"replicas":0\}\}`},
			{"GET", "/apis/apps/v1/namespaces/shop/statefulsets/db", "", "", ""}}},
		{restartWeb, `{"ok":true,"generation":7}`, []request{
			{"PATCH", "/apis/apps/v1/namespaces/shop/deployments/web", "", "application/strategic-merge-patch+json",
				`\{"spec":\{"template":\{"metadata":\{"annotations":\{"kubectl.kubernetes.io/restartedAt":"[0-9T:Z+-]+"\}\}\}\}\}`}}},
		{`{"verb":"restart","kind":"DaemonSet","ns":"shop","name":"agent"}`, `{"ok":true,"generation":7}`, []request{
			{"PATCH", "/apis/apps/v1/namespaces/shop/daemonsets/agent", "", "application/strategic-merge-patch+json", `.*`}}},
		{pauseWeb, `{"ok":true,"generation":7}`, []request{
			{"PATCH", "/apis/apps/v1/namespaces/shop/deployments/web", "", "application/merge-patch+json", `\{"spec":\{"paused":true\}\}`}}},
		{strings.Replace(pauseWeb, "pause", "resume", 1), `{"ok":true,"generation":7}`, []request{
			{"PATCH", "/apis/apps/v1/namespaces/shop/deployments/web", "", "application/merge-patch+json", `\{"spec":\{"paused":false\}\}`}}},
		{deleteWeb, `{"ok":true,"generation":null}`, []request{
			{"DELETE", "/api/v1/namespaces/shop/pods/web-1", "", "application/json", `\{"apiVersion":"v1","kind":"DeleteOptions","preconditions":\{"uid":"u1"\}\}`}}},
		{evictWeb, `{"ok":true,"generation":null}`, []request{
			{"POST", "/api/v1/namespaces/shop/pods/web-1/eviction", "", "application/json",
				`\{"apiVersion":"policy/v1","deleteOptions":\{"preconditions":\{"uid":"u1"\}\},"kind":"Eviction","metadata":\{"name":"web-1","namespace":"shop"\}\}`}}},
		{cordonNode, `{"ok":true,"generation":null}`, []request{
			{"PATCH", "/api/v1/nodes/n1.example", "", "application/json-patch+json",
				`\[\{"op":"test","path":"/metadata/uid","value":"u1"\},\{"op":"add","path":"/spec/unschedulable","value":true\}\]`}}},
		{strings.Replace(cordonNode, "cordon", "uncordon", 1), `{"ok":true,"generation":null}`, []request{
			{"PATCH", "/api/v1/nodes/n1.example", "", "application/json-patch+json",
				`\[\{"op":"test","path":"/metadata/uid","value":"u1"\},\{"op":"add","path":"/spec/unschedulable","value":false\}\]`}}},
	} {
		api := newFakeAPI(t)
		api.answer = workload
		status, answer := do(t, openKube(t, writeConfig(t, "a="+api.URL), "", "a"), "a", c.body, nil)
		if status != 200 || answer != c.answer {
			t.Errorf("%s: %d %s", c.body, status, answer)
		}
		got := api.seen()
		if len(got) != len(c.want) {
			t.Errorf("%s: sent %v", c.body, got)
			continue
		}
		for i, want := range c.want {
			if !regexp.MustCompile("^" + want.body + "$").MatchString(got[i].body) {
				t.Errorf("%s: body %s", c.body, got[i].body)
			}
			want.body = got[i].body
			if got[i] != want {
				t.Errorf("%s:\n got %v\nwant %v", c.body, got[i], want)
			}
		}
	}
}

func TestScaleWithoutTheGeneration(t *testing.T) {
	api := newFakeAPI(t)
	api.answer = func(w http.ResponseWriter, r *http.Request) bool {
		if r.Method == "GET" {
			sendStatus(w, 403, "Forbidden", "no")
			return true
		}
		return workload(w, r)
	}
	if status, answer := do(t, openKube(t, writeConfig(t, "a="+api.URL), "", "a"), "a", scaleWeb, nil); status != 200 || answer != `{"ok":true,"generation":null}` {
		t.Errorf("%d %s", status, answer)
	}
}

func TestRefusedActionsSendNothing(t *testing.T) {
	api := newFakeAPI(t)
	api.answer = workload
	file := writeConfig(t, "a="+api.URL, "b="+api.URL)
	k := openKube(t, file, "shop", "a")
	header := func(name, value string) func(*http.Request) {
		return func(r *http.Request) { r.Header.Set(name, value) }
	}
	for name, c := range map[string]struct {
		context, body string
		change        func(*http.Request)
		status        int
		code          string // "": not a problem of the API
	}{
		"another context":         {"b", scaleWeb, nil, 403, "readonly"},
		"unknown context":         {"nope", scaleWeb, nil, 403, "readonly"},
		"no context":              {"", scaleWeb, nil, 403, "readonly"},
		"no key":                  {"a", scaleWeb, func(r *http.Request) { r.Header.Del(keyHeader) }, 401, "badkey"},
		"wrong key":               {"a", scaleWeb, header(keyHeader, strings.Repeat("0", 64)), 401, "badkey"},
		"short key":               {"a", scaleWeb, header(keyHeader, k.key[:63]), 401, "badkey"},
		"key in the address":      {"a", scaleWeb, func(r *http.Request) { r.Header.Del(keyHeader); r.URL.RawQuery += "&key=" + k.key }, 401, "badkey"},
		"no origin":               {"a", scaleWeb, func(r *http.Request) { r.Header.Del("Origin") }, 400, "invalid"},
		"null origin":             {"a", scaleWeb, header("Origin", "null"), 400, "invalid"},
		"foreign origin":          {"a", scaleWeb, header("Origin", "https://evil.example"), 400, "invalid"},
		"another port":            {"a", scaleWeb, header("Origin", "http://127.0.0.1:3000"), 400, "invalid"},
		"another name":            {"a", scaleWeb, header("Origin", "http://localhost:7878"), 400, "invalid"},
		"foreign host":            {"a", scaleWeb, func(r *http.Request) { r.Host = "evil.example"; r.Header.Set("Origin", "http://evil.example") }, 403, ""},
		"foreign site":            {"a", scaleWeb, header("Sec-Fetch-Site", "cross-site"), 403, ""},
		"GET":                     {"a", scaleWeb, func(r *http.Request) { r.Method = "GET" }, 405, ""},
		"no content type":         {"a", scaleWeb, func(r *http.Request) { r.Header.Del("Content-Type") }, 400, "invalid"},
		"a form":                  {"a", scaleWeb, header("Content-Type", "text/plain"), 400, "invalid"},
		"outside":                 {"a", strings.Replace(scaleWeb, "shop", "bank", 1), nil, 403, "outside"},
		"no body":                 {"a", ``, nil, 400, "invalid"},
		"null":                    {"a", `null`, nil, 400, "invalid"},
		"unknown field":           {"a", `{"verb":"restart","kind":"Deployment","ns":"shop","name":"web","patch":{}}`, nil, 400, "invalid"},
		"two actions":             {"a", restartWeb + restartWeb, nil, 400, "invalid"},
		"too long":                {"a", `{"verb":"restart","kind":"Deployment","ns":"shop","name":"` + strings.Repeat("w", maxBody) + `"}`, nil, 400, "invalid"},
		"unknown verb":            {"a", strings.Replace(restartWeb, "restart", "patch", 1), nil, 400, "invalid"},
		"delete a deployment":     {"a", strings.Replace(deleteWeb, "Pod", "Deployment", 1), nil, 400, "invalid"},
		"restart a pod":           {"a", strings.Replace(restartWeb, "Deployment", "Pod", 1), nil, 400, "invalid"},
		"restart a job":           {"a", strings.Replace(restartWeb, "Deployment", "Job", 1), nil, 400, "invalid"},
		"scale a daemonset":       {"a", strings.Replace(scaleWeb, "Deployment", "DaemonSet", 1), nil, 400, "invalid"},
		"scale without a number":  {"a", strings.Replace(scaleWeb, `,"replicas":5`, "", 1), nil, 400, "invalid"},
		"minus one":               {"a", strings.Replace(scaleWeb, "5", "-1", 1), nil, 400, "invalid"},
		"501":                     {"a", strings.Replace(scaleWeb, "5", "501", 1), nil, 400, "invalid"},
		"scale with a revision":   {"a", strings.Replace(scaleWeb, "}", `,"revision":2}`, 1), nil, 400, "invalid"},
		"restart, generation":     {"a", strings.Replace(restartWeb, "}", `,"generation":2}`, 1), nil, 400, "invalid"},
		"delete, generation":      {"a", strings.Replace(deleteWeb, "}", `,"generation":2}`, 1), nil, 400, "invalid"},
		"restart with a uid":      {"a", strings.Replace(restartWeb, "}", `,"uid":"u1"}`, 1), nil, 400, "invalid"},
		"rollback, no revision":   {"a", strings.Replace(rollbackWeb, `"revision":1,`, "", 1), nil, 400, "invalid"},
		"rollback to minus one":   {"a", strings.Replace(rollbackWeb, `"revision":1`, `"revision":-1`, 1), nil, 400, "invalid"},
		"rollback, no uid":        {"a", strings.Replace(rollbackWeb, `"uid":"u1",`, "", 1), nil, 400, "invalid"},
		"rollback, no generation": {"a", strings.Replace(rollbackWeb, `,"generation":7`, "", 1), nil, 400, "invalid"},
		"rollback with replicas":  {"a", strings.Replace(rollbackWeb, "}", `,"replicas":0}`, 1), nil, 400, "invalid"},
		"rollback a pod":          {"a", strings.Replace(rollbackWeb, "Deployment", "Pod", 1), nil, 400, "invalid"},
		"rollback outside":        {"a", strings.Replace(rollbackWeb, "shop", "bank", 1), nil, 403, "outside"},
		"pause a statefulset":     {"a", strings.Replace(pauseWeb, "Deployment", "StatefulSet", 1), nil, 400, "invalid"},
		"resume a daemonset":      {"a", `{"verb":"resume","kind":"DaemonSet","ns":"shop","name":"web"}`, nil, 400, "invalid"},
		"pause with a uid":        {"a", strings.Replace(pauseWeb, "}", `,"uid":"u1"}`, 1), nil, 400, "invalid"},
		"pause with a revision":   {"a", strings.Replace(pauseWeb, "}", `,"revision":1}`, 1), nil, 400, "invalid"},
		"half a pod":              {"a", strings.Replace(scaleWeb, "5", "1.5", 1), nil, 400, "invalid"},
		"number as text":          {"a", strings.Replace(scaleWeb, "5", `"5"`, 1), nil, 400, "invalid"},
		"restart with a number":   {"a", strings.Replace(restartWeb, "}", `,"replicas":0}`, 1), nil, 400, "invalid"},
		"delete without a uid":    {"a", strings.Replace(deleteWeb, `,"uid":"u1"`, "", 1), nil, 400, "invalid"},
		"path in the name":        {"a", strings.Replace(restartWeb, "web", "web/scale", 1), nil, 400, "invalid"},
		"path up":                 {"a", strings.Replace(restartWeb, "web", "..", 1), nil, 400, "invalid"},
		"coded path":              {"a", strings.Replace(restartWeb, "web", "web%2Fscale", 1), nil, 400, "invalid"},
		"query in the name":       {"a", strings.Replace(restartWeb, "web", "web?dryRun=All", 1), nil, 400, "invalid"},
		"path in the namespace":   {"a", strings.Replace(restartWeb, "shop", "shop/secrets", 1), nil, 400, "invalid"},
		"evict without a uid":     {"a", strings.Replace(evictWeb, `,"uid":"u1"`, "", 1), nil, 400, "invalid"},
		"evict a deployment":      {"a", strings.Replace(evictWeb, "Pod", "Deployment", 1), nil, 400, "invalid"},
		"evict outside":           {"a", strings.Replace(evictWeb, "shop", "bank", 1), nil, 403, "outside"},
		"evict, no key":           {"a", evictWeb, func(r *http.Request) { r.Header.Del(keyHeader) }, 401, "badkey"},
		"cordon without a uid":    {"a", strings.Replace(cordonNode, `,"uid":"u1"`, "", 1), nil, 400, "invalid"},
		"cordon with a namespace": {"a", strings.Replace(cordonNode, `"ns":""`, `"ns":"shop"`, 1), nil, 400, "invalid"},
		"cordon a pod":            {"a", strings.Replace(evictWeb, "evict", "cordon", 1), nil, 400, "invalid"},
		"delete a node":           {"a", strings.Replace(cordonNode, "cordon", "delete", 1), nil, 400, "invalid"},
		"drain a node":            {"a", strings.Replace(cordonNode, "cordon", "drain", 1), nil, 400, "invalid"},
		"path in the node":        {"a", strings.Replace(cordonNode, "n1.example", "n1/status", 1), nil, 400, "invalid"},
		"cordon in one namespace": {"a", cordonNode, nil, 403, "outside"},
		"no namespace":            {"a", strings.Replace(restartWeb, "shop", "", 1), nil, 400, "invalid"},
	} {
		status, answer := do(t, k, c.context, c.body, c.change)
		if status != c.status || (c.code != "" && code(t, answer) != c.code) {
			t.Errorf("%s: %d %s", name, status, answer)
		}
	}
	readOnly := openKube(t, file, "")
	for _, body := range []string{scaleWeb, restartWeb, deleteWeb, pauseWeb, rollbackWeb, evictWeb, cordonNode} {
		if status, answer := do(t, readOnly, "a", body, nil); status != 403 || code(t, answer) != "readonly" {
			t.Errorf("without the flag: %d %s", status, answer)
		}
	}
	if len(api.seen()) != 0 {
		t.Errorf("the cluster got %v", api.seen())
	}
}

func TestActionReachesOnlyItsCluster(t *testing.T) {
	x, y := newFakeAPI(t), newFakeAPI(t)
	x.answer, y.answer = workload, workload
	file := writeConfig(t, "x="+x.URL, "y="+y.URL)
	k := openKube(t, file, "", "x", "y")
	if status, answer := do(t, k, "x", restartWeb, nil); status != 200 {
		t.Fatal(answer)
	}
	if len(x.seen()) != 1 || len(y.seen()) != 0 {
		t.Errorf("x got %v, y got %v", x.seen(), y.seen())
	}
	// Now the kubeconfig gives the name to the other cluster.
	saveConfig(t, file, "x="+y.URL)
	if status, answer := do(t, k, "x", restartWeb, nil); status != 422 || len(y.seen()) != 0 {
		t.Errorf("after the name moved: %d %s, y got %v", status, answer, y.seen())
	}
}

func TestProblemsOfTheCluster(t *testing.T) {
	for _, c := range []struct {
		cluster int
		reason  string
		status  int
		code    string
	}{
		{401, "Unauthorized", 401, "unauthorized"}, {403, "Forbidden", 403, "forbidden"}, {404, "NotFound", 404, "gone"}, {409, "Conflict", 409, "conflict"},
		{422, "Invalid", 422, "rejected"}, {429, "TooManyRequests", 422, "rejected"}, {500, "InternalError", 502, "unreachable"}, {503, "ServiceUnavailable", 502, "unreachable"},
	} {
		api := newFakeAPI(t)
		api.answer = func(w http.ResponseWriter, r *http.Request) bool {
			w.Header().Set("Retry-After", "0")
			sendStatus(w, c.cluster, c.reason, "because")
			return true
		}
		status, answer := do(t, openKube(t, writeConfig(t, "a="+api.URL), "", "a"), "a", restartWeb, nil)
		if status != c.status || code(t, answer) != c.code || !strings.Contains(answer, "because") {
			t.Errorf("%d: %d %s", c.cluster, status, answer)
		}
		if n := len(api.seen()); n != 1 {
			t.Errorf("%d: sent %d times", c.cluster, n)
		}
	}
	gone := newFakeAPI(t)
	gone.Close()
	if status, answer := do(t, openKube(t, writeConfig(t, "a="+gone.URL), "", "a"), "a", restartWeb, nil); status != 502 || code(t, answer) != "unreachable" {
		t.Errorf("no answer: %d %s", status, answer)
	}
}

func TestChangeIsNotRedirected(t *testing.T) {
	api, other := newFakeAPI(t), newFakeAPI(t)
	for _, target := range []string{api.URL, other.URL} {
		before := len(api.seen())
		api.answer = func(w http.ResponseWriter, r *http.Request) bool {
			http.Redirect(w, r, target+r.URL.Path, http.StatusTemporaryRedirect)
			return true
		}
		status, _ := do(t, openKube(t, writeConfig(t, "a="+api.URL), "", "a"), "a", restartWeb, nil)
		if status == 200 || len(api.seen()) != before+1 || len(other.seen()) != 0 {
			t.Errorf("%d, sent %v, the other server got %v", status, api.seen(), other.seen())
		}
	}
}

func TestWriteOnly(t *testing.T) {
	c, err := newChange(apiAction{Verb: "restart", Kind: "Deployment", NS: "shop", Name: "web"}, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	const good = "https://cluster/apis/apps/v1/namespaces/shop/deployments/web"
	for name, r := range map[string]struct {
		method, url, contentType, body string
		ok                             bool
	}{
		"exact":          {"PATCH", good, c.contentType, string(c.body), true},
		"method":         {"PUT", good, c.contentType, string(c.body), false},
		"GET":            {"GET", good, c.contentType, string(c.body), false},
		"path":           {"PATCH", good + "/scale", c.contentType, string(c.body), false},
		"other object":   {"PATCH", good + "2", c.contentType, string(c.body), false},
		"query":          {"PATCH", good + "?force=true", c.contentType, string(c.body), false},
		"content type":   {"PATCH", good, "application/json-patch+json", string(c.body), false},
		"body":           {"PATCH", good, c.contentType, `{"spec":{"replicas":0}}`, false},
		"no body":        {"PATCH", good, c.contentType, "", false},
		"another server": {"PATCH", strings.Replace(good, "cluster", "evil", 1), c.contentType, string(c.body), false},
	} {
		next := &countTrips{}
		guard := &writeOnly{next: next, base: &url.URL{Scheme: "https", Host: "cluster"}, change: c}
		for try := range 2 {
			sent := httptest.NewRequest(r.method, r.url, strings.NewReader(r.body))
			sent.Header.Set("Content-Type", r.contentType)
			if _, err := guard.RoundTrip(sent); (err == nil) != (r.ok && try == 0) {
				t.Errorf("%s, try %d: %v", name, try+1, err)
			}
		}
		if want := map[bool]int{true: 1}[r.ok]; next.n != want {
			t.Errorf("%s: %d requests went out", name, next.n)
		}
	}
}

// An eviction is asked for one time, and nothing else follows, whatever the cluster says.
func TestRefusedEviction(t *testing.T) {
	budget := metav1.StatusCause{Type: "DisruptionBudget", Message: "The disruption budget web needs 2 healthy pods and has 2 currently"}
	for name, c := range map[string]struct {
		cluster int32
		reason  metav1.StatusReason
		message string
		causes  []metav1.StatusCause
		status  int
		want    apiProblem
	}{
		"budget": {429, "TooManyRequests", "Cannot evict pod as it would violate the pod's disruption budget.", []metav1.StatusCause{budget}, 429,
			apiProblem{"budget", "Cannot evict pod as it would violate the pod's disruption budget. " + budget.Message}},
		"busy":        {429, "TooManyRequests", "later", nil, 422, apiProblem{"rejected", "later"}},
		"two budgets": {500, "InternalError", "This pod has more than one PodDisruptionBudget", nil, 422, apiProblem{"rejected", "This pod has more than one PodDisruptionBudget"}},
		"new pod":     {409, "Conflict", "the uid is different", nil, 409, apiProblem{"conflict", "the uid is different"}},
		"gone":        {404, "NotFound", "not found", nil, 404, apiProblem{"gone", "not found"}},
		"forbidden":   {403, "Forbidden", "no", nil, 403, apiProblem{"forbidden", "no"}},
	} {
		api := newFakeAPI(t)
		api.answer = func(w http.ResponseWriter, r *http.Request) bool {
			w.Header().Set("Retry-After", "0")
			w.WriteHeader(int(c.cluster))
			json.NewEncoder(w).Encode(metav1.Status{TypeMeta: metav1.TypeMeta{Kind: "Status", APIVersion: "v1"}, Status: "Failure",
				Code: c.cluster, Reason: c.reason, Message: c.message, Details: &metav1.StatusDetails{Causes: c.causes}})
			return true
		}
		status, answer := do(t, openKube(t, writeConfig(t, "a="+api.URL), "", "a"), "a", evictWeb, nil)
		var got apiProblem
		if err := json.Unmarshal([]byte(answer), &got); err != nil || status != c.status || got != c.want {
			t.Errorf("%s: %d %s", name, status, answer)
		}
		if sent := api.seen(); len(sent) != 1 || sent[0].method != "POST" {
			t.Errorf("%s: sent %v", name, sent)
		}
	}
}

// The cluster answers 422 when the test of the uid fails.
func TestCordonOfAnotherNode(t *testing.T) {
	for name, c := range map[string]struct {
		after  string // "": it is not there any more
		status int
		code   string
	}{
		"a new node": {`{"metadata":{"uid":"u2"}}`, 409, "conflict"},
		"gone":       {"", 404, "gone"},
		"the same":   {`{"metadata":{"uid":"u1"}}`, 422, "rejected"},
	} {
		api := newFakeAPI(t)
		api.answer = func(w http.ResponseWriter, r *http.Request) bool {
			if r.Method == "PATCH" {
				sendStatus(w, 422, "Invalid", "because")
			} else if c.after == "" {
				sendStatus(w, 404, "NotFound", "not found")
			} else {
				io.WriteString(w, c.after)
			}
			return true
		}
		status, answer := do(t, openKube(t, writeConfig(t, "a="+api.URL), "", "a"), "a", cordonNode, nil)
		if sent := api.seen(); status != c.status || code(t, answer) != c.code || len(sent) != 2 || sent[1].method != "GET" {
			t.Errorf("%s: %d %s, sent %v", name, status, answer, sent)
		}
	}
}
