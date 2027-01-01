package main

import (
	"context"
	"encoding/json"
	"net/http"
	"slices"
	"strings"

	"sigs.k8s.io/yaml"
)

const (
	hiddenText = "<hidden>"
	// The whole object a second time, with all its values.
	lastAppliedKey = "kubectl.kubernetes.io/last-applied-configuration"
)

// objectResource is every kind that GET /api/object can read. Secret is not here, and allowed in kube.go blocks it too.
var objectResource = map[string]struct{ root, name string }{
	"Pod": {"/api/v1/", "pods"}, "Service": {"/api/v1/", "services"}, "Node": {"/api/v1/", "nodes"}, "ConfigMap": {"/api/v1/", "configmaps"},
	"Deployment": {"/apis/apps/v1/", "deployments"}, "StatefulSet": {"/apis/apps/v1/", "statefulsets"}, "DaemonSet": {"/apis/apps/v1/", "daemonsets"},
	"Job": {"/apis/batch/v1/", "jobs"}, "CronJob": {"/apis/batch/v1/", "cronjobs"}, "Ingress": {"/apis/networking.k8s.io/v1/", "ingresses"},
}

// object answers GET /api/object.
func (k *kube) object(w http.ResponseWriter, r *http.Request) {
	answer, err := k.readObject(r)
	if err != nil {
		sendProblem(w, err)
		return
	}
	sendJSON(w, http.StatusOK, answer)
}

func (k *kube) readObject(r *http.Request) (*apiObject, error) {
	query, err := readQuery(r, []string{"context", "kind", "name"}, []string{"ns", "values"})
	if err != nil {
		return nil, err
	}
	kind, ns, name, values := query.Get("kind"), query.Get("ns"), query.Get("name"), query.Get("values")
	resource, ok := objectResource[kind]
	switch {
	case !ok:
		return nil, invalid("this kind cannot be read")
	case !validPlace(kind, ns, name):
		return nil, invalid("the namespace or the name is not valid")
	case values != "" && values != "1":
		return nil, invalid("values can only be 1")
	}
	if _, ok := k.scope(ns); !ok {
		return nil, &apiProblem{Code: "outside", Message: k.outsideText()}
	}
	// Other users of this computer can open the page too. Passwords are only for the one who sees the terminal.
	if values == "1" && !k.hasKey(r) {
		return nil, &apiProblem{Code: "badkey", Message: "to see values, open the address that the program printed in the terminal"}
	}
	client, err := k.client(query.Get("context"))
	if err != nil {
		return nil, invalid(err.Error())
	}
	path := resource.root
	if ns != "" {
		path += "namespaces/" + ns + "/"
	}
	ctx, stop := context.WithTimeout(r.Context(), readTimeout)
	defer stop()
	raw := object{}
	if err := readRaw(ctx, client, path+resource.name+"/"+name, nil, &raw); err != nil {
		return nil, err
	}
	return toObject(kind, raw, values == "1")
}

// toObject changes raw.
func toObject(kind string, raw object, values bool) (*apiObject, error) {
	metadata, _ := raw["metadata"].(object)
	delete(metadata, "managedFields")
	dropLastApplied(raw)
	h := &hider{}
	if !values {
		h.object(kind, raw)
	}
	text, err := json.Marshal(raw)
	if err != nil {
		return nil, err
	}
	if text, err = yaml.JSONToYAML(text); err != nil {
		return nil, err
	}
	return &apiObject{YAML: string(text), Hidden: h.count, ResourceVersion: textOf(metadata, "resourceVersion")}, nil
}

// dropLastApplied looks at every annotations, because a template has its own.
func dropLastApplied(value any) {
	switch v := value.(type) {
	case object:
		if annotations, ok := v["annotations"].(object); ok {
			delete(annotations, lastAppliedKey)
			if len(annotations) == 0 {
				delete(v, "annotations")
			}
		}
		for _, inner := range v {
			dropLastApplied(inner)
		}
	case []any:
		for _, inner := range v {
			dropLastApplied(inner)
		}
	}
}

// hider replaces values that can be a password, and counts them. It goes by the names of the fields and not
// by their place, so it finds them in init and ephemeral containers and in the template of a CronJob too.
type hider struct {
	count    int
	messages bool // hide "message" too
}

func (h *hider) object(kind string, raw object) {
	if kind == "ConfigMap" {
		h.fields(raw, "data", "binaryData")
	}
	status := raw["status"]
	delete(raw, "status")
	h.walk(raw)
	if status == nil {
		return
	}
	// A message about a container can quote its command, or be the last lines that the app wrote.
	h.messages = !slices.Contains([]string{"Node", "Service", "Ingress"}, kind)
	h.walk(status)
	raw["status"] = status
}

func (h *hider) walk(value any) {
	switch v := value.(type) {
	case []any:
		for _, inner := range v {
			h.walk(inner)
		}
	case object:
		for key, inner := range v {
			h.field(v, key, inner)
		}
	}
}

func (h *hider) field(parent object, key string, value any) {
	list, isList := value.([]any)
	fields, isObject := value.(object)
	switch {
	case key == "annotations" && isObject, (key == "command" || key == "args") && isList:
		h.fields(parent, key)
	case (key == "env" || key == "httpHeaders") && isList:
		for _, item := range list {
			h.allBut(item, "name", "valueFrom")
		}
	case key == "volumes" && isList:
		for _, volume := range list {
			h.volume(volume)
		}
	case key == "httpGet" && isObject:
		if strings.Contains(textOf(fields, "path"), "?") { // for example ?token=
			h.fields(fields, "path")
		}
		h.walk(fields)
	case key == "message" && h.messages:
		h.fields(parent, key)
	default:
		h.walk(value)
	}
}

// plainVolumes have only names, paths and sizes. Every other source can have options with a password,
// for example csi, flexVolume and the address of a gitRepo. So a new source is hidden too.
var plainVolumes = []string{"name", "configMap", "secret", "emptyDir", "hostPath", "persistentVolumeClaim", "projected", "downwardAPI", "nfs", "ephemeral", "image"}

func (h *hider) volume(volume any) {
	fields, _ := volume.(object)
	for source, value := range fields {
		if slices.Contains(plainVolumes, source) {
			h.walk(value)
		} else {
			h.allBut(value, "driver", "fsType", "readOnly")
		}
	}
}

func (h *hider) allBut(value any, keep ...string) {
	fields, _ := value.(object)
	for key := range fields {
		if !slices.Contains(keep, key) {
			h.fields(fields, key)
		}
	}
}

func (h *hider) fields(parent object, keys ...string) {
	for _, key := range keys {
		if value, ok := parent[key]; ok {
			parent[key] = h.hide(value)
		}
	}
}

// hide keeps the shape and the names, so that the page can show where a value is.
func (h *hider) hide(value any) any {
	switch v := value.(type) {
	case nil:
		return nil
	case object:
		for key, inner := range v {
			v[key] = h.hide(inner)
		}
		return v
	case []any:
		for i, inner := range v {
			v[i] = h.hide(inner)
		}
		return v
	}
	h.count++
	return hiddenText
}
