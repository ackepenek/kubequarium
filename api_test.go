package main

import (
	"bytes"
	"encoding/json"
	"os"
	"reflect"
	"testing"
)

// The Go types and the examples that the browser tests use must have exactly the same fields.
func TestContract(t *testing.T) {
	file, err := os.ReadFile("test/web/contract.json")
	if err != nil {
		t.Fatal(err)
	}
	var examples map[string]json.RawMessage
	if err := json.Unmarshal(file, &examples); err != nil {
		t.Fatal(err)
	}
	types := map[string]any{
		"info": &apiInfo{}, "message": &apiMessage{Object: &apiError{}}, "logLine": &apiLogLine{}, "action": &apiAction{},
		"history": &apiHistory{}, "result": &apiResult{}, "problem": &apiProblem{}, "pod": &apiPod{}, "workload": &apiWorkload{},
		"service": &apiService{}, "node": &apiNode{}, "usage": &apiUsage{}, "namespace": &apiNamespace{}, "event": &apiEvent{},
		"ingress": &apiIngress{}, "object": &apiObject{}, "configmaps": &apiConfigMaps{},
	}
	if len(types) != len(examples) {
		t.Fatalf("%d types, %d examples", len(types), len(examples))
	}
	for name, value := range types {
		decoder := json.NewDecoder(bytes.NewReader(examples[name]))
		decoder.DisallowUnknownFields()
		if err := decoder.Decode(value); err != nil {
			t.Errorf("%s: %v", name, err)
			continue
		}
		again, err := json.Marshal(value)
		if err != nil {
			t.Fatal(err)
		}
		var want, got any
		json.Unmarshal(examples[name], &want)
		json.Unmarshal(again, &got)
		if !reflect.DeepEqual(want, got) {
			t.Errorf("%s:\n got %s\nwant %s", name, again, examples[name])
		}
	}
}
