package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	corev1 "k8s.io/api/core/v1"
	rbacv1 "k8s.io/api/rbac/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/apimachinery/pkg/runtime/serializer"
	"k8s.io/client-go/kubernetes/scheme"
)

const testPage = "<!doctype html><style>b{}</style><script>let page</script>"

// fakeAPI is a small Kubernetes API server. It remembers every request.
type fakeAPI struct {
	*httptest.Server
	lock     sync.Mutex
	requests []request
	objects  map[string][]any                                  // path of a list -> its objects
	answer   func(w http.ResponseWriter, r *http.Request) bool // false: use the objects
}

type request struct{ method, path, query, contentType, body string }

func newFakeAPI(t *testing.T) *fakeAPI {
	f := &fakeAPI{objects: map[string][]any{}}
	f.Server = httptest.NewServer(f)
	t.Cleanup(func() { f.CloseClientConnections(); f.Close() })
	return f
}

func (f *fakeAPI) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	body, _ := io.ReadAll(r.Body)
	f.lock.Lock()
	f.requests = append(f.requests, request{r.Method, r.URL.Path, r.URL.RawQuery, r.Header.Get("Content-Type"), string(body)})
	f.lock.Unlock()
	w.Header().Set("Content-Type", "application/json")
	if f.answer != nil && f.answer(w, r) {
		return
	}
	if !r.URL.Query().Has("watch") {
		sendStatus(w, 404, "NotFound", "not found")
		return
	}
	out := json.NewEncoder(w)
	kind := "Pod"
	for _, o := range f.objects[r.URL.Path] {
		out.Encode(map[string]any{"type": "ADDED", "object": o})
	}
	// The mark that everything was sent. The informer reads only its annotation and version.
	kinds := map[string]string{"nodes": "Node", "namespaces": "Namespace", "services": "Service", "ingresses": "Ingress", "events": "Event", "deployments": "Deployment",
		"statefulsets": "StatefulSet", "daemonsets": "DaemonSet", "jobs": "Job", "cronjobs": "CronJob"}
	version := "v1"
	if k, ok := kinds[r.URL.Path[strings.LastIndex(r.URL.Path, "/")+1:]]; ok {
		kind = k
	}
	if group, ok := strings.CutPrefix(r.URL.Path, "/apis/"); ok {
		version = strings.Join(strings.Split(group, "/")[:2], "/")
	}
	out.Encode(map[string]any{"type": "BOOKMARK", "object": map[string]any{"kind": kind, "apiVersion": version,
		"metadata": map[string]any{"resourceVersion": "9", "annotations": map[string]string{"k8s.io/initial-events-end": "true"}}}})
	http.NewResponseController(w).Flush()
	<-r.Context().Done()
}

func sendStatus(w http.ResponseWriter, code int, reason, message string) {
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(metav1.Status{TypeMeta: metav1.TypeMeta{Kind: "Status", APIVersion: "v1"}, Status: "Failure",
		Code: int32(code), Reason: metav1.StatusReason(reason), Message: message})
}

func (f *fakeAPI) seen() []request {
	f.lock.Lock()
	defer f.lock.Unlock()
	return slices.Clone(f.requests)
}

// writeConfig makes a kubeconfig with one context for each "name=server".
func writeConfig(t *testing.T, contexts ...string) string {
	file := filepath.Join(t.TempDir(), "config")
	saveConfig(t, file, contexts...)
	return file
}

func saveConfig(t *testing.T, file string, contexts ...string) {
	type object = map[string]any
	var clusters, list []object
	for _, c := range contexts {
		name, server, _ := strings.Cut(c, "=")
		clusters = append(clusters, object{"name": "cluster-" + name, "cluster": object{"server": server}})
		list = append(list, object{"name": name, "context": object{"cluster": "cluster-" + name, "user": "u"}})
	}
	text, _ := json.Marshal(object{"apiVersion": "v1", "kind": "Config", "current-context": "b", "clusters": clusters, "contexts": list,
		"users": []object{{"name": "u", "user": object{"token": "hidden-token"}}}})
	if err := os.WriteFile(file, text, 0o600); err != nil {
		t.Fatal(err)
	}
}

func openKube(t *testing.T, file, namespace string, allowWrite ...string) *kube {
	k, err := newKube(file, namespace, allowWrite)
	if err != nil {
		t.Fatal(err)
	}
	return k
}

func testHandler(t *testing.T, k *kube) http.Handler {
	h, err := newHandler(k, []byte(testPage))
	if err != nil {
		t.Fatal(err)
	}
	return h
}

// events reads an event stream of the program until enough is true, and returns the raw lines.
func events(t *testing.T, k *kube, path string, enough func(line string) bool) []string {
	t.Helper()
	server := httptest.NewServer(testHandler(t, k))
	ctx, stop := context.WithTimeout(context.Background(), 15*time.Second)
	defer server.Close()
	defer stop()
	r, _ := http.NewRequestWithContext(ctx, "GET", server.URL+path, nil)
	response, err := http.DefaultClient.Do(r)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	var lines []string
	for in := bufio.NewScanner(response.Body); in.Scan(); {
		line, ok := strings.CutPrefix(in.Text(), "data: ")
		if !ok {
			continue
		}
		if strings.HasPrefix(line, `{"kind":"usage"`) { // it comes at any moment, see metrics_test.go
			continue
		}
		lines = append(lines, line)
		if enough(line) {
			return lines
		}
	}
	t.Fatalf("%s ended too early: %s", path, lines)
	return nil
}

func after(n int) func(string) bool { return func(string) bool { n--; return n == 0 } }

type countTrips struct{ n int }

func (c *countTrips) RoundTrip(*http.Request) (*http.Response, error) {
	c.n++
	return &http.Response{StatusCode: 200, Body: http.NoBody}, nil
}

func TestReadOnly(t *testing.T) {
	for _, c := range []struct {
		method, base, path string
		ok                 bool
	}{
		{"GET", "/", "/api/v1/pods", true},
		{"GET", "", "/api/v1/nodes", true},
		{"GET", "", "/api/v1/namespaces", true},
		{"GET", "", "/api/v1/services", true},
		{"GET", "", "/api/v1/namespaces/shop/services", true},
		{"GET", "", "/api/v1/namespaces/shop/events", true},
		{"GET", "", "/api/v1/namespaces/shop/pods/web-1", true},
		{"GET", "", "/api/v1/nodes/n1.example", true},
		{"GET", "", "/api/v1/namespaces/shop/services/web", true},
		{"GET", "", "/api/v1/namespaces/shop/configmaps/x", true},
		{"GET", "", "/api/v1/configmaps", true},
		{"GET", "", "/api/v1/namespaces/shop/configmaps", true},
		{"GET", "", "/apis/batch/v1/namespaces/shop/jobs/done", true},
		{"GET", "", "/apis/batch/v1/namespaces/shop/cronjobs/report", true},
		{"GET", "", "/apis/networking.k8s.io/v1/ingresses", true},
		{"GET", "", "/apis/networking.k8s.io/v1/namespaces/shop/ingresses", true},
		{"GET", "", "/apis/networking.k8s.io/v1/namespaces/shop/ingresses/web", true},
		{"GET", "", "/apis/networking.k8s.io/v1/namespaces/shop/ingresses/web/status", false},
		{"GET", "", "/apis/networking.k8s.io/v1/namespaces/shop/networkpolicies", false},
		{"GET", "", "/apis/networkingXk8s.io/v1/ingresses", false},
		{"GET", "", "/apis/networking.k8s.io/v1/ingresses/web", false},
		{"POST", "", "/apis/networking.k8s.io/v1/namespaces/shop/ingresses", false},
		{"DELETE", "", "/apis/networking.k8s.io/v1/namespaces/shop/ingresses/web", false},
		{"PUT", "", "/api/v1/namespaces/shop/configmaps/x", false},
		{"POST", "", "/api/v1/namespaces/shop/pods/web-1/eviction", false},
		{"PATCH", "", "/api/v1/nodes/n1", false},
		{"GET", "", "/api/v1/nodes/n1/proxy", false},
		{"GET", "", "/api/v1/secrets/configmaps", false},
		{"GET", "", "/api/v1/namespaces/shop/configmaps/../secrets/db", false},
		{"GET", "", "/api/v1/namespaces/shop/configmaps/..%2Fsecrets%2Fdb", false},
		{"GET", "", "/api/v1/watch/secrets", false},
		{"GET", "", "/apis/v1/namespaces/shop/secrets/db", false},
		{"GET", "", "/api/v1/namespaces/shop/pods/web-1/log", true},
		{"GET", "", "/apis/apps/v1/deployments", true},
		{"GET", "", "/apis/apps/v1/statefulsets", true},
		{"GET", "", "/apis/apps/v1/namespaces/shop/daemonsets", true},
		{"GET", "", "/apis/apps/v1/namespaces/shop/deployments/web", true},
		{"GET", "", "/apis/apps/v1/namespaces/shop/statefulsets/db", true},
		{"GET", "", "/apis/apps/v1/namespaces/shop/daemonsets/agent", true},
		{"GET", "", "/apis/apps/v1/namespaces/shop/replicasets", true},
		{"GET", "", "/apis/apps/v1/namespaces/shop/controllerrevisions", true},
		{"GET", "", "/apis/apps/v1/replicasets", false},
		{"GET", "", "/apis/apps/v1/controllerrevisions", false},
		{"GET", "", "/apis/apps/v1/namespaces/shop/replicasets/web-abc", false},
		{"GET", "", "/apis/apps/v1/namespaces/shop/controllerrevisions/db-abc", false},
		{"GET", "", "/apis/apps/v1/namespaces/shop/daemonsets/agent/status", false},
		{"GET", "", "/apis/apps/v1/namespaces/shop/daemonsets/a%2Fb", false},
		{"GET", "", "/apis/batch/v1/jobs", true},
		{"GET", "", "/apis/batch/v1/namespaces/shop/cronjobs", true},
		{"GET", "", "/apis/metrics.k8s.io/v1beta1/pods", true},
		{"GET", "", "/apis/metrics.k8s.io/v1beta1/namespaces/shop/pods", true},
		{"GET", "", "/apis/metrics.k8s.io/v1beta1/nodes", true},
		{"GET", "", "/apis/metrics.k8s.io/v1beta1/namespaces/shop/nodes", false},
		{"GET", "", "/apis/metricsXk8s.io/v1beta1/pods", false},
		{"GET", "/k8s/clusters/c-1", "/k8s/clusters/c-1/api/v1/pods", true},
		{"GET", "/k8s/clusters/c-1", "/api/v1/pods", false},
		{"GET", "/k8s/clusters/c-1", "/k8s/clusters/c-2/api/v1/pods", false},
		{"GET", "", "/", false},
		{"GET", "", "/api/v1/secrets", false},
		{"GET", "", "/api/v1/namespaces/shop/secrets", false},
		{"GET", "", "/api/v1/namespaces/shop/secrets/db", false},
		{"GET", "", "/api/v1/namespaces/shop/pods/web-1/exec", false},
		{"GET", "", "/api/v1/namespaces/shop/pods/web-1/attach", false},
		{"GET", "", "/api/v1/namespaces/shop/pods/web-1/portforward", false},
		{"GET", "", "/api/v1/namespaces/shop/pods/web-1/proxy", false},
		{"GET", "", "/api/v1/namespaces/shop/pods/web-1/proxy/api/v1/pods", false},
		{"GET", "", "/api/v1/namespaces/shop/services/web/proxy", false},
		{"GET", "", "/api/v1/nodes/n1/proxy/logs", false},
		{"GET", "", "/api/v1/namespaces/shop/pods/../secrets", false},
		{"GET", "", "/api/v1/namespaces/shop/pods/../log", false},
		{"GET", "", "/api/v1/namespaces/shop/pods/web-1%2Flog", false},
		{"GET", "", "/api/v1/namespaces/shop%2Fsecrets/pods", false},
		{"GET", "", "/api/v1/pods%0A", false},
		{"GET", "", "/api/v1/pods/", false},
		{"GET", "", "/x/api/v1/pods", false},
		{"HEAD", "", "/api/v1/pods", false},
		{"POST", "", "/api/v1/namespaces/shop/pods", false},
		{"PUT", "", "/apis/apps/v1/namespaces/shop/deployments/web", false},
		{"DELETE", "", "/api/v1/namespaces/shop/pods/web-1", false},
		{"PATCH", "", "/apis/apps/v1/namespaces/shop/deployments/web", false},
		{"PATCH", "", "/apis/apps/v1/namespaces/shop/deployments/web/scale", false},
		{"PATCH", "", "/apis/apps/v1/namespaces/shop/daemonsets/agent", false},
		{"DELETE", "", "/apis/apps/v1/namespaces/shop/replicasets", false},
	} {
		next := &countTrips{}
		r := httptest.NewRequest(c.method, "https://cluster"+c.path, nil)
		_, err := readOnly{next, &url.URL{Scheme: "https", Host: "cluster", Path: c.base}}.RoundTrip(r)
		if (err == nil) != c.ok || (next.n == 1) != c.ok {
			t.Errorf("%s %s: allowed %v, want %v", c.method, c.path, err == nil, c.ok)
		}
	}
	for _, other := range []string{"https://evil/api/v1/pods", "http://cluster/api/v1/pods"} {
		if _, err := (readOnly{&countTrips{}, &url.URL{Scheme: "https", Host: "cluster"}}).RoundTrip(httptest.NewRequest("GET", other, nil)); err == nil {
			t.Errorf("%s was allowed", other)
		}
	}
}

// The login header is added again for each redirect, so a redirect must not reach another server.
func TestRedirectIsBlocked(t *testing.T) {
	other, api := newFakeAPI(t), newFakeAPI(t)
	api.answer = func(w http.ResponseWriter, r *http.Request) bool {
		http.Redirect(w, r, other.URL+r.URL.Path, http.StatusTemporaryRedirect)
		return true
	}
	client, err := openKube(t, writeConfig(t, "a="+api.URL), "").client("a")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := client.CoreV1().Pods("").List(t.Context(), metav1.ListOptions{}); err == nil || len(other.seen()) != 0 {
		t.Errorf("error %v, the other server got %v", err, other.seen())
	}
}

func TestLocalOnly(t *testing.T) {
	h := testHandler(t, openKube(t, writeConfig(t, "a=https://hidden.example", "b=https://hidden.example"), ""))
	get := func(host, path, site string) *httptest.ResponseRecorder {
		r := httptest.NewRequest("GET", path, nil)
		r.Host = host
		r.Header.Set("Sec-Fetch-Site", site)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w
	}
	if w := get("127.0.0.1:7878", "/api/info", "same-origin"); w.Code != 200 || !strings.Contains(w.Body.String(), `"cluster":"cluster-a"`) {
		t.Errorf("info: %d %s", w.Code, w.Body)
	}
	for _, path := range []string{"/", "/api/info", "/api/watch?context=a", "/api/log?context=a", "/api/history?context=a", "/api/object?context=a", "/api/configmaps?context=a"} {
		for _, host := range []string{"evil.example", "127.0.0.1.evil.example:7878", "192.168.1.5:7878", "[::1]:7878", ""} {
			if w := get(host, path, "same-origin"); w.Code != 403 {
				t.Errorf("%s with the host %q got %d", path, host, w.Code)
			}
		}
	}
	for _, site := range []string{"cross-site", "same-site"} {
		for _, path := range []string{"/api/watch?context=a", "/api/object?context=a", "/api/configmaps?context=a"} {
			if w := get("127.0.0.1:7878", path, site); w.Code != 403 {
				t.Errorf("%s: %s got %d", path, site, w.Code)
			}
		}
		if w := get("localhost:7878", "/", site); w.Code != 200 {
			t.Errorf("a link to the page got %d", w.Code)
		}
	}
}

func TestPageRunsOnlyItsScript(t *testing.T) {
	h := testHandler(t, openKube(t, writeConfig(t), ""))
	w := httptest.NewRecorder()
	r := httptest.NewRequest("GET", "/", nil)
	r.Host = "127.0.0.1"
	h.ServeHTTP(w, r)
	policy := w.Header().Get("Content-Security-Policy")
	// printf 'let page' | openssl dgst -sha256 -binary | base64
	if !strings.Contains(policy, "script-src 'sha256-dEUUgibzumPSGwjhA/Op6Bf+0VLWcCmxyR9KeNujfSA=';") || !strings.Contains(policy, "default-src 'none'") {
		t.Error(policy)
	}
	for _, bad := range []string{"", "<p>", "<script>1</script><script>2</script>", "<script src=x></script><script>1</script>", "<script>1"} {
		if _, err := newHandler(openKube(t, writeConfig(t), ""), []byte(bad)); err == nil {
			t.Errorf("the page %q was accepted", bad)
		}
	}
}

func TestInfo(t *testing.T) {
	file := writeConfig(t, "a=https://hidden.example", "b=https://hidden.example")
	text := func(k *kube) string { data, _ := json.Marshal(k.info()); return string(data) }

	want := `{"namespace":"shop","contexts":[{"name":"a","cluster":"cluster-a","current":false,"writable":true},` +
		`{"name":"b","cluster":"cluster-b","current":true,"writable":false}],"kubeconfig":["` + file + `"],"pathSeparator":":","error":null}`
	if got := text(openKube(t, file, "shop", "a")); got != want {
		t.Errorf("got  %s\nwant %s", got, want)
	}
	missing := filepath.Join(t.TempDir(), "missing")
	if i := openKube(t, missing, "").info(); i.Error == nil || i.Error.Code != "kubeconfig" || len(i.Contexts) != 0 {
		t.Errorf("a missing file of the flag: %+v", i)
	}
	broken := filepath.Join(t.TempDir(), "broken")
	os.WriteFile(broken, []byte("users:\n- user: {token: hidden-token\n  x: [hidden-token"), 0o600)
	if got := text(openKube(t, broken, "")); !strings.Contains(got, `"contexts":[]`) || !strings.Contains(got, `"code":"kubeconfig"`) || strings.Contains(got, "hidden") {
		t.Errorf("a broken file: %s", got)
	}
	t.Setenv("KUBECONFIG", missing)
	if got := text(openKube(t, "", "")); !strings.Contains(got, `"contexts":[]`) || !strings.Contains(got, `"error":null`) {
		t.Errorf("no file: %s", got)
	}
}

func TestKubeconfigPaths(t *testing.T) {
	file := writeConfig(t, "a=https://hidden.example")
	t.Chdir(filepath.Dir(file))
	t.Setenv("KUBECONFIG", ":config::/other/file:")
	k := openKube(t, "", "")
	if want := []string{file, "/other/file"}; !slices.Equal(k.files, want) {
		t.Errorf("got %v, want %v", k.files, want)
	}
	t.Chdir("/") // the program still reads the same file
	if list, err := k.contexts(); err != nil || len(list) != 1 {
		t.Errorf("%v %v", list, err)
	}
	t.Chdir(filepath.Dir(file))
	if k := openKube(t, "config", ""); !slices.Equal(k.files, []string{file}) {
		t.Errorf("with the flag: %v", k.files)
	}
}

func TestClientNeedsAKnownContext(t *testing.T) {
	k := openKube(t, writeConfig(t, "a=https://hidden.example", "b=https://hidden.example"), "")
	for _, name := range []string{"", "nope"} {
		if _, err := k.client(name); err == nil {
			t.Errorf("context %q was accepted", name)
		}
	}
	if _, err := k.client("a"); err != nil {
		t.Error(err)
	}
}

func TestNothingIsAskedBeforeTheChoice(t *testing.T) {
	api := newFakeAPI(t)
	h := testHandler(t, openKube(t, writeConfig(t, "b="+api.URL), "", "b"))
	for _, path := range []string{"/", "/api/info"} {
		w := httptest.NewRecorder()
		r := httptest.NewRequest("GET", path, nil)
		r.Host = "127.0.0.1:7878"
		h.ServeHTTP(w, r)
		if w.Code != 200 {
			t.Errorf("%s: %d", path, w.Code)
		}
	}
	if len(api.seen()) != 0 {
		t.Errorf("the cluster got %v", api.seen())
	}
}

func meta(kind, version, ns, name string) (metav1.TypeMeta, metav1.ObjectMeta) {
	return metav1.TypeMeta{Kind: kind, APIVersion: version}, metav1.ObjectMeta{Namespace: ns, Name: name, UID: "u1", ResourceVersion: "5"}
}

func TestWatchSendsAllKindsWithoutSecrets(t *testing.T) {
	api := newFakeAPI(t)
	pod := testPod(func(p *corev1.Pod) {
		p.TypeMeta, _ = meta("Pod", "v1", "", "")
		p.ResourceVersion = "5"
		p.Annotations = map[string]string{"kubectl.kubernetes.io/last-applied-configuration": "hidden-annotation"}
		p.Spec.Containers[0].Env = []corev1.EnvVar{{Name: "HIDDEN_NAME", Value: "hidden-value"}}
		p.Spec.Containers[0].Command = []string{"hidden-command"}
		p.Spec.Containers[0].Args = []string{"--password=hidden-argument"}
		p.Spec.Volumes = []corev1.Volume{{Name: "hidden-volume"}}
	})
	api.objects["/api/v1/pods"] = []any{pod}
	kinds := 11
	lines := events(t, openKube(t, writeConfig(t, "a="+api.URL), ""), "/api/watch?context=a", func(line string) bool {
		if strings.Contains(line, `"SYNCED"`) {
			kinds--
		}
		return kinds == 0
	})
	all := strings.Join(lines, "\n")
	if strings.Contains(strings.ToLower(all), "hidden") {
		t.Errorf("a secret is in the stream: %s", all)
	}
	for _, want := range []string{`{"kind":"pod","type":"SET","object":{"id":"shop/web-abc-1"`, `{"kind":"namespace","type":"SYNCED"}`, `{"kind":"node","type":"SYNCED"}`,
		`{"kind":"service","type":"SYNCED"}`, `{"kind":"ingress","type":"SYNCED"}`, `{"kind":"event","type":"SYNCED"}`, `{"kind":"pod","type":"SYNCED"}`,
		`{"kind":"workload","type":"SYNCED","source":"Deployment"}`, `{"kind":"workload","type":"SYNCED","source":"StatefulSet"}`,
		`{"kind":"workload","type":"SYNCED","source":"DaemonSet"}`, `{"kind":"workload","type":"SYNCED","source":"Job"}`, `{"kind":"workload","type":"SYNCED","source":"CronJob"}`} {
		if !strings.Contains(all, want) {
			t.Errorf("missing %s in\n%s", want, all)
		}
	}
	for _, r := range api.seen() {
		if r.method != "GET" {
			t.Errorf("sent %v", r)
		}
	}
}

func TestNamespaceFlagLimitsReading(t *testing.T) {
	api := newFakeAPI(t)
	k := openKube(t, writeConfig(t, "a="+api.URL), "shop")
	for path, want := range map[string]string{
		"/api/watch?context=a&ns=bank":                 `{"kind":"cluster","type":"ERROR","object":{"code":"outside","text":"Kubequarium was started for the namespace shop only"}}`,
		"/api/log?context=a&ns=bank&pod=p&container=*": `{"container":"","note":"Kubequarium was started for the namespace shop only","code":"outside"}`,
	} {
		if got := events(t, k, path, after(1))[0]; got != want {
			t.Errorf("%s: %s", path, got)
		}
	}
	if len(api.seen()) != 0 {
		t.Fatalf("the cluster got %v", api.seen())
	}
	events(t, k, "/api/watch?context=a", after(11))
	for _, r := range api.seen() {
		if !strings.HasPrefix(r.path, "/api/v1/namespaces/shop/") && !strings.HasPrefix(r.path, "/apis/apps/v1/namespaces/shop/") &&
			!strings.HasPrefix(r.path, "/apis/batch/v1/namespaces/shop/") && r.path != "/apis/networking.k8s.io/v1/namespaces/shop/ingresses" && r.path != "/api/v1/nodes" &&
			r.path != metricsAPI+"namespaces/shop/pods" && r.path != metricsAPI+"nodes" &&
			!(r.path == "/api/v1/namespaces" && strings.Contains(r.query, "metadata.name%3Dshop")) {
			t.Errorf("read outside of the namespace: %v", r)
		}
	}
}

func TestExplainError(t *testing.T) {
	inside := func(err error) error { return &url.Error{Op: "Get", URL: "https://hidden.example/api", Err: err} }
	pods := schema.GroupResource{Resource: "pods"}
	for _, c := range []struct {
		err  error
		code string
	}{
		{apierrors.NewUnauthorized("no"), "unauthorized"},
		{inside(errors.New("getting credentials: exec: executable x failed with exit code 1")), "unauthorized"},
		{inside(errors.New("No valid id-token, and cannot refresh without refresh-token")), "unauthorized"},
		{inside(errors.New("failed to refresh token: 400")), "unauthorized"},
		{apierrors.NewForbidden(pods, "", errors.New("no")), "forbidden"},
		{apierrors.NewInternalError(errors.New("etcd")), "unreachable"},
		{apierrors.NewServiceUnavailable("later"), "unreachable"},
		{inside(&net.OpError{Op: "dial", Err: errors.New("connection refused")}), "unreachable"},
		{inside(context.DeadlineExceeded), "unreachable"},
		{inside(io.EOF), "unreachable"},
		{errNoAnswer, "unreachable"},
		{apierrors.NewNotFound(pods, "x"), "other"},
		{inside(errors.New("x509: certificate signed by unknown authority")), "other"},
		{errors.New(`context "x" is not in the kubeconfig`), "other"},
	} {
		if got := explainError(c.err); got.Code != c.code || strings.Contains(got.Text, "hidden") {
			t.Errorf("%v: got %v, want %s", c.err, got, c.code)
		}
	}
}

func TestLoginProgramFails(t *testing.T) {
	file := filepath.Join(t.TempDir(), "config")
	os.WriteFile(file, fmt.Appendf(nil, `{"apiVersion":"v1","kind":"Config","clusters":[{"name":"c","cluster":{"server":%q}}],"contexts":[{"name":"a","context":{"cluster":"c","user":"u"}}],
		"users":[{"name":"u","user":{"exec":{"apiVersion":"client.authentication.k8s.io/v1","command":"false","interactiveMode":"Never"}}}]}`, "https://127.0.0.1:1"), 0o600)
	line := events(t, openKube(t, file, ""), "/api/watch?context=a", after(1))[0]
	if !strings.Contains(line, `"code":"unauthorized","text":"getting credentials:`) {
		t.Errorf("got %s", line)
	}
}

// client-go hides a lost connection behind an empty watch.
func TestLostConnectionIsAnError(t *testing.T) {
	api := newFakeAPI(t)
	api.answer = func(w http.ResponseWriter, r *http.Request) bool { panic(http.ErrAbortHandler) }
	line := events(t, openKube(t, writeConfig(t, "a="+api.URL), ""), "/api/watch?context=a", after(1))[0]
	if !strings.Contains(line, `"type":"ERROR","object":{"code":"unreachable"`) {
		t.Errorf("got %s", line)
	}
}

// client-go asks again and again, with a list and with a watch, and the two refusals have different texts.
func TestForbiddenIsToldOnce(t *testing.T) {
	t.Parallel()
	api := newFakeAPI(t)
	asked := make(chan bool, 100)
	api.answer = func(w http.ResponseWriter, r *http.Request) bool {
		if r.URL.Path != "/api/v1/nodes" {
			return false
		}
		sendStatus(w, 403, "Forbidden", "refused: "+r.URL.RawQuery)
		asked <- true
		return true
	}
	client, err := openKube(t, writeConfig(t, "a="+api.URL), "").client("a")
	if err != nil {
		t.Fatal(err)
	}
	ctx, stop := context.WithCancel(t.Context())
	var told atomic.Int32
	go func() {
		for range 4 {
			<-asked
		}
		stop()
	}()
	follow(ctx, "node", "", client.CoreV1().Nodes(), toNode, func(any) { told.Add(1) })
	if told.Load() != 1 {
		t.Errorf("told %d times", told.Load())
	}
}

func TestReadLinesSkipsWhatWasSent(t *testing.T) {
	body := "2026-01-01T00:00:01.1Z one\n2026-01-01T00:00:01.2Z two\n2026-01-01T00:00:01.3Z " + strings.Repeat("x", 3*maxLine) + "\n2026-01-01T00:00:01.4Z four\n2026-01-01T00:00:01.4Z \n"
	var got []string
	add := func(_ time.Time, s string) { got = append(got, s) }
	last := readLines(strings.NewReader(body), time.Time{}, add)
	if len(got) != 5 || got[0] != "one" || got[3] != "four" || got[4] != "" || len(got[2]) > maxLine {
		t.Fatalf("got %d lines", len(got))
	}
	got = nil
	readLines(strings.NewReader(body+"2026-01-01T00:00:02Z five\n"), last, add)
	if len(got) != 1 || got[0] != "five" {
		t.Errorf("after a restart: %v", got)
	}
}

func TestLog(t *testing.T) {
	stop := func(code int32) *corev1.ContainerStateTerminated {
		return &corev1.ContainerStateTerminated{ExitCode: code, FinishedAt: metav1.Date(2026, 1, 1, 0, 0, 2, 0, time.UTC)}
	}
	crashed := corev1.ContainerStatus{Name: "app", RestartCount: 3, LastTerminationState: corev1.ContainerState{Terminated: stop(3)},
		State: corev1.ContainerState{Waiting: &corev1.ContainerStateWaiting{Reason: "CrashLoopBackOff"}}}
	created := corev1.ContainerStatus{Name: "app", State: corev1.ContainerState{Waiting: &corev1.ContainerStateWaiting{Reason: "ContainerCreating"}}}
	for name, c := range map[string]struct {
		query, log string
		status     corev1.ContainerStatus
		refuse     int // the HTTP status of the log
		want       []string
	}{
		"crashed": {"container=app", "2026-01-01T00:00:01Z fatal\n2026-01-01T00:00:01.5Z \n", crashed, 0,
			[]string{`{"container":"app","time":"2026-01-01T00:00:01Z","line":"fatal"}`, `{"container":"app","time":"2026-01-01T00:00:01.5Z","line":""}`, `{"container":"app","end":{"exitCode":3}}`}},
		"previous": {"container=*&previous=1", "2026-01-01T00:00:01Z fatal\n", crashed, 0,
			[]string{`{"container":"app","time":"2026-01-01T00:00:01Z","line":"fatal"}`, `{"container":"app","end":{"exitCode":3}}`}},
		"not started":   {"container=app", "", created, 400, []string{`{"container":"app","note":"no log","code":"notstarted"}`}},
		"no node":       {"container=app", "", corev1.ContainerStatus{Name: "other"}, 0, []string{`{"container":"app","note":"the container has not started","code":"notstarted"}`}},
		"forbidden":     {"container=app", "", crashed, 403, []string{`{"container":"app","note":"no log","code":"forbidden"}`}},
		"no previous":   {"container=app&previous=1", "", created, 400, []string{`{"container":"app","note":"no log","code":"other"}`}},
		"no container":  {"container=nope", "", crashed, 0, []string{`{"container":"","note":"the pod has no container with this name","code":"gone"}`}},
		"pod not found": {"container=app&missing", "", crashed, 0, []string{`{"container":"","note":"not found","code":"gone"}`}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			api := newFakeAPI(t)
			api.answer = func(w http.ResponseWriter, r *http.Request) bool {
				switch {
				case strings.HasSuffix(r.URL.Path, "/log"):
					if c.refuse != 0 {
						sendStatus(w, c.refuse, map[int]string{400: "BadRequest", 403: "Forbidden"}[c.refuse], "no log")
						return true
					}
					if r.URL.Query().Has("previous") == r.URL.Query().Has("follow") {
						t.Errorf("query %s", r.URL.RawQuery)
					}
					io.WriteString(w, c.log)
				case strings.Contains(c.query, "missing"):
					sendStatus(w, 404, "NotFound", "not found")
				default:
					json.NewEncoder(w).Encode(testPod(func(p *corev1.Pod) {
						p.TypeMeta, _ = meta("Pod", "v1", "", "")
						p.Status.ContainerStatuses = []corev1.ContainerStatus{c.status}
					}))
				}
				return true
			}
			got := events(t, openKube(t, writeConfig(t, "a="+api.URL), ""), "/api/log?context=a&ns=shop&pod=web-abc-1&"+c.query, after(len(c.want)))
			if !slices.Equal(got, c.want) {
				t.Errorf("got  %s\nwant %s", got, c.want)
			}
		})
	}
}

// Every object of cluster.yaml is valid, and its reading role allows nothing that the program does not read.
func TestClusterFile(t *testing.T) {
	file, err := os.ReadFile("test/cluster.yaml")
	if err != nil {
		t.Fatal(err)
	}
	decoder := serializer.NewCodecFactory(scheme.Scheme, serializer.EnableStrict).UniversalDeserializer()
	count := map[string]int{}
	for i, text := range strings.Split(string(file), "\n---\n") {
		object, kind, err := decoder.Decode([]byte(text), nil, nil)
		if err != nil {
			t.Errorf("object %d: %v", i+1, err)
			continue
		}
		count[kind.Kind]++
		role, ok := object.(*rbacv1.ClusterRole)
		if !ok || role.Name != "kubequarium" {
			continue
		}
		for _, rule := range role.Rules {
			root := "/api/v1/"
			if rule.APIGroups[0] != "" {
				root = "/apis/" + rule.APIGroups[0] + "/v1/"
			}
			if rule.APIGroups[0] == "metrics.k8s.io" {
				root = metricsAPI
			}
			for _, resource := range rule.Resources {
				path := root + resource
				if resource == "pods/log" {
					path = root + "namespaces/shop/pods/web-1/log"
				}
				if resource == "replicasets" || resource == "controllerrevisions" {
					path = root + "namespaces/shop/" + resource // never in all namespaces
				}
				if !allowed.MatchString(path) {
					t.Errorf("the role allows %s, but the program does not use it", path)
				}
			}
			if slices.ContainsFunc(rule.Verbs, func(verb string) bool { return !slices.Contains([]string{"get", "list", "watch"}, verb) }) {
				t.Errorf("the reading role has %v", rule.Verbs)
			}
		}
	}
	for _, kind := range []string{"Service", "StatefulSet", "DaemonSet", "CronJob", "Pod", "Job", "Ingress", "ConfigMap", "PodDisruptionBudget"} {
		if count[kind] == 0 {
			t.Errorf("no %s", kind)
		}
	}
	if count["ClusterRole"] != 2 {
		t.Errorf("%d roles", count["ClusterRole"])
	}
}
