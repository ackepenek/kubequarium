package main

import (
	"bytes"
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"mime"
	"net/http"
	"net/url"
	"strings"
	"sync/atomic"
	"time"

	apierrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/types"
	"k8s.io/apimachinery/pkg/util/validation"
)

const (
	keyHeader   = "X-Kubequarium-Key"
	maxReplicas = 500
	maxBody     = 4096
	// Shorter than the 15 s that the page waits, so the page gets a real answer.
	writeTimeout = 13 * time.Second
)

var problemStatus = map[string]int{
	"readonly": 403, "outside": 403, "badkey": 401, "invalid": 400, "unauthorized": 401, "forbidden": 403,
	"gone": 404, "conflict": 409, "rejected": 422, "unreachable": 502,
}

// action answers POST /api/action.
func (k *kube) action(w http.ResponseWriter, r *http.Request) {
	generation, problem := k.act(w, r)
	if problem != nil {
		sendJSON(w, problemStatus[problem.Code], problem)
		return
	}
	sendJSON(w, http.StatusOK, apiResult{OK: true, Generation: generation})
}

// act makes all checks, and only then sends the change.
func (k *kube) act(w http.ResponseWriter, r *http.Request) (*int64, *apiProblem) {
	invalid := func(message string) (*int64, *apiProblem) { return nil, &apiProblem{Code: "invalid", Message: message} }
	if r.Header.Get("Origin") != "http://"+r.Host { // localOnly has checked the host
		return invalid("the request does not come from this page")
	}
	if kind, _, err := mime.ParseMediaType(r.Header.Get("Content-Type")); err != nil || kind != "application/json" {
		return invalid("the content type must be application/json")
	}
	name := r.URL.Query().Get("context")
	server, ok := k.writable[name]
	if !ok {
		return nil, &apiProblem{Code: "readonly", Message: "Kubequarium was started without -allow-write for this context"}
	}
	if k.key == "" || subtle.ConstantTimeCompare([]byte(r.Header.Get(keyHeader)), []byte(k.key)) != 1 {
		return nil, &apiProblem{Code: "badkey", Message: "the key is missing or wrong"}
	}

	var a apiAction
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBody))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&a); err != nil {
		return invalid(err.Error())
	}
	if _, err := decoder.Token(); err != io.EOF {
		return invalid("there is something after the action")
	}
	c, err := newChange(a, time.Now())
	if err != nil {
		return invalid(err.Error())
	}
	if _, ok := k.scope(a.NS); !ok {
		return nil, &apiProblem{Code: "outside", Message: k.outsideText()}
	}

	// It goes on when the tab is closed: a half sent change has an unknown result.
	ctx, stop := context.WithTimeout(context.WithoutCancel(r.Context()), writeTimeout)
	defer stop()
	generation, err := k.send(ctx, name, server, c)
	if err != nil {
		problem := explainWrite(err)
		log.Printf("change in %q: %s: %s: %q", name, c.title, problem.Code, problem.Message)
		return nil, problem
	}
	log.Printf("change in %q: %s: ok", name, c.title)
	return generation, nil
}

// change is one request to Kubernetes. Only newChange makes it, and nothing of its body comes from the
// browser except the checked number of replicas and the uid.
type change struct {
	title, method, path, contentType string
	body                             []byte
}

func newChange(a apiAction, now time.Time) (*change, error) {
	if len(validation.IsDNS1123Label(a.NS)) > 0 || len(validation.IsDNS1123Subdomain(a.Name)) > 0 {
		return nil, errors.New("the namespace or the name is not valid")
	}
	if (a.Replicas != nil) != (a.Verb == "scale") || (a.UID != "") != (a.Verb == "delete") {
		return nil, errors.New("replicas belongs to scale and uid to delete, and both are needed there")
	}
	resource := map[string]string{
		"scale Deployment": "deployments", "scale StatefulSet": "statefulsets",
		"restart Deployment": "deployments", "restart StatefulSet": "statefulsets", "restart DaemonSet": "daemonsets",
		"delete Pod": "pods",
	}[a.Verb+" "+a.Kind]
	if resource == "" {
		return nil, errors.New("this action does not exist for this kind")
	}

	c := &change{title: fmt.Sprintf("%s %s %s/%s", a.Verb, a.Kind, a.NS, a.Name), method: http.MethodPatch}
	c.path = fmt.Sprintf("/apis/apps/v1/namespaces/%s/%s/%s", a.NS, resource, a.Name)
	type object = map[string]any
	var body object
	switch a.Verb {
	case "scale":
		if *a.Replicas < 0 || *a.Replicas > maxReplicas {
			return nil, fmt.Errorf("replicas must be from 0 to %d", maxReplicas)
		}
		c.title += fmt.Sprintf(" to %d", *a.Replicas)
		c.path += "/scale"
		c.contentType = string(types.MergePatchType)
		body = object{"spec": object{"replicas": *a.Replicas}}
	case "restart":
		c.contentType = string(types.StrategicMergePatchType)
		annotations := object{"kubectl.kubernetes.io/restartedAt": now.Format(time.RFC3339)}
		body = object{"spec": object{"template": object{"metadata": object{"annotations": annotations}}}}
	case "delete":
		c.method, c.contentType = http.MethodDelete, "application/json"
		c.path = fmt.Sprintf("/api/v1/namespaces/%s/pods/%s", a.NS, a.Name)
		// With the uid, a new pod with the same name is safe.
		body = object{"apiVersion": "v1", "kind": "DeleteOptions", "preconditions": object{"uid": a.UID}}
	}
	var err error
	c.body, err = json.Marshal(body)
	return c, err
}

// send returns the generation of the workload, or nil if there is none or it is not known.
func (k *kube) send(ctx context.Context, name string, server *url.URL, c *change) (*int64, error) {
	client, err := k.open(name, func(next http.RoundTripper, _ *url.URL) http.RoundTripper {
		// The server of the start: the kubeconfig can give the same name to another cluster now.
		return &writeOnly{next: next, base: server, change: c}
	})
	if err != nil {
		return nil, err
	}
	// MaxRetries: client-go would repeat a change when the server asks it to come back later.
	result := client.CoreV1().RESTClient().Verb(c.method).AbsPath(c.path).
		SetHeader("Content-Type", c.contentType).Body(c.body).MaxRetries(0).Do(ctx)
	if err := result.Error(); err != nil || c.method == http.MethodDelete { // Raw has no message of the cluster
		return nil, err
	}
	answer, err := result.Raw()
	if err != nil {
		return nil, nil
	}
	if workload, isScale := strings.CutSuffix(c.path, "/scale"); isScale {
		// The answer to a scale has no generation. If this fails, the change is still accepted.
		reader, err := k.client(name)
		if err != nil {
			return nil, nil
		}
		if answer, err = reader.CoreV1().RESTClient().Get().AbsPath(workload).Do(ctx).Raw(); err != nil {
			return nil, nil
		}
	}
	var object struct {
		Metadata struct{ Generation *int64 }
	}
	if json.Unmarshal(answer, &object) != nil {
		return nil, nil
	}
	return object.Metadata.Generation, nil
}

func explainWrite(err error) *apiProblem {
	e := explainError(err)
	switch {
	case apierrors.IsNotFound(err):
		e.Code = "gone"
	case apierrors.IsConflict(err):
		e.Code = "conflict"
	case e.Code == "other":
		e.Code = "rejected"
	}
	return &apiProblem{Code: e.Code, Message: e.Text}
}

// writeOnly lets exactly this one change through, one time, and nothing else.
type writeOnly struct {
	next   http.RoundTripper
	base   *url.URL
	change *change
	used   atomic.Bool
}

func (t *writeOnly) RoundTrip(r *http.Request) (*http.Response, error) {
	c := t.change
	if r.Method != c.method || pathBelow(t.base, r) != c.path || r.URL.RawQuery != "" || r.Header.Get("Content-Type") != c.contentType || r.Body == nil {
		return nil, blocked(r)
	}
	body, err := io.ReadAll(r.Body)
	r.Body.Close()
	if err != nil {
		return nil, err
	}
	if !bytes.Equal(body, c.body) || t.used.Swap(true) {
		return nil, blocked(r)
	}
	r = r.Clone(r.Context())
	r.Body = io.NopCloser(bytes.NewReader(body))
	r.GetBody = nil // so that no transport below can send it again
	return t.next.RoundTrip(r)
}
