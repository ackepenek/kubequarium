package main

import (
	"cmp"
	"context"
	"net/http"
	"slices"
	"strconv"

	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
)

const maxConfigMaps = 500

type rawConfigMap struct {
	Metadata   metav1.ObjectMeta
	Immutable  bool
	Data       map[string]string
	BinaryData map[string][]byte
}

// configMaps answers GET /api/configmaps.
func (k *kube) configMaps(w http.ResponseWriter, r *http.Request) {
	list, err := k.readConfigMaps(r)
	if err != nil {
		sendProblem(w, err)
		return
	}
	sendJSON(w, http.StatusOK, list)
}

func (k *kube) readConfigMaps(r *http.Request) (*apiConfigMaps, error) {
	query, err := readQuery(r, []string{"context"}, []string{"ns"})
	if err != nil {
		return nil, err
	}
	if ns := query.Get("ns"); ns != "" && !validNames(ns, "any") {
		return nil, invalid("the namespace is not valid")
	}
	ns, ok := k.scope(query.Get("ns"))
	if !ok {
		return nil, &apiProblem{Code: "outside", Message: k.outsideText()}
	}
	client, err := k.client(query.Get("context"))
	if err != nil {
		return nil, invalid(err.Error())
	}
	path := "/api/v1/configmaps"
	if ns != "" {
		path = "/api/v1/namespaces/" + ns + "/configmaps"
	}
	ctx, stop := context.WithTimeout(r.Context(), readTimeout)
	defer stop()
	var list struct {
		Metadata metav1.ListMeta
		Items    []rawConfigMap
	}
	if err := readRaw(ctx, client, path, map[string]string{"limit": strconv.Itoa(maxConfigMaps)}, &list); err != nil {
		return nil, err
	}
	answer := &apiConfigMaps{Items: []apiConfigMap{}, More: list.Metadata.Continue != ""}
	if len(list.Items) > maxConfigMaps { // a server may ignore the limit
		answer.More, list.Items = true, list.Items[:maxConfigMaps]
	}
	for _, item := range list.Items {
		answer.Items = append(answer.Items, toConfigMap(item))
	}
	return answer, nil
}

// toConfigMap keeps the names of the keys and how long the values are, never a value.
func toConfigMap(c rawConfigMap) apiConfigMap {
	v := apiConfigMap{
		ID: c.Metadata.Namespace + "/" + c.Metadata.Name, NS: c.Metadata.Namespace, Name: c.Metadata.Name,
		Created: moment(c.Metadata.CreationTimestamp), Immutable: c.Immutable, Keys: []apiConfigKey{},
	}
	for name, value := range c.Data {
		v.Keys = append(v.Keys, apiConfigKey{Name: name, Bytes: len(value)})
	}
	for name, value := range c.BinaryData {
		v.Keys = append(v.Keys, apiConfigKey{Name: name, Bytes: len(value)})
	}
	slices.SortFunc(v.Keys, func(a, b apiConfigKey) int { return cmp.Compare(a.Name, b.Name) })
	return v
}
