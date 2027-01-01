package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"sigs.k8s.io/yaml"
)

// read asks as the page does. key can be "".
func read(t *testing.T, k *kube, path, key string) (int, string) {
	t.Helper()
	r := httptest.NewRequest("GET", path, nil)
	r.Host = "127.0.0.1:7878"
	r.Header.Set(keyHeader, key)
	w := httptest.NewRecorder()
	testHandler(t, k).ServeHTTP(w, r)
	return w.Code, strings.TrimSpace(w.Body.String())
}

func answerWith(text string) func(http.ResponseWriter, *http.Request) bool {
	return func(w http.ResponseWriter, _ *http.Request) bool { io.WriteString(w, text); return true }
}

func objectOf(t *testing.T, answer string) (o apiObject) {
	t.Helper()
	if err := json.Unmarshal([]byte(answer), &o); err != nil {
		t.Fatalf("%v in %s", err, answer)
	}
	return o
}

const (
	hunterMeta = `"annotations":{"token":"hunter","kubectl.kubernetes.io/last-applied-configuration":"applied"}`
	// A secret in every place of a pod spec that can have one.
	hunterSpec = `{
		"volumes":[{"name":"v1","csi":{"driver":"vault","volumeAttributes":{"role":"hunter"}}},{"name":"v2","flexVolume":{"driver":"cifs","options":{"password":"hunter"}}},
			{"name":"v3","gitRepo":{"repository":"https://me:hunter@git.example"}},{"name":"v4","newSource":{"deep":[{"x":"hunter"}],"text":"hunter"}},
			{"name":"v5","ephemeral":{"volumeClaimTemplate":{"metadata":{` + hunterMeta + `}}}},{"name":"v6","hostPath":{"path":"/var/log"}},{"name":"v7","secret":{"secretName":"db-login"}}],
		"initContainers":[{"name":"init","env":[{"name":"INIT","value":"hunter"}],"command":["hunter"]}],
		"ephemeralContainers":[{"name":"debug","args":["hunter"],"env":[{"name":"DEBUG","value":"hunter"}]}],
		"containers":[{"name":"app","image":"web:1","command":["sh","hunter"],"args":["--password=hunter"],
			"env":[{"name":"PLAIN","value":"hunter"},{"name":"FROM","valueFrom":{"secretKeyRef":{"name":"db-login","key":"password"}}},{"name":"NEW","newField":{"a":"hunter"}}],
			"livenessProbe":{"exec":{"command":["hunter"]}},"startupProbe":{"httpGet":{"path":"/plain","port":80}},
			"readinessProbe":{"httpGet":{"path":"/health?token=hunter","port":80,"httpHeaders":[{"name":"Authorization","value":"hunter"}]}},
			"lifecycle":{"postStart":{"exec":{"command":["hunter"]}},"preStop":{"httpGet":{"path":"/","httpHeaders":[{"name":"X","value":"hunter"}]}}}}]}`
	hunterStatus = `"status":{"message":"hunter","conditions":[{"type":"Ready","message":"hunter"}],"containerStatuses":[{"name":"app",
		"state":{"waiting":{"reason":"RunContainerError","message":"exec: \"hunter\""}},"lastState":{"terminated":{"exitCode":3,"message":"hunter"}}}]}`
)

func hunterObject(kind string) string {
	template := `{"metadata":{` + hunterMeta + `},"spec":` + hunterSpec + `}`
	spec := `{"template":` + template + `}`
	switch kind {
	case "Pod":
		spec = hunterSpec
	case "CronJob":
		spec = `{"schedule":"1","jobTemplate":{"metadata":{` + hunterMeta + `},"spec":{"template":` + template + `}}}`
	case "StatefulSet":
		spec = `{"template":` + template + `,"volumeClaimTemplates":[{"metadata":{` + hunterMeta + `}}]}`
	}
	return `{"kind":"` + kind + `","metadata":{"name":"web","resourceVersion":"812","labels":{"env":"prod","command":"x","message":"y"},
		"managedFields":[{"manager":"managed"}],` + hunterMeta + `},"spec":` + spec + `,` + hunterStatus + `}`
}

func TestObjectHidesValues(t *testing.T) {
	for _, kind := range []string{"Pod", "Deployment", "StatefulSet", "DaemonSet", "Job", "CronJob"} {
		api := newFakeAPI(t)
		api.answer = answerWith(hunterObject(kind))
		k := openKube(t, writeConfig(t, "a="+api.URL), "")
		address := "/api/object?context=a&ns=shop&name=web&kind=" + kind
		status, answer := read(t, k, address, "")
		if status != 200 || strings.Contains(answer, "hunter") || strings.Contains(answer, "applied") || strings.Contains(answer, "managed") {
			t.Errorf("%s: %d %s", kind, status, answer)
			continue
		}
		o := objectOf(t, answer)
		if o.ResourceVersion != "812" || o.Hidden == 0 || o.Hidden != strings.Count(o.YAML, hiddenText) {
			t.Errorf("%s: version %q, %d hidden, but %d in the text", kind, o.ResourceVersion, o.Hidden, strings.Count(o.YAML, hiddenText))
		}
		for _, want := range []string{"name: PLAIN", "name: INIT", "name: DEBUG", "token: ", "driver: vault", "password: ", "name: db-login", "path: /var/log", "path: /plain",
			"image: web:1", "name: Authorization", "reason: RunContainerError", "exitCode: 3", "env: prod", "command: x", "message: \"y\""} {
			if !strings.Contains(o.YAML, want) {
				t.Errorf("%s: no %q in\n%s", kind, want, o.YAML)
			}
		}

		status, answer = read(t, k, address+"&values=1", k.key)
		if o := objectOf(t, answer); status != 200 || o.Hidden != 0 || strings.Contains(o.YAML, hiddenText) || !strings.Contains(o.YAML, "hunter") ||
			strings.Contains(o.YAML, "applied") || strings.Contains(o.YAML, "managed") {
			t.Errorf("%s with values: %d %s", kind, status, answer)
		}
	}
}

// Annotations of an Ingress or a Service can have a password. The name of a TLS Secret is only a name, and stays.
func TestObjectOfTheNetwork(t *testing.T) {
	for kind, spec := range map[string]string{"Ingress": `{"tls":[{"hosts":["shop.example"],"secretName":"shop-tls"}]}`, "Service": `{"selector":{"app":"shop-tls"}}`} {
		api := newFakeAPI(t)
		api.answer = answerWith(`{"kind":"` + kind + `","metadata":{"name":"web",` + hunterMeta + `},"spec":` + spec + `}`)
		k := openKube(t, writeConfig(t, "a="+api.URL), "")
		status, answer := read(t, k, "/api/object?context=a&ns=shop&name=web&kind="+kind, "")
		if status != 200 || strings.Contains(answer, "hunter") || strings.Contains(answer, "applied") {
			t.Errorf("%s: %d %s", kind, status, answer)
			continue
		}
		if o := objectOf(t, answer); o.Hidden != 1 || !strings.Contains(o.YAML, "shop-tls") {
			t.Errorf("%s: %d hidden in\n%s", kind, o.Hidden, o.YAML)
		}
	}
}

func TestObjectOfAConfigMap(t *testing.T) {
	api := newFakeAPI(t)
	api.answer = answerWith(`{"apiVersion":"v1","kind":"ConfigMap","metadata":{"name":"web","annotations":{"kubectl.kubernetes.io/last-applied-configuration":"applied"}},
		"immutable":true,"data":{"b":"hunter","managedFields":"mine"},"binaryData":{"a":"aHVudGVy"}}`)
	k := openKube(t, writeConfig(t, "a="+api.URL), "")
	const address = "/api/object?context=a&kind=ConfigMap&ns=shop&name=web"
	want := "apiVersion: v1\nbinaryData:\n  a: <hidden>\ndata:\n  b: <hidden>\n  managedFields: <hidden>\nimmutable: true\nkind: ConfigMap\nmetadata:\n  name: web\n"
	_, answer := read(t, k, address, "")
	if o := objectOf(t, answer); o.YAML != want || o.Hidden != 3 {
		t.Errorf("%d hidden in\n%s", o.Hidden, o.YAML)
	}
	_, answer = read(t, k, address+"&values=1", k.key)
	if o := objectOf(t, answer); !strings.Contains(o.YAML, "b: hunter\n  managedFields: mine") {
		t.Error(o.YAML)
	}
}

// The text of a node says nothing secret, but its annotations can. A big number stays as it is.
func TestObjectOfANode(t *testing.T) {
	api := newFakeAPI(t)
	api.answer = answerWith(`{"kind":"Node","metadata":{"annotations":{"a":"hunter"}},"spec":{"big":9007199254740993},"status":{"conditions":[{"message":"kubelet is ready"}]}}`)
	status, answer := read(t, openKube(t, writeConfig(t, "a="+api.URL), "shop"), "/api/object?context=a&kind=Node&ns=&name=n1.example", "")
	if o := objectOf(t, answer); status != 200 || o.Hidden != 1 || !strings.Contains(o.YAML, "kubelet is ready") || !strings.Contains(o.YAML, "big: 9007199254740993") {
		t.Errorf("%d %s", status, answer)
	}
}

// Each kind reads exactly its own path, and the guard allows it.
func TestObjectPaths(t *testing.T) {
	for kind, want := range map[string]string{
		"Pod": "/api/v1/namespaces/shop/pods/web", "Service": "/api/v1/namespaces/shop/services/web", "ConfigMap": "/api/v1/namespaces/shop/configmaps/web",
		"Deployment": "/apis/apps/v1/namespaces/shop/deployments/web", "StatefulSet": "/apis/apps/v1/namespaces/shop/statefulsets/web",
		"DaemonSet": "/apis/apps/v1/namespaces/shop/daemonsets/web", "Job": "/apis/batch/v1/namespaces/shop/jobs/web", "CronJob": "/apis/batch/v1/namespaces/shop/cronjobs/web",
		"Ingress": "/apis/networking.k8s.io/v1/namespaces/shop/ingresses/web", "Node": "/api/v1/nodes/web",
	} {
		api := newFakeAPI(t)
		api.answer = answerWith(`{"metadata":{}}`)
		ns := map[bool]string{true: "", false: "&ns=shop"}[kind == "Node"]
		status, answer := read(t, openKube(t, writeConfig(t, "a="+api.URL), ""), "/api/object?context=a&name=web&kind="+kind+ns, "")
		if got := api.seen(); status != 200 || len(got) != 1 || got[0] != (request{method: "GET", path: want}) {
			t.Errorf("%s: %d %s, sent %v", kind, status, answer, got)
		}
	}
	if len(objectResource) != 10 {
		t.Errorf("%d kinds", len(objectResource))
	}
}

func TestRefusedReads(t *testing.T) {
	api := newFakeAPI(t)
	k := openKube(t, writeConfig(t, "a="+api.URL), "shop", "a")
	good := "/api/object?context=a&kind=ConfigMap&ns=shop&name=web"
	object := func(kind, ns, name string) string {
		return fmt.Sprintf("/api/object?context=a&kind=%s&ns=%s&name=%s", kind, ns, name)
	}
	for path, want := range map[string]string{
		object("Secret", "shop", "db"):                             "invalid",
		object("secret", "shop", "db"):                             "invalid",
		object("secrets", "shop", "db"):                            "invalid",
		object("configmap", "shop", "web"):                         "invalid",
		object("Secret%00", "shop", "db"):                          "invalid",
		object("v1%2FSecret", "shop", "db"):                        "invalid",
		object("ServiceAccount", "shop", "db"):                     "invalid",
		object("ReplicaSet", "shop", "db"):                         "invalid",
		object("", "shop", "db"):                                   "invalid",
		object("ConfigMap", "shop", "..%2Fsecrets%2Fdb"):           "invalid",
		object("ConfigMap", "shop", "%2E%2E%2Fsecrets"):            "invalid",
		object("ConfigMap", "shop", "%252E%252E%252Fsecrets"):      "invalid",
		object("ConfigMap", "shop", ".."):                          "invalid",
		object("ConfigMap", "shop", "web%3Fwatch=1"):               "invalid",
		object("ConfigMap", "shop", "web%0A"):                      "invalid",
		object("ConfigMap", "shop", ""):                            "invalid",
		object("ConfigMap", "shop%2Fsecrets%2Fdb%3F", "web"):       "invalid",
		object("ConfigMap", "..", "web"):                           "invalid",
		object("ConfigMap", "", "web"):                             "invalid",
		object("Node", "", "n1%2Fproxy"):                           "invalid",
		object("Node", "", "..%2Fnamespaces%2Fshop%2Fsecrets"):     "invalid",
		object("Node", "shop", "n1"):                               "invalid",
		"/api/object?context=a&kind=ConfigMap&name=web":            "invalid",
		"/api/object?context=nope&kind=ConfigMap&ns=shop&name=web": "invalid",
		"/api/object?kind=ConfigMap&ns=shop&name=web":              "invalid",
		good + "&kind=Secret":                                      "invalid",
		good + "&ns=shop":                                          "invalid",
		good + "&group=x":                                          "invalid",
		good + "&values=true":                                      "invalid",
		good + "&values=1&values=1":                                "invalid",
		good + "&%zz":                                              "invalid",
		object("ConfigMap", "bank", "web"):                         "outside",
		object("ConfigMap", "bank", "web") + "&values=1":           "outside",
		good + "&values=1":                                         "badkey",
		good + "&values=1&key=" + k.key:                            "invalid",
		"/api/configmaps":                                          "invalid",
		"/api/configmaps?context=nope":                             "invalid",
		"/api/configmaps?context=a&ns=..":                          "invalid",
		"/api/configmaps?context=a&ns=shop%2Fsecrets":              "invalid",
		"/api/configmaps?context=a&ns=shop&ns=shop":                "invalid",
		"/api/configmaps?context=a&values=1":                       "invalid",
		"/api/configmaps?context=a&ns=bank":                        "outside",
	} {
		if status, answer := read(t, k, path, ""); status != problemStatus[want] || code(t, answer) != want {
			t.Errorf("%s: %d %s", path, status, answer)
		}
	}
	if status, answer := read(t, k, good+"&values=1", strings.Repeat("0", 64)); status != 401 || code(t, answer) != "badkey" {
		t.Errorf("a wrong key: %d %s", status, answer)
	}
	for _, path := range []string{"/api/object/", "/api/object/secrets", "/api/configmaps/web"} {
		if status, _ := read(t, k, path, k.key); status != 404 {
			t.Errorf("%s: %d", path, status)
		}
	}
	if len(api.seen()) != 0 {
		t.Errorf("the cluster got %v", api.seen())
	}
}

func TestReadProblems(t *testing.T) {
	for cluster, want := range map[int]string{401: "unauthorized", 403: "forbidden", 404: "gone", 500: "unreachable"} {
		api := newFakeAPI(t)
		api.answer = func(w http.ResponseWriter, r *http.Request) bool {
			sendStatus(w, cluster, map[int]string{401: "Unauthorized", 403: "Forbidden", 404: "NotFound", 500: "InternalError"}[cluster], "because")
			return true
		}
		k := openKube(t, writeConfig(t, "a="+api.URL), "")
		for _, path := range []string{"/api/object?context=a&kind=Pod&ns=shop&name=web", "/api/configmaps?context=a"} {
			if status, answer := read(t, k, path, ""); status != problemStatus[want] || code(t, answer) != want {
				t.Errorf("%d, %s: %d %s", cluster, path, status, answer)
			}
		}
	}
	// The error of a decoder can quote what it read.
	api := newFakeAPI(t)
	api.answer = answerWith(`{"items":[{"data":{"a":["hunter"]}}],"metadata":"hunter"}`)
	if status, answer := read(t, openKube(t, writeConfig(t, "a="+api.URL), ""), "/api/configmaps?context=a", ""); status != 422 || strings.Contains(answer, "hunter") {
		t.Errorf("%d %s", status, answer)
	}
}

func TestConfigMaps(t *testing.T) {
	api := newFakeAPI(t)
	api.answer = answerWith(`{"metadata":{"continue":"next"},"items":[
		{"metadata":{"namespace":"shop","name":"web","annotations":{"a":"hunter"}},"immutable":true,"data":{"b":"hunter","a":"é"},"binaryData":{"c":"AAEC"}},
		{"metadata":{"namespace":"shop","name":"empty"}}]}`)
	k := openKube(t, writeConfig(t, "a="+api.URL), "")
	want := `{"items":[{"id":"shop/web","ns":"shop","name":"web","created":null,"immutable":true,"keys":[{"name":"a","bytes":2},{"name":"b","bytes":6},{"name":"c","bytes":3}]},` +
		`{"id":"shop/empty","ns":"shop","name":"empty","created":null,"immutable":false,"keys":[]}],"more":true}`
	if status, answer := read(t, k, "/api/configmaps?context=a", ""); status != 200 || answer != want {
		t.Errorf("%d\n got %s\nwant %s", status, answer, want)
	}
	read(t, k, "/api/configmaps?context=a&ns=shop", "")
	read(t, openKube(t, writeConfig(t, "a="+api.URL), "bank"), "/api/configmaps?context=a", "")
	var paths []string
	for _, r := range api.seen() {
		paths = append(paths, r.path+"?"+r.query)
	}
	if !slices.Equal(paths, []string{"/api/v1/configmaps?limit=500", "/api/v1/namespaces/shop/configmaps?limit=500", "/api/v1/namespaces/bank/configmaps?limit=500"}) {
		t.Errorf("sent %v", paths)
	}

	api.answer = answerWith(`{"items":[{}` + strings.Repeat(`,{}`, maxConfigMaps) + `]}`) // it ignores the limit
	_, answer := read(t, k, "/api/configmaps?context=a", "")
	var list apiConfigMaps
	if err := json.Unmarshal([]byte(answer), &list); err != nil || len(list.Items) != maxConfigMaps || !list.More {
		t.Errorf("%v, %d items, more %v", err, len(list.Items), list.More)
	}
}

// A user without the right for Ingresses still sees all the rest.
func TestRefusedIngresses(t *testing.T) {
	api := newFakeAPI(t)
	api.answer = func(w http.ResponseWriter, r *http.Request) bool {
		if !strings.HasPrefix(r.URL.Path, "/apis/networking.k8s.io/") {
			return false
		}
		sendStatus(w, 403, "Forbidden", "no ingresses")
		return true
	}
	synced, refused := 0, 0
	lines := events(t, openKube(t, writeConfig(t, "a="+api.URL), ""), "/api/watch?context=a", func(line string) bool {
		if strings.Contains(line, `"SYNCED"`) {
			synced++
		}
		if strings.HasPrefix(line, `{"kind":"ingress","type":"ERROR","object":{"code":"forbidden"`) {
			refused++
		}
		return synced == 10 && refused == 1
	})
	for _, line := range lines {
		if strings.Contains(line, `"ERROR"`) != strings.Contains(line, `"kind":"ingress"`) {
			t.Errorf("got %s", line)
		}
	}
}

// What the page shows is still valid YAML of the same object.
func TestObjectIsYAML(t *testing.T) {
	o, err := toObject("ConfigMap", parse(t, `{"data":{"a":"yes","b":"1\n2\n","c":"0x10"},"metadata":{"name":"on"}}`), true)
	if err != nil {
		t.Fatal(err)
	}
	var back struct{ Data map[string]string }
	if err := yaml.Unmarshal([]byte(o.YAML), &back); err != nil || back.Data["a"] != "yes" || back.Data["b"] != "1\n2\n" || back.Data["c"] != "0x10" {
		t.Errorf("%v in\n%s", err, o.YAML)
	}
}
