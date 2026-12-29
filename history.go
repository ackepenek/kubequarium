package main

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"net/url"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"time"

	appsv1 "k8s.io/api/apps/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/util/validation"
	"k8s.io/client-go/kubernetes"
)

const (
	maxRevisions   = 50
	historyTimeout = 13 * time.Second // as writeTimeout
	revisionKey    = "deployment.kubernetes.io/revision"
	causeKey       = "kubernetes.io/change-cause"
	restartKey     = "kubectl.kubernetes.io/restartedAt"
)

// object is raw JSON. A template never goes through the types of client-go: they would lose
// the fields of a newer Kubernetes, and a rollback would then remove them.
type object = map[string]any

// history answers GET /api/history.
func (k *kube) history(w http.ResponseWriter, r *http.Request) {
	history, err := k.readHistory(r)
	if err != nil {
		problem := explainWrite(err)
		sendJSON(w, problemStatus[problem.Code], problem)
		return
	}
	sendJSON(w, http.StatusOK, history)
}

func (k *kube) readHistory(r *http.Request) (*apiHistory, error) {
	invalid := func(message string) (*apiHistory, error) {
		return nil, &apiProblem{Code: "invalid", Message: message}
	}
	query, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil {
		return invalid("the address is not valid")
	}
	for _, name := range []string{"context", "kind", "ns", "name"} {
		if len(query[name]) != 1 || query[name][0] == "" {
			return invalid(name + " is needed, one time")
		}
	}
	if len(query) != 4 {
		return invalid("there is an unknown field in the address")
	}
	kind, ns, name := query.Get("kind"), query.Get("ns"), query.Get("name")
	if historyResource[kind] == "" {
		return invalid("this kind has no history")
	}
	if !validNames(ns, name) {
		return invalid("the namespace or the name is not valid")
	}
	if _, ok := k.scope(ns); !ok {
		return nil, &apiProblem{Code: "outside", Message: k.outsideText()}
	}
	client, err := k.client(query.Get("context"))
	if err != nil {
		return invalid(err.Error())
	}
	ctx, stop := context.WithTimeout(r.Context(), historyTimeout)
	defer stop()
	now, err := readWorkload(ctx, client, kind, ns, name)
	if err != nil {
		return nil, err
	}
	revisions, err := readRevisions(ctx, client, kind, ns, now)
	if err != nil {
		return nil, err
	}
	return toHistory(now, revisions), nil
}

func validNames(ns, name string) bool {
	return len(validation.IsDNS1123Label(ns)) == 0 && len(validation.IsDNS1123Subdomain(name)) == 0
}

// causeOf hides what "kubectl --record" wrote: a whole command, and it can have a password in it.
func causeOf(note string) string {
	if first, _, _ := strings.Cut(strings.TrimSpace(note), " "); strings.Contains(first, "kubectl") {
		return ""
	}
	return note
}

func toHistory(now *rawWorkload, revisions []rawRevision) *apiHistory {
	h := &apiHistory{UID: string(now.Metadata.UID), Generation: now.Metadata.Generation, Revisions: []apiRevision{}}
	if len(revisions) > maxRevisions {
		h.More, revisions = true, revisions[:maxRevisions]
	}
	found := false
	for i, r := range revisions {
		v := apiRevision{
			Revision: r.number, Name: r.meta.Name, Hash: r.hash, Created: moment(r.meta.CreationTimestamp), Cause: causeOf(r.meta.Annotations[causeKey]),
			Images: imagesOf(r.template), Changes: []apiChange{}, Undo: diffTemplates(now.Spec.Template, r.template),
		}
		if i+1 < len(revisions) {
			v.Changes = diffTemplates(revisions[i+1].template, r.template)
		}
		if len(v.Undo) == 0 && !found {
			v.Current, found = true, true
		}
		h.Revisions = append(h.Revisions, v)
	}
	return h
}

func imagesOf(template object) []string {
	images := []string{}
	spec, _ := template["spec"].(object)
	for _, field := range []string{"containers", "initContainers"} {
		list, _ := spec[field].([]any)
		for _, c := range list {
			if image := textOf(c, "image"); image != "" && !slices.Contains(images, image) {
				images = append(images, image)
			}
		}
	}
	return images
}

// ---- reading ----

var historyResource = map[string]string{"Deployment": "deployments", "StatefulSet": "statefulsets", "DaemonSet": "daemonsets"}

type rawWorkload struct {
	Metadata metav1.ObjectMeta
	Spec     struct {
		Paused   bool
		Selector *metav1.LabelSelector
		Template object
	}
}

type rawRevision struct {
	number   int64
	hash     string
	meta     metav1.ObjectMeta
	template object
}

func readWorkload(ctx context.Context, client kubernetes.Interface, kind, ns, name string) (*rawWorkload, error) {
	w := &rawWorkload{}
	if err := readRaw(ctx, client, fmt.Sprintf("/apis/apps/v1/namespaces/%s/%s/%s", ns, historyResource[kind], name), "", w); err != nil {
		return nil, err
	}
	cleanTemplate(kind, w.Spec.Template)
	return w, nil
}

// readRevisions gives the revisions that belong to this workload, the newest first.
func readRevisions(ctx context.Context, client kubernetes.Interface, kind, ns string, w *rawWorkload) ([]rawRevision, error) {
	// The selector only makes the answer smaller. The owner decides, because two workloads can have the same labels.
	selector, err := metav1.LabelSelectorAsSelector(w.Spec.Selector)
	if err != nil {
		return nil, err
	}
	resource := "controllerrevisions"
	if kind == "Deployment" {
		resource = "replicasets"
	}
	var list struct {
		Items []struct {
			Metadata metav1.ObjectMeta
			Revision int64
			Spec     struct{ Template object }
			Data     struct{ Spec struct{ Template object } }
		}
	}
	if err := readRaw(ctx, client, "/apis/apps/v1/namespaces/"+ns+"/"+resource, selector.String(), &list); err != nil {
		return nil, err
	}
	revisions := []rawRevision{}
	for _, item := range list.Items {
		if owner := metav1.GetControllerOfNoCopy(&item.Metadata); owner == nil || owner.UID == "" || owner.UID != w.Metadata.UID {
			continue
		}
		r := rawRevision{number: item.Revision, meta: item.Metadata, template: item.Data.Spec.Template}
		switch kind {
		case "Deployment":
			r.number, _ = strconv.ParseInt(item.Metadata.Annotations[revisionKey], 10, 64)
			r.hash, r.template = item.Metadata.Labels[appsv1.DefaultDeploymentUniqueLabelKey], item.Spec.Template
		case "StatefulSet":
			r.hash = item.Metadata.Name // its pods have the full name in the label
		case "DaemonSet":
			r.hash = item.Metadata.Labels[appsv1.ControllerRevisionHashLabelKey]
		}
		// Without a number or a template nobody can go back to it. A new ReplicaSet can be so for a moment.
		if r.number <= 0 || len(r.template) == 0 {
			continue
		}
		cleanTemplate(kind, r.template)
		revisions = append(revisions, r)
	}
	slices.SortStableFunc(revisions, func(a, b rawRevision) int { return cmp.Compare(b.number, a.number) })
	return revisions, nil
}

// cleanTemplate removes what Kubernetes adds to the template of a revision.
func cleanTemplate(kind string, template object) {
	delete(template, "$patch")
	if kind != "Deployment" {
		return
	}
	metadata, _ := template["metadata"].(object)
	labels, _ := metadata["labels"].(object)
	delete(labels, appsv1.DefaultDeploymentUniqueLabelKey)
}

func readRaw(ctx context.Context, client kubernetes.Interface, path, selector string, into any) error {
	request := client.AppsV1().RESTClient().Get().AbsPath(path).SetHeader("Accept", "application/json")
	if selector != "" {
		request.Param("labelSelector", selector)
	}
	result := request.Do(ctx)
	if err := result.Error(); err != nil { // Raw has no message of the cluster
		return err
	}
	answer, err := result.Raw()
	if err != nil {
		return err
	}
	decoder := json.NewDecoder(bytes.NewReader(answer))
	decoder.UseNumber() // a float would change a big number
	if decoder.Decode(into) != nil {
		return errors.New("the answer of the cluster is not readable") // the real error could show a value
	}
	return nil
}

// ---- differences ----

// differ collects changes. It writes names only, and values just for images and resources:
// everything else can hold a password.
type differ struct{ list []apiChange }

// compare gets two values that are not equal. A missing one is nil.
type compare = func(a, b any)

func diffTemplates(from, to object) []apiChange {
	d := &differ{list: []apiChange{}}
	d.fields("", prune(from), prune(to), map[string]compare{
		"metadata": func(a, b any) {
			d.fields("", a, b, map[string]compare{"labels": d.keys("label"), "annotations": d.keys("annotation")})
		},
		"spec": func(a, b any) {
			d.fields("", a, b, map[string]compare{
				"containers":     d.containers("containers"),
				"initContainers": d.containers("initContainers"),
				"volumes":        d.items("volume", "", "volumes", nameOf),
				"resources":      d.resources(""),
			})
		},
	})
	return d.list
}

// prune removes null and the empty objects that say the same as a missing one.
// Some versions of Kubernetes write them, others do not.
func prune(value any) any {
	switch v := value.(type) {
	case object:
		out := object{}
		for key, inner := range v {
			inner = prune(inner)
			fields, isObject := inner.(object)
			empty := isObject && len(fields) == 0 && slices.Contains([]string{"metadata", "labels", "annotations", "resources"}, key)
			if inner != nil && !empty {
				out[key] = inner
			}
		}
		return out
	case []any:
		out := make([]any, len(v))
		for i, inner := range v {
			out[i] = prune(inner)
		}
		return out
	}
	return value
}

func (d *differ) add(what, container, name string, a, b any) {
	op := "changed"
	if a == nil {
		op = "added"
	} else if b == nil {
		op = "removed"
	}
	d.list = append(d.list, apiChange{What: what, Op: op, Container: container, Name: name})
}

// addValues is only for images and resources.
func (d *differ) addValues(what, container, name string, a, b any) {
	d.add(what, container, name, a, b)
	last := &d.list[len(d.list)-1]
	if a != nil {
		last.From = fmt.Sprint(a)
	}
	if b != nil {
		last.To = fmt.Sprint(b)
	}
}

// each calls changed for every key with two different values, in the order of the alphabet.
func each(a, b any, changed func(key string, from, to any)) {
	from, _ := a.(object)
	to, _ := b.(object)
	all := object{}
	maps.Copy(all, from)
	maps.Copy(all, to)
	for _, key := range slices.Sorted(maps.Keys(all)) {
		if !reflect.DeepEqual(from[key], to[key]) {
			changed(key, from[key], to[key])
		}
	}
}

// fields compares two objects. What known does not explain becomes "other", so nothing is hidden.
func (d *differ) fields(container string, a, b any, known map[string]compare) {
	each(a, b, func(key string, from, to any) {
		before := len(d.list)
		if explain := known[key]; explain != nil {
			explain(from, to)
		}
		if len(d.list) == before {
			d.add("other", container, key, from, to)
		}
	})
}

func (d *differ) keys(what string) compare {
	return func(a, b any) {
		each(a, b, func(key string, from, to any) {
			if what == "annotation" && key == restartKey {
				d.add("restart", "", "", from, to)
			} else {
				d.add(what, "", key, from, to)
			}
		})
	}
}

// whole is for a field where the page does not say more than that it is different.
func (d *differ) whole(what, container, name string) compare {
	return func(a, b any) { d.add(what, container, name, a, b) }
}

// items compares lists by the names of their items.
func (d *differ) items(what, container, field string, name func(any) string) compare {
	return func(a, b any) {
		d.match(container, field, a, b, name, func(name string, from, to any) { d.add(what, container, name, from, to) })
	}
}

// match calls changed for each name whose items are different.
func (d *differ) match(container, field string, a, b any, name func(any) string, changed func(name string, from, to any)) {
	from, fromNames := group(a, name)
	to, toNames := group(b, name)
	for _, n := range fromNames {
		if !reflect.DeepEqual(from[n], to[n]) {
			changed(n, single(from[n]), single(to[n]))
		}
	}
	for _, n := range toNames {
		if from[n] == nil {
			changed(n, nil, single(to[n]))
		}
	}
	// The order can matter: a variable can use only the ones before it.
	fromNames = slices.DeleteFunc(fromNames, func(n string) bool { return to[n] == nil })
	toNames = slices.DeleteFunc(toNames, func(n string) bool { return from[n] == nil })
	if !slices.Equal(fromNames, toNames) {
		d.add("other", container, "order of "+field, a, b)
	}
}

// group also gives the names in their order. A name can be there more than once, for example a volume with two paths.
func group(list any, name func(any) string) (map[string][]any, []string) {
	items, names := map[string][]any{}, []string{}
	all, _ := list.([]any)
	for _, item := range all {
		n := name(item)
		if items[n] == nil {
			names = append(names, n)
		}
		items[n] = append(items[n], item)
	}
	return items, names
}

// single is nil for no item, the item if it is alone, and else the list.
func single(items []any) any {
	switch len(items) {
	case 0:
		return nil
	case 1:
		return items[0]
	}
	return items
}

func (d *differ) containers(field string) compare {
	return func(a, b any) {
		d.match("", field, a, b, nameOf, func(name string, from, to any) {
			if from == nil || to == nil {
				d.add("container", name, "", from, to)
				return
			}
			d.container(name, from, to)
		})
	}
}

func (d *differ) container(name string, a, b any) {
	d.fields(name, a, b, map[string]compare{
		"image":          func(from, to any) { d.addValues("image", name, "", from, to) },
		"env":            d.items("env", name, "env", nameOf),
		"envFrom":        d.items("env", name, "envFrom", sourceOf),
		"command":        d.whole("command", name, ""),
		"args":           d.whole("args", name, ""),
		"resources":      d.resources(name),
		"ports":          d.items("ports", name, "ports", portOf),
		"livenessProbe":  d.whole("probe", name, "liveness"),
		"readinessProbe": d.whole("probe", name, "readiness"),
		"startupProbe":   d.whole("probe", name, "startup"),
		"volumeMounts":   d.items("volume", name, "volumeMounts", nameOf),
		"volumeDevices":  d.items("volume", name, "volumeDevices", nameOf),
	})
}

func (d *differ) resources(container string) compare {
	part := func(word string) compare {
		return func(a, b any) {
			each(a, b, func(key string, from, to any) { d.addValues("resources", container, key+" "+word, from, to) })
		}
	}
	return func(a, b any) {
		d.fields(container, a, b, map[string]compare{"limits": part("limit"), "requests": part("request")})
	}
}

func textOf(item any, key string) string {
	fields, _ := item.(object)
	text, _ := fields[key].(string)
	return text
}

func nameOf(item any) string { return textOf(item, "name") }

// sourceOf is the name of the ConfigMap or Secret, never its content.
func sourceOf(item any) string {
	fields, _ := item.(object)
	return cmp.Or(nameOf(fields["configMapRef"]), nameOf(fields["secretRef"]))
}

func portOf(item any) string {
	fields, _ := item.(object)
	number, _ := fields["containerPort"].(json.Number)
	return cmp.Or(nameOf(item), number.String())
}
