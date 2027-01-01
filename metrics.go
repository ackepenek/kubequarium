package main

import (
	"context"
	"encoding/json"
	"time"

	apierrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/api/resource"
	"k8s.io/client-go/kubernetes"
)

// Metrics Server measures about every 15 seconds, and it has no watch.
const (
	usageEvery  = 15 * time.Second
	usageAnswer = 10 * time.Second
)

const metricsAPI = "/apis/metrics.k8s.io/v1beta1/"

// podMetrics and nodeMetrics are the parts we need of the lists of Metrics Server.
type podMetrics struct {
	Items []struct {
		Metadata   struct{ Name, Namespace string }
		Containers []struct {
			Name  string
			Usage usageValues
		}
	}
}

type nodeMetrics struct {
	Items []struct {
		Metadata struct{ Name string }
		Usage    usageValues
	}
}

type usageValues struct{ CPU, Memory resource.Quantity }

func (u usageValues) view() apiUse {
	return apiUse{CPUm: u.CPU.MilliValue(), MemMi: u.Memory.Value() / (1 << 20)}
}

// followUsage sends what pods and nodes use now, again and again, until ctx ends.
// A cluster without Metrics Server is normal, so an error here is no error of the connection.
func followUsage(ctx context.Context, c kubernetes.Interface, ns string, send func(any)) {
	tick := time.NewTicker(usageEvery)
	defer tick.Stop()
	for {
		usage := readUsage(ctx, c, ns)
		if ctx.Err() != nil {
			return
		}
		send(apiMessage{Kind: "usage", Type: "SET", Object: usage})
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}

func readUsage(ctx context.Context, c kubernetes.Interface, ns string) apiUsage {
	usage := apiUsage{Pods: map[string]map[string]apiUse{}, Nodes: map[string]apiUse{}}
	path := "pods"
	if ns != "" {
		path = "namespaces/" + ns + "/pods"
	}
	var pods podMetrics
	if err := readMetrics(ctx, c, path, &pods); err != nil {
		usage.Error = usageError(err)
	}
	for _, p := range pods.Items {
		containers := map[string]apiUse{}
		for _, container := range p.Containers {
			containers[container.Name] = container.Usage.view()
		}
		usage.Pods[p.Metadata.Namespace+"/"+p.Metadata.Name] = containers
	}
	// Some users may read the pods of a namespace, but no nodes. Then the ships have no load.
	var nodes nodeMetrics
	if err := readMetrics(ctx, c, "nodes", &nodes); err != nil {
		return usage
	}
	for _, n := range nodes.Items {
		usage.Nodes[n.Metadata.Name] = n.Usage.view()
	}
	return usage
}

func readMetrics(ctx context.Context, c kubernetes.Interface, path string, into any) error {
	ctx, stop := context.WithTimeout(ctx, usageAnswer)
	defer stop()
	data, err := c.CoreV1().RESTClient().Get().AbsPath(metricsAPI+path).SetHeader("Accept", "application/json").DoRaw(ctx)
	if err != nil {
		return err
	}
	return json.Unmarshal(data, into)
}

func usageError(err error) *apiError {
	e := explainError(err)
	if apierrors.IsNotFound(err) { // nobody serves this API
		e.Code = "missing"
	}
	return &e
}
