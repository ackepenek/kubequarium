package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"mime"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync/atomic"
	"time"

	policyv1 "k8s.io/api/policy/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/types"
	"k8s.io/client-go/kubernetes"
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
	"budget": 429,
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
	if !k.hasKey(r) {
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
	if a.Kind == "Node" && k.namespace != "" { // a node belongs to all namespaces
		return nil, &apiProblem{Code: "outside", Message: k.outsideText()}
	}

	// It goes on when the tab is closed: a half sent change has an unknown result.
	ctx, stop := context.WithTimeout(context.WithoutCancel(r.Context()), writeTimeout)
	defer stop()
	var generation *int64
	switch a.Verb {
	case "rollback":
		generation, err = k.rollback(ctx, name, server, a, c)
	case "cordon", "uncordon":
		generation, err = k.cordon(ctx, name, server, a, c)
	default:
		generation, err = k.send(ctx, name, server, c)
	}
	if err != nil {
		problem := explainWrite(err)
		log.Printf("change in %q: %s: %s: %q", name, c.title, problem.Code, problem.Message)
		return nil, problem
	}
	log.Printf("change in %q: %s: ok", name, c.title)
	return generation, nil
}

// change is one request to Kubernetes. Only newChange makes it, and rollback adds the body of its own verb.
// Nothing of the body comes from the browser except the checked number of replicas, the uid and the generation.
type change struct {
	title, method, path, contentType string
	body                             []byte
}

// needUID are the verbs for exactly the object that the user saw. A rollback has its own check.
var needUID = []string{"delete", "evict", "cordon", "uncordon"}

func newChange(a apiAction, now time.Time) (*change, error) {
	if !validPlace(a.Kind, a.NS, a.Name) {
		return nil, errors.New("the namespace or the name is not valid")
	}
	if a.Verb == "rollback" {
		if a.Revision <= 0 || a.Generation <= 0 || a.UID == "" || a.Replicas != nil {
			return nil, errors.New("a rollback needs revision, uid and generation, and nothing else")
		}
	} else if a.Revision != 0 || a.Generation != 0 {
		return nil, errors.New("revision and generation belong to rollback")
	} else if (a.Replicas != nil) != (a.Verb == "scale") || (a.UID != "") != slices.Contains(needUID, a.Verb) {
		return nil, errors.New("replicas belongs to scale, and uid to delete, evict, cordon and uncordon, and they are needed there")
	}
	resource := map[string]string{
		"scale Deployment": "deployments", "scale StatefulSet": "statefulsets",
		"restart Deployment": "deployments", "restart StatefulSet": "statefulsets", "restart DaemonSet": "daemonsets",
		"rollback Deployment": "deployments", "rollback StatefulSet": "statefulsets", "rollback DaemonSet": "daemonsets",
		"pause Deployment": "deployments", "resume Deployment": "deployments",
		"delete Pod": "pods", "evict Pod": "pods",
		"cordon Node": "nodes", "uncordon Node": "nodes",
	}[a.Verb+" "+a.Kind]
	if resource == "" {
		return nil, errors.New("this action does not exist for this kind")
	}

	c := &change{title: fmt.Sprintf("%s %s %s/%s", a.Verb, a.Kind, a.NS, a.Name), method: http.MethodPatch}
	c.path = fmt.Sprintf("/apis/apps/v1/namespaces/%s/%s/%s", a.NS, resource, a.Name)
	var body any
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
	case "pause", "resume":
		c.contentType = string(types.MergePatchType)
		body = object{"spec": object{"paused": a.Verb == "pause"}}
	case "rollback":
		c.title += fmt.Sprintf(" to revision %d", a.Revision)
		c.contentType = string(types.JSONPatchType)
		return c, nil // the body needs the cluster, see rollback
	case "delete":
		c.method, c.contentType = http.MethodDelete, "application/json"
		c.path = fmt.Sprintf("/api/v1/namespaces/%s/pods/%s", a.NS, a.Name)
		// With the uid, a new pod with the same name is safe.
		body = object{"apiVersion": "v1", "kind": "DeleteOptions", "preconditions": object{"uid": a.UID}}
	case "evict":
		// The cluster checks the disruption budgets. When it says no, nothing else is tried.
		c.method, c.contentType = http.MethodPost, "application/json"
		c.path = fmt.Sprintf("/api/v1/namespaces/%s/pods/%s/eviction", a.NS, a.Name)
		body = object{"apiVersion": "policy/v1", "kind": "Eviction", "metadata": object{"namespace": a.NS, "name": a.Name},
			"deleteOptions": object{"preconditions": object{"uid": a.UID}}}
	case "cordon", "uncordon":
		c.title = fmt.Sprintf("%s Node %s", a.Verb, a.Name)
		c.contentType = string(types.JSONPatchType)
		c.path = "/api/v1/nodes/" + a.Name
		body = []object{
			{"op": "test", "path": "/metadata/uid", "value": a.UID},
			{"op": "add", "path": "/spec/unschedulable", "value": a.Verb == "cordon"}, // "add" also replaces
		}
	}
	var err error
	c.body, err = json.Marshal(body)
	return c, err
}

// reader reads from the server that gets the change, also when the kubeconfig is different now.
func (k *kube) reader(name string, server *url.URL) (kubernetes.Interface, error) {
	return k.open(name, func(next http.RoundTripper, _ *url.URL) http.RoundTripper { return readOnly{next, server} })
}

func isUnprocessable(err error) bool {
	var status apierrors.APIStatus
	return errors.As(err, &status) && status.Status().Code == http.StatusUnprocessableEntity
}

// cordon closes or opens a node, if it is still the one that the user saw.
func (k *kube) cordon(ctx context.Context, name string, server *url.URL, a apiAction, c *change) (*int64, error) {
	generation, err := k.send(ctx, name, server, c)
	if !isUnprocessable(err) {
		return generation, err
	}
	// As in rollback: only the node can tell if it was the test of the uid that failed.
	client, openErr := k.reader(name, server)
	if openErr != nil {
		return nil, err
	}
	var now struct{ Metadata metav1.ObjectMeta }
	readErr := readRaw(ctx, client, c.path, nil, &now)
	if apierrors.IsNotFound(readErr) {
		return nil, readErr
	}
	if readErr == nil && string(now.Metadata.UID) != a.UID {
		return nil, &apiProblem{Code: "conflict", Message: "this is a new node with the same name"}
	}
	return nil, err
}

// rollback puts the template of an old revision back, if the workload is still what the user saw.
func (k *kube) rollback(ctx context.Context, name string, server *url.URL, a apiAction, c *change) (*int64, error) {
	conflict := &apiProblem{Code: "conflict", Message: "the workload has changed since you opened it"}
	invalid := func(message string) (*int64, error) { return nil, &apiProblem{Code: "invalid", Message: message} }
	client, err := k.reader(name, server)
	if err != nil {
		return nil, err
	}
	now, err := readWorkload(ctx, client, a.Kind, a.NS, a.Name)
	if err != nil {
		return nil, err
	}
	if string(now.Metadata.UID) != a.UID || now.Metadata.Generation != a.Generation {
		return nil, conflict
	}
	if now.Spec.Paused {
		return invalid("the rollout is paused, resume it first")
	}
	revisions, err := readRevisions(ctx, client, a.Kind, a.NS, now)
	if err != nil {
		return nil, err
	}
	i := slices.IndexFunc(revisions, func(r rawRevision) bool { return r.number == a.Revision })
	if i < 0 {
		return nil, &apiProblem{Code: "gone", Message: fmt.Sprintf("revision %d is not there any more", a.Revision)}
	}
	if len(diffTemplates(now.Spec.Template, revisions[i].template)) == 0 {
		return invalid(fmt.Sprintf("the workload is already equal to revision %d", a.Revision))
	}
	if c.body, err = json.Marshal(rollbackPatch(a, now, revisions[i])); err != nil {
		return nil, err
	}

	generation, err := k.send(ctx, name, server, c)
	var status apierrors.APIStatus
	if !errors.As(err, &status) || !isUnprocessable(err) {
		return generation, err
	}
	// Kubernetes answers 422 for a failed test and also for a bad template. Only the workload can tell which one it was.
	after, readErr := readWorkload(ctx, client, a.Kind, a.NS, a.Name)
	if apierrors.IsNotFound(readErr) {
		return nil, readErr
	}
	if readErr == nil && (after.Metadata.UID != now.Metadata.UID || after.Metadata.Generation != now.Metadata.Generation ||
		after.Metadata.Annotations[causeKey] != now.Metadata.Annotations[causeKey] ||
		(after.Metadata.Annotations == nil) != (now.Metadata.Annotations == nil)) {
		return nil, conflict
	}
	return nil, withoutValues(status.Status())
}

// withoutValues keeps where the problem is. The message of Kubernetes can quote the template, with its environment values.
func withoutValues(status metav1.Status) error {
	text := "Kubernetes does not accept this revision"
	if status.Details != nil {
		for i, cause := range status.Details.Causes {
			text += map[bool]string{true: ": ", false: ", "}[i == 0] + fmt.Sprintf("%s (%s)", cause.Field, cause.Type)
		}
	}
	return errors.New(text)
}

func rollbackPatch(a apiAction, now *rawWorkload, to rawRevision) []object {
	patch := []object{
		{"op": "test", "path": "/metadata/uid", "value": a.UID},
		{"op": "test", "path": "/metadata/generation", "value": a.Generation},
		{"op": "replace", "path": "/spec/template", "value": to.template},
	}
	if a.Kind != "Deployment" {
		return patch
	}
	const path = "/metadata/annotations/kubernetes.io~1change-cause" // "~1" is a "/" in a JSON pointer
	cause, has := to.meta.Annotations[causeKey]
	_, had := now.Metadata.Annotations[causeKey]
	switch {
	case has && now.Metadata.Annotations == nil:
		// A new annotation does not change the generation, so without this test "add" could remove one.
		patch = append(patch, object{"op": "test", "path": "/metadata/annotations", "value": nil},
			object{"op": "add", "path": "/metadata/annotations", "value": object{causeKey: cause}})
	case has:
		patch = append(patch, object{"op": "add", "path": path, "value": cause})
	case had:
		patch = append(patch, object{"op": "remove", "path": path})
	}
	return patch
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

// Error makes a problem an error, for the checks that find one before the cluster does.
func (p *apiProblem) Error() string { return p.Message }

func explainWrite(err error) *apiProblem {
	var problem *apiProblem
	if errors.As(err, &problem) {
		return problem
	}
	e := explainError(err)
	switch {
	case apierrors.HasStatusCause(err, policyv1.DisruptionBudgetCause):
		return &apiProblem{Code: "budget", Message: budgetText(err)}
	case apierrors.IsInternalError(err) && strings.Contains(e.Text, "PodDisruptionBudget"):
		e.Code = "rejected" // two budgets for one pod: the cluster did answer, and waiting does not help
	case apierrors.IsNotFound(err):
		e.Code = "gone"
	case apierrors.IsConflict(err):
		e.Code = "conflict"
	case e.Code == "other":
		e.Code = "rejected"
	}
	return &apiProblem{Code: e.Code, Message: e.Text}
}

// budgetText also has the causes, because only they name the budget.
func budgetText(err error) string {
	text := err.Error()
	var status apierrors.APIStatus
	if errors.As(err, &status) && status.Status().Details != nil {
		for _, cause := range status.Status().Details.Causes {
			if cause.Type == policyv1.DisruptionBudgetCause && cause.Message != "" {
				text += " " + cause.Message
			}
		}
	}
	return text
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
