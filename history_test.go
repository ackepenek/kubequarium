package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
)

func parse(t *testing.T, text string) object {
	t.Helper()
	decoder := json.NewDecoder(strings.NewReader(text))
	decoder.UseNumber()
	var o object
	if err := decoder.Decode(&o); err != nil {
		t.Fatalf("%v in %s", err, text)
	}
	return o
}

func getHistory(t *testing.T, k *kube, query string) (int, string) {
	t.Helper()
	r := httptest.NewRequest("GET", "/api/history?"+query, nil)
	r.Host = "127.0.0.1:7878"
	w := httptest.NewRecorder()
	testHandler(t, k).ServeHTTP(w, r)
	return w.Code, strings.TrimSpace(w.Body.String())
}

const webHistory = "context=a&kind=Deployment&ns=shop&name=web"

// rollout is a workload and its revisions as raw JSON.
type rollout struct{ workload, revisions string }

func (o rollout) answer(w http.ResponseWriter, r *http.Request) bool {
	switch last := r.URL.Path[strings.LastIndex(r.URL.Path, "/")+1:]; {
	case r.Method == "PATCH":
		io.WriteString(w, `{"metadata":{"generation":8}}`)
	case last == "replicasets" || last == "controllerrevisions":
		io.WriteString(w, `{"items":[`+o.revisions+`]}`)
	default:
		io.WriteString(w, o.workload)
	}
	return true
}

func webWorkload(annotations, spec, template string) string {
	return `{"metadata":{"name":"web","namespace":"shop","uid":"u1","generation":7` + annotations + `},"spec":{` + spec + `"selector":{"matchLabels":{"app":"web"}},"template":` + template + `}}`
}

func replicaSet(owner, revision, hash, more, template string) string {
	return fmt.Sprintf(`{"metadata":{"name":"web-%s","creationTimestamp":"2026-01-02T03:04:05Z","labels":{"app":"web","pod-template-hash":%q},
		"annotations":{"deployment.kubernetes.io/revision":%q%s},"ownerReferences":[{"kind":"Deployment","name":"web","uid":%q,"controller":true}]},"spec":{"template":%s}}`,
		hash, hash, revision, more, owner, template)
}

func controllerRevision(name string, revision int, template string) string {
	return fmt.Sprintf(`{"metadata":{"name":%q,"labels":{"controller-revision-hash":"h%d"},"ownerReferences":[{"uid":"u1","controller":true}]},
		"revision":%d,"data":{"spec":{"template":%s}}}`, name, revision, revision, template)
}

func podTemplate(hash, image string) string {
	label := ""
	if hash != "" {
		label = `,"pod-template-hash":"` + hash + `"`
	}
	return `{"metadata":{"labels":{"app":"web"` + label + `}},"spec":{"containers":[{"name":"app","image":"` + image + `","resources":{}}],"newField":{"big":12345678901234567890}}}`
}

func TestHistoryOfADeployment(t *testing.T) {
	api := newFakeAPI(t)
	api.answer = rollout{webWorkload("", "", podTemplate("", "web:3")), strings.Join([]string{
		replicaSet("u1", "2", "b", `,"kubernetes.io/change-cause":"new image"`, podTemplate("b", "web:2")),
		replicaSet("u1", "10", "c", "", podTemplate("c", "web:3")),
		replicaSet("u1", "1", "a", "", podTemplate("a", "web:1")),
		replicaSet("other", "11", "x", "", podTemplate("x", "web:9")),
		replicaSet("u1", "", "new", "", podTemplate("new", "web:9")),
		strings.Replace(replicaSet("u1", "12", "y", "", podTemplate("y", "web:9")), `"controller":true`, `"controller":false`, 1),
	}, ",")}.answer
	status, answer := getHistory(t, openKube(t, writeConfig(t, "a="+api.URL), "shop"), webHistory)
	image := func(from, to string) string {
		return `[{"what":"image","op":"changed","container":"app","name":"","from":"web:` + from + `","to":"web:` + to + `"}]`
	}
	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC).Local().Format(time.RFC3339)
	revision := func(number, hash, current, cause, image, changes, undo string) string {
		return `{"revision":` + number + `,"name":"web-` + hash + `","hash":"` + hash + `","created":"` + created + `","current":` + current +
			`,"cause":"` + cause + `","images":["web:` + image + `"],"changes":` + changes + `,"undo":` + undo + `}`
	}
	want := `{"uid":"u1","generation":7,"more":false,"revisions":[` + strings.Join([]string{
		revision("10", "c", "true", "", "3", image("2", "3"), "[]"),
		revision("2", "b", "false", "new image", "2", image("1", "2"), image("3", "2")),
		revision("1", "a", "false", "", "1", "[]", image("3", "1")),
	}, ",") + `]}`
	if status != 200 || answer != want {
		t.Errorf("%d\n got %s\nwant %s", status, answer, want)
	}
	if got := api.seen(); len(got) != 2 || got[0].path != "/apis/apps/v1/namespaces/shop/deployments/web" ||
		got[1].path != "/apis/apps/v1/namespaces/shop/replicasets" || got[1].query != "labelSelector=app%3Dweb" {
		t.Errorf("sent %v", got)
	}
}

func TestHistoryOfControllerRevisions(t *testing.T) {
	for kind, hashes := range map[string][]string{"StatefulSet": {"web-two", "web-one"}, "DaemonSet": {"h2", "h1"}} {
		api := newFakeAPI(t)
		patch := strings.Replace(podTemplate("", "web:2"), "{", `{"$patch":"replace",`, 1)
		patch = strings.Replace(patch, `"labels"`, `"creationTimestamp":null,"labels"`, 1)
		api.answer = rollout{webWorkload("", "", podTemplate("", "web:2")),
			controllerRevision("web-one", 1, podTemplate("", "web:1")) + "," + controllerRevision("web-two", 2, patch)}.answer
		status, answer := getHistory(t, openKube(t, writeConfig(t, "a="+api.URL), ""), strings.Replace(webHistory, "Deployment", kind, 1))
		var h apiHistory
		if err := json.Unmarshal([]byte(answer), &h); err != nil || status != 200 || len(h.Revisions) != 2 {
			t.Errorf("%s: %d %s", kind, status, answer)
			continue
		}
		if got := []string{h.Revisions[0].Hash, h.Revisions[1].Hash}; !slices.Equal(got, hashes) || !h.Revisions[0].Current || h.Revisions[1].Current {
			t.Errorf("%s: %s", kind, answer)
		}
		if got := api.seen()[1].path; got != "/apis/apps/v1/namespaces/shop/controllerrevisions" {
			t.Errorf("%s: list of %s", kind, got)
		}
	}
}

func TestHistoryIsCut(t *testing.T) {
	for n, more := range map[int]bool{0: false, maxRevisions: false, maxRevisions + 1: true} {
		var list []string
		for i := range n {
			list = append(list, controllerRevision(fmt.Sprint("web-", i), i+1, podTemplate("", fmt.Sprint("web:", i))))
		}
		api := newFakeAPI(t)
		api.answer = rollout{webWorkload("", "", podTemplate("", "web:none")), strings.Join(list, ",")}.answer
		_, answer := getHistory(t, openKube(t, writeConfig(t, "a="+api.URL), ""), strings.Replace(webHistory, "Deployment", "DaemonSet", 1))
		var h apiHistory
		if err := json.Unmarshal([]byte(answer), &h); err != nil || h.Revisions == nil {
			t.Fatalf("%v in %s", err, answer)
		}
		if h.More != more || len(h.Revisions) != min(n, maxRevisions) {
			t.Errorf("%d: more %v, %d in the list", n, h.More, len(h.Revisions))
		}
		for i, r := range h.Revisions {
			if r.Current || r.Revision != int64(n-i) || (len(r.Changes) == 0) != (i == len(h.Revisions)-1) {
				t.Errorf("%d: place %d has %+v", n, i, r)
			}
		}
	}
}

func TestRefusedHistory(t *testing.T) {
	api := newFakeAPI(t)
	k := openKube(t, writeConfig(t, "a="+api.URL), "shop")
	for query, want := range map[string]string{
		"":                                 "invalid",
		"kind=Deployment&ns=shop&name=web": "invalid",
		"context=nope&kind=Deployment&ns=shop&name=web":     "invalid",
		"context=a&kind=Deployment&name=web":                "invalid",
		"context=a&kind=Deployment&ns=shop":                 "invalid",
		"context=a&kind=Job&ns=shop&name=web":               "invalid",
		"context=a&kind=deployment&ns=shop&name=web":        "invalid",
		"context=a&kind=Deployment&ns=shop&name=web%2Fx":    "invalid",
		"context=a&kind=Deployment&ns=shop&name=..":         "invalid",
		"context=a&kind=Deployment&ns=shop%2Fpods&name=web": "invalid",
		webHistory + "&name=db":                             "invalid",
		webHistory + "&limit=5":                             "invalid",
		webHistory + "&%zz":                                 "invalid",
		"context=a&kind=Deployment&ns=bank&name=web":        "outside",
	} {
		if status, answer := getHistory(t, k, query); status != problemStatus[want] || code(t, answer) != want {
			t.Errorf("%s: %d %s", query, status, answer)
		}
	}
	if len(api.seen()) != 0 {
		t.Errorf("the cluster got %v", api.seen())
	}
}

func TestHistoryProblems(t *testing.T) {
	for _, c := range []struct {
		cluster int
		reason  string
		status  int
		code    string
	}{{401, "Unauthorized", 401, "unauthorized"}, {403, "Forbidden", 403, "forbidden"}, {404, "NotFound", 404, "gone"}, {500, "InternalError", 502, "unreachable"}} {
		for _, onList := range []bool{false, true} {
			api := newFakeAPI(t)
			good := rollout{webWorkload("", "", podTemplate("", "web:1")), ""}
			api.answer = func(w http.ResponseWriter, r *http.Request) bool {
				if onList != strings.HasSuffix(r.URL.Path, "/replicasets") {
					return good.answer(w, r)
				}
				sendStatus(w, c.cluster, c.reason, "because")
				return true
			}
			status, answer := getHistory(t, openKube(t, writeConfig(t, "a="+api.URL), ""), webHistory)
			if status != c.status || code(t, answer) != c.code || !strings.Contains(answer, "because") {
				t.Errorf("%d, on the list %v: %d %s", c.cluster, onList, status, answer)
			}
		}
	}
}

func TestDiff(t *testing.T) {
	pod := func(metadata, spec string) string { return `{"metadata":{` + metadata + `},"spec":{` + spec + `}}` }
	app := func(fields string) string { return pod("", `"containers":[{"name":"app"`+fields+`}]`) }
	for name, c := range map[string]struct {
		from, to string
		want     []apiChange
	}{
		"order of a map": {`{"spec":{"a":1,"b":{"c":2,"d":3}}}`, `{"spec":{"b":{"d":3,"c":2},"a":1}}`, nil},
		"null and empty": {pod(`"creationTimestamp":null,"annotations":{}`, `"containers":[{"name":"app","resources":{}}]`), app(""), nil},
		"image":          {app(`,"image":"web:1"`), app(`,"image":"web:2"`), []apiChange{{What: "image", Op: "changed", Container: "app", From: "web:1", To: "web:2"}}},
		"env": {app(`,"env":[{"name":"A","value":"s3cret"},{"name":"B","value":"s3cret"}]`), app(`,"env":[{"name":"B","value":"s3cret2"},{"name":"C","value":"s3cret"}]`), []apiChange{
			{What: "env", Op: "removed", Container: "app", Name: "A"}, {What: "env", Op: "changed", Container: "app", Name: "B"}, {What: "env", Op: "added", Container: "app", Name: "C"}}},
		"order of env": {app(`,"env":[{"name":"A"},{"name":"B"}]`), app(`,"env":[{"name":"B"},{"name":"A"}]`), []apiChange{{What: "other", Op: "changed", Container: "app", Name: "order of env"}}},
		"one name, two times": {app(`,"env":[{"name":"A","value":"s3cret"},{"name":"A","value":"s3cret2"}]`), app(`,"env":[{"name":"A","value":"s3cret2"}]`),
			[]apiChange{{What: "env", Op: "changed", Container: "app", Name: "A"}}},
		"env from a secret": {app(`,"envFrom":[{"configMapRef":{"name":"conf"}}]`), app(`,"envFrom":[{"configMapRef":{"name":"conf"},"prefix":"s3cret"},{"secretRef":{"name":"db"}}]`), []apiChange{
			{What: "env", Op: "changed", Container: "app", Name: "conf"}, {What: "env", Op: "added", Container: "app", Name: "db"}}},
		"command and args": {app(`,"command":["sh","s3cret"]`), app(`,"command":["s3cret"],"args":["--password=s3cret"]`), []apiChange{
			{What: "args", Op: "added", Container: "app"}, {What: "command", Op: "changed", Container: "app"}}},
		"resources": {app(`,"resources":{"limits":{"memory":"64Mi"},"requests":{"cpu":"1"}}`), app(`,"resources":{"limits":{"memory":"128Mi","cpu":"2"},"claims":[{"name":"gpu"}]}`), []apiChange{
			{What: "other", Op: "added", Container: "app", Name: "claims"},
			{What: "resources", Op: "added", Container: "app", Name: "cpu limit", To: "2"},
			{What: "resources", Op: "changed", Container: "app", Name: "memory limit", From: "64Mi", To: "128Mi"},
			{What: "resources", Op: "removed", Container: "app", Name: "cpu request", From: "1"}}},
		"ports": {app(`,"ports":[{"containerPort":80},{"containerPort":90,"name":"admin"}]`), app(`,"ports":[{"containerPort":91,"name":"admin"}]`), []apiChange{
			{What: "ports", Op: "removed", Container: "app", Name: "80"}, {What: "ports", Op: "changed", Container: "app", Name: "admin"}}},
		"probe": {app(`,"livenessProbe":{"exec":{"command":["s3cret"]}}`), app(`,"livenessProbe":{"exec":{"command":["s3cret2"]}},"startupProbe":{}`), []apiChange{
			{What: "probe", Op: "changed", Container: "app", Name: "liveness"}, {What: "probe", Op: "added", Container: "app", Name: "startup"}}},
		"volumes": {pod("", `"containers":[{"name":"app","volumeMounts":[{"name":"data","mountPath":"/s3cret"}]}],"volumes":[{"name":"data","hostPath":{"path":"/s3cret"}}]`),
			pod("", `"containers":[{"name":"app","volumeMounts":[{"name":"data","mountPath":"/x"}]}],"volumes":[{"name":"data","emptyDir":{}}]`), []apiChange{
				{What: "volume", Op: "changed", Container: "app", Name: "data"}, {What: "volume", Op: "changed", Name: "data"}}},
		"labels and annotations": {pod(`"labels":{"a":"s3cret"},"annotations":{"token":"s3cret"}`, ""), pod(`"labels":{"b":"s3cret"},"annotations":{"token":"s3cret2"}`, ""), []apiChange{
			{What: "annotation", Op: "changed", Name: "token"}, {What: "label", Op: "removed", Name: "a"}, {What: "label", Op: "added", Name: "b"}}},
		"restart": {pod("", ""), pod(`"annotations":{"kubectl.kubernetes.io/restartedAt":"2026"}`, ""), []apiChange{{What: "restart", Op: "added"}}},
		"containers": {pod("", `"containers":[{"name":"app"},{"name":"old","image":"s3cret"}],"initContainers":[{"name":"setup","image":"i:1"}]`),
			pod("", `"containers":[{"name":"new"},{"name":"app"}],"initContainers":[{"name":"setup","image":"i:2"}]`), []apiChange{
				{What: "container", Op: "removed", Container: "old"}, {What: "container", Op: "added", Container: "new"},
				{What: "image", Op: "changed", Container: "setup", From: "i:1", To: "i:2"}}},
		"not known": {`{"future":1,"spec":{"containers":[{"name":"app","tty":true}],"nodeSelector":{"a":"s3cret"}}}`, `{"spec":{"containers":[{"name":"app","lifecycle":{"x":"s3cret"}}],"nodeSelector":{"a":"s3cret2"},"hostNetwork":true}}`, []apiChange{
			{What: "other", Op: "removed", Name: "future"}, {What: "other", Op: "added", Container: "app", Name: "lifecycle"}, {What: "other", Op: "removed", Container: "app", Name: "tty"},
			{What: "other", Op: "added", Name: "hostNetwork"}, {What: "other", Op: "changed", Name: "nodeSelector"}}},
		"not a list": {app(`,"env":"s3cret"`), app(`,"env":"s3cret2"`), []apiChange{{What: "other", Op: "changed", Container: "app", Name: "env"}}},
	} {
		got := diffTemplates(parse(t, c.from), parse(t, c.to))
		if got == nil || len(got) != len(c.want) || (len(got) > 0 && !reflect.DeepEqual(got, c.want)) {
			t.Errorf("%s:\n got %+v\nwant %+v", name, got, c.want)
		}
		if text, _ := json.Marshal(got); strings.Contains(string(text), "s3cret") {
			t.Errorf("%s: a value is in %s", name, text)
		}
		// Both directions must see it, because "undo" goes back.
		if back := diffTemplates(parse(t, c.to), parse(t, c.from)); len(back) != len(got) {
			t.Errorf("%s: %d changes, but %d back", name, len(got), len(back))
		}
	}
}

// The whole answer, with a secret in every place that can have one.
func TestHistoryHasNoValues(t *testing.T) {
	template := func(s string) string {
		return strings.ReplaceAll(`{"metadata":{"labels":{"l":"S"},"annotations":{"n":"S","kubectl.kubernetes.io/restartedAt":"S"}},"spec":{"hostname":"S","nodeSelector":{"x":"S"},
			"volumes":[{"name":"v","hostPath":{"path":"S"}}],
			"initContainers":[{"name":"init","image":"i","env":[{"name":"E","value":"S"}],"command":["S"]}],
			"containers":[{"name":"app","image":"i","env":[{"name":"E","value":"S"},{"name":"F","valueFrom":{"secretKeyRef":{"name":"x","key":"S"}}}],"command":["S"],"args":["S"],
				"workingDir":"S","volumeMounts":[{"name":"v","mountPath":"S"}],"livenessProbe":{"httpGet":{"httpHeaders":[{"name":"h","value":"S"}]}},"lifecycle":{"preStop":{"exec":{"command":["S"]}}}}]}}`, `"S"`, `"`+s+`"`)
	}
	api := newFakeAPI(t)
	api.answer = rollout{webWorkload(`,"annotations":{"last":"hunter0"}`, "", template("hunter1")),
		replicaSet("u1", "2", "b", `,"last":"hunter5"`, template("hunter2")) + "," + replicaSet("u1", "1", "a", "", template("hunter3"))}.answer
	status, answer := getHistory(t, openKube(t, writeConfig(t, "a="+api.URL), ""), webHistory)
	if status != 200 || strings.Contains(answer, "hunter") {
		t.Errorf("%d %s", status, answer)
	}
	for _, what := range []string{"env", "command", "args", "label", "annotation", "restart", "volume", "probe", "other"} {
		if !strings.Contains(answer, `"what":"`+what+`"`) {
			t.Errorf("no %s in %s", what, answer)
		}
	}
	if strings.Contains(answer, `"from":"i`) || strings.Count(answer, `"from":""`) != strings.Count(answer, `"from"`) {
		t.Errorf("a from is filled in %s", answer)
	}
}

func TestRollback(t *testing.T) {
	const tests = `{"op":"test","path":"/metadata/uid","value":"u1"},{"op":"test","path":"/metadata/generation","value":7},{"op":"replace","path":"/spec/template","value":%s}`
	const cause = `,"kubernetes.io/change-cause":"why"`
	const pointer = `"path":"/metadata/annotations/kubernetes.io~1change-cause"`
	for name, c := range map[string]struct {
		kind, annotations, revisions, more string
	}{
		"no cause":            {"Deployment", `,"annotations":{"a":"b"}`, replicaSet("u1", "1", "a", "", podTemplate("a", "web:1")), ""},
		"a new cause":         {"Deployment", `,"annotations":{"a":"b"}`, replicaSet("u1", "1", "a", cause, podTemplate("a", "web:1")), `,{"op":"add",` + pointer + `,"value":"why"}`},
		"the cause goes away": {"Deployment", `,"annotations":{"kubernetes.io/change-cause":"x"}`, replicaSet("u1", "1", "a", "", podTemplate("a", "web:1")), `,{"op":"remove",` + pointer + `}`},
		"no annotations": {"Deployment", "", replicaSet("u1", "1", "a", cause, podTemplate("a", "web:1")),
			`,{"op":"test","path":"/metadata/annotations","value":null},{"op":"add","path":"/metadata/annotations","value":{"kubernetes.io/change-cause":"why"}}`},
		"StatefulSet": {"StatefulSet", "", controllerRevision("web-a", 1, strings.Replace(podTemplate("", "web:1"), "{", `{"$patch":"replace",`, 1)), ""},
		"DaemonSet":   {"DaemonSet", "", controllerRevision("web-a", 1, strings.Replace(podTemplate("", "web:1"), "{", `{"$patch":"replace",`, 1)), ""},
	} {
		api := newFakeAPI(t)
		api.answer = rollout{webWorkload(c.annotations, "", podTemplate("", "web:2")), c.revisions}.answer
		status, answer := do(t, openKube(t, writeConfig(t, "a="+api.URL), "", "a"), "a", strings.Replace(rollbackWeb, "Deployment", c.kind, 1), nil)
		got := api.seen()
		if status != 200 || answer != `{"ok":true,"generation":8}` || len(got) != 3 {
			t.Errorf("%s: %d %s, sent %v", name, status, answer, got)
			continue
		}
		sent := got[2]
		if sent.method != "PATCH" || sent.path != "/apis/apps/v1/namespaces/shop/"+historyResource[c.kind]+"/web" || sent.query != "" || sent.contentType != "application/json-patch+json" {
			t.Errorf("%s: sent %v", name, sent)
		}
		// The template has every field, also "newField" and its big number, which the types of client-go do not know.
		want := `{"patch":[` + fmt.Sprintf(tests, podTemplate("", "web:1")) + c.more + `]}`
		if !reflect.DeepEqual(parse(t, `{"patch":`+sent.body+`}`), parse(t, want)) {
			t.Errorf("%s:\n got %s\nwant %s", name, sent.body, want)
		}
	}
}

func TestRefusedRollback(t *testing.T) {
	old := replicaSet("u1", "1", "a", "", podTemplate("a", "web:1"))
	for name, c := range map[string]struct {
		cluster rollout
		status  int
		code    string
	}{
		"another uid":        {rollout{strings.Replace(webWorkload("", "", podTemplate("", "web:2")), `"u1"`, `"u2"`, 1), old}, 409, "conflict"},
		"another generation": {rollout{strings.Replace(webWorkload("", "", podTemplate("", "web:2")), `:7`, `:8`, 1), old}, 409, "conflict"},
		"paused":             {rollout{webWorkload("", `"paused":true,`, podTemplate("", "web:2")), old}, 400, "invalid"},
		"no revision":        {rollout{webWorkload("", "", podTemplate("", "web:2")), ""}, 404, "gone"},
		"another owner":      {rollout{webWorkload("", "", podTemplate("", "web:2")), strings.Replace(old, `"u1"`, `"u2"`, 1)}, 404, "gone"},
		"no template":        {rollout{webWorkload("", "", podTemplate("", "web:2")), replicaSet("u1", "1", "a", "", "null")}, 404, "gone"},
		"equal":              {rollout{webWorkload("", "", podTemplate("", "web:1")), old}, 400, "invalid"},
	} {
		api := newFakeAPI(t)
		api.answer = c.cluster.answer
		status, answer := do(t, openKube(t, writeConfig(t, "a="+api.URL), "", "a"), "a", rollbackWeb, nil)
		if status != c.status || code(t, answer) != c.code {
			t.Errorf("%s: %d %s", name, status, answer)
		}
		if slices.ContainsFunc(api.seen(), func(r request) bool { return r.method != "GET" }) {
			t.Errorf("%s: sent %v", name, api.seen())
		}
	}
}

// What the cluster says to the patch, and what the workload is after it.
func TestRollbackFails(t *testing.T) {
	saw := webWorkload("", "", podTemplate("", "web:2"))
	for name, c := range map[string]struct {
		cluster int
		reason  string
		after   string // "": it is not there any more
		status  int
		code    string
		gets    int
	}{
		"changed":      {422, "Invalid", strings.Replace(saw, ":7", ":8", 1), 409, "conflict", 3},
		"new object":   {422, "Invalid", strings.Replace(saw, `"u1"`, `"u2"`, 1), 409, "conflict", 3},
		"deleted":      {422, "Invalid", "", 404, "gone", 3},
		"bad template": {422, "Invalid", saw, 422, "rejected", 3},
		"conflict":     {409, "Conflict", saw, 409, "conflict", 2},
		"too many":     {429, "TooManyRequests", saw, 422, "rejected", 2},
		"forbidden":    {403, "Forbidden", saw, 403, "forbidden", 2},
		"no answer":    {503, "ServiceUnavailable", saw, 502, "unreachable", 2},
	} {
		api := newFakeAPI(t)
		sent := false
		before := rollout{saw, replicaSet("u1", "1", "a", "", podTemplate("a", "web:1"))}
		api.answer = func(w http.ResponseWriter, r *http.Request) bool {
			switch {
			case r.Method == "PATCH":
				sent = true
				w.Header().Set("Retry-After", "0")
				sendStatus(w, c.cluster, c.reason, "because")
			case sent && c.after == "":
				sendStatus(w, 404, "NotFound", "not found")
			case sent:
				io.WriteString(w, c.after)
			default:
				before.answer(w, r)
			}
			return true
		}
		status, answer := do(t, openKube(t, writeConfig(t, "a="+api.URL), "", "a"), "a", rollbackWeb, nil)
		if status != c.status || code(t, answer) != c.code {
			t.Errorf("%s: %d %s", name, status, answer)
		}
		patches := 0
		for _, r := range api.seen() {
			if r.method == "PATCH" {
				patches++
			}
		}
		if patches != 1 || len(api.seen())-patches != c.gets {
			t.Errorf("%s: %d patches in %v", name, patches, api.seen())
		}
	}
}

// When the kubeconfig gives the name to another cluster, nothing is read there and nothing is sent.
func TestRollbackStaysAtItsCluster(t *testing.T) {
	x, y := newFakeAPI(t), newFakeAPI(t)
	file := writeConfig(t, "x="+x.URL)
	k := openKube(t, file, "", "x")
	saveConfig(t, file, "x="+y.URL)
	if status, answer := do(t, k, "x", rollbackWeb, nil); status != 422 || len(x.seen())+len(y.seen()) != 0 {
		t.Errorf("%d %s, x got %v, y got %v", status, answer, x.seen(), y.seen())
	}
}

func TestRollbackGuard(t *testing.T) {
	now := &rawWorkload{}
	now.Metadata.UID, now.Metadata.Generation = "u1", 7
	a := apiAction{Verb: "rollback", Kind: "Deployment", NS: "shop", Name: "web", Revision: 1, UID: "u1", Generation: 7}
	body, _ := json.Marshal(rollbackPatch(a, now, rawRevision{template: parse(t, podTemplate("", "web:1"))}))
	c := &change{method: "PATCH", path: "/apis/apps/v1/namespaces/shop/deployments/web", contentType: "application/json-patch+json", body: body}
	next := &countTrips{}
	guard := &writeOnly{next: next, base: &url.URL{Scheme: "https", Host: "cluster"}, change: c}
	send := func(body string) error {
		r := httptest.NewRequest("PATCH", "https://cluster"+c.path, strings.NewReader(body))
		r.Header.Set("Content-Type", c.contentType)
		_, err := guard.RoundTrip(r)
		return err
	}
	if send(strings.Replace(string(body), "web:1", "web:0", 1)) == nil || send(string(body)) != nil || send(string(body)) == nil || next.n != 1 {
		t.Errorf("%d requests went out", next.n)
	}
}

func TestCauseOf(t *testing.T) {
	for note, want := range map[string]string{
		"new image": "new image", "": "", "kubectl set env deploy/web PASSWORD=x --record=true": "", "kubectl.exe apply": "", "back to kubectl 1.30": "back to kubectl 1.30",
	} {
		if got := causeOf(note); got != want {
			t.Errorf("%q: %q, want %q", note, got, want)
		}
	}
}

func TestRefusalHasNoValues(t *testing.T) {
	for want, details := range map[string]*metav1.StatusDetails{
		"Kubernetes does not accept this revision": nil,
		"Kubernetes does not accept this revision: spec.a (FieldValueInvalid), spec.b (FieldValueRequired)": {Causes: []metav1.StatusCause{
			{Field: "spec.a", Type: "FieldValueInvalid", Message: `Invalid value: "hunter2"`}, {Field: "spec.b", Type: "FieldValueRequired"}}},
	} {
		if got := withoutValues(metav1.Status{Message: "hunter2", Details: details}).Error(); got != want {
			t.Errorf("got %q, want %q", got, want)
		}
	}
}
