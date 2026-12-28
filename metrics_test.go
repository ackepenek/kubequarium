package main

import (
	"io"
	"net/http"
	"reflect"
	"strings"
	"testing"
)

func usageFrom(t *testing.T, ns string, answer func(w http.ResponseWriter, r *http.Request) bool) (apiUsage, *fakeAPI) {
	t.Helper()
	api := newFakeAPI(t)
	api.answer = answer
	client, err := openKube(t, writeConfig(t, "a="+api.URL), "").client("a")
	if err != nil {
		t.Fatal(err)
	}
	return readUsage(t.Context(), client, ns), api
}

func TestUsage(t *testing.T) {
	got, api := usageFrom(t, "shop", func(w http.ResponseWriter, r *http.Request) bool {
		if strings.HasSuffix(r.URL.Path, "/nodes") {
			io.WriteString(w, `{"kind":"NodeMetricsList","items":[{"metadata":{"name":"n1"},"usage":{"cpu":"1500m","memory":"2097152Ki"}}]}`)
		} else {
			io.WriteString(w, `{"kind":"PodMetricsList","items":[{"metadata":{"name":"web-1","namespace":"shop"},"containers":[
				{"name":"app","usage":{"cpu":"12345678n","memory":"61440Ki"}},{"name":"proxy","usage":{"cpu":"0","memory":"1Mi"}}]}]}`)
		}
		return true
	})
	want := apiUsage{
		Pods:  map[string]map[string]apiUse{"shop/web-1": {"app": {CPUm: 13, MemMi: 60}, "proxy": {MemMi: 1}}},
		Nodes: map[string]apiUse{"n1": {CPUm: 1500, MemMi: 2048}},
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("got  %+v\nwant %+v", got, want)
	}
	if seen := api.seen(); len(seen) != 2 || seen[0].path != metricsAPI+"namespaces/shop/pods" {
		t.Errorf("asked %v", seen)
	}
}

// Without pods there is a reason. Without nodes the pods still count.
func TestUsageProblems(t *testing.T) {
	for reason, c := range map[string]struct {
		status int
		code   string
	}{"NotFound": {404, "missing"}, "Forbidden": {403, "forbidden"}, "ServiceUnavailable": {503, "unreachable"}} {
		got, _ := usageFrom(t, "", func(w http.ResponseWriter, r *http.Request) bool {
			sendStatus(w, c.status, reason, "because")
			return true
		})
		if got.Error == nil || got.Error.Code != c.code || got.Pods == nil || got.Nodes == nil {
			t.Errorf("%s: %+v", reason, got)
		}
	}
	got, _ := usageFrom(t, "", func(w http.ResponseWriter, r *http.Request) bool {
		if strings.HasSuffix(r.URL.Path, "/nodes") {
			sendStatus(w, 403, "Forbidden", "no")
		} else {
			io.WriteString(w, `{"items":[{"metadata":{"name":"p","namespace":"s"},"containers":[]}]}`)
		}
		return true
	})
	if got.Error != nil || len(got.Pods) != 1 || len(got.Nodes) != 0 {
		t.Errorf("without nodes: %+v", got)
	}
}
