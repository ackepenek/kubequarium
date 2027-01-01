package main

import (
	"context"
	"reflect"
	"sync"

	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/watch"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/tools/cache"
)

type lister[L runtime.Object] interface {
	List(context.Context, metav1.ListOptions) (L, error)
	Watch(context.Context, metav1.ListOptions) (watch.Interface, error)
}

// oneName reads only the object with this name.
type oneName[L runtime.Object] struct {
	lister[L]
	name string
}

func (o oneName[L]) List(ctx context.Context, options metav1.ListOptions) (L, error) {
	options.FieldSelector = "metadata.name=" + o.name
	return o.lister.List(ctx, options)
}

func (o oneName[L]) Watch(ctx context.Context, options metav1.ListOptions) (watch.Interface, error) {
	options.FieldSelector = "metadata.name=" + o.name
	return o.lister.Watch(ctx, options)
}

// watchCluster sends the cluster and all its changes until ctx ends.
// only is the namespace of the flag. Then the names of the others are not read either.
func watchCluster(ctx context.Context, c kubernetes.Interface, ns, only string, send func(any)) {
	var namespaces lister[*corev1.NamespaceList] = c.CoreV1().Namespaces()
	if only != "" {
		namespaces = oneName[*corev1.NamespaceList]{namespaces, only}
	}
	var all sync.WaitGroup
	all.Go(func() { follow(ctx, "namespace", "", namespaces, toNamespace, send) })
	all.Go(func() { follow(ctx, "node", "", c.CoreV1().Nodes(), toNode, send) })
	all.Go(func() { follow(ctx, "service", "", c.CoreV1().Services(ns), toService, send) })
	all.Go(func() { follow(ctx, "ingress", "", c.NetworkingV1().Ingresses(ns), toIngress, send) })
	all.Go(func() { follow(ctx, "event", "", c.CoreV1().Events(ns), toEvent, send) })
	all.Go(func() { follow(ctx, "pod", "", c.CoreV1().Pods(ns), toPod, send) })
	all.Go(func() { follow(ctx, "workload", "Deployment", c.AppsV1().Deployments(ns), fromDeployment, send) })
	all.Go(func() { follow(ctx, "workload", "StatefulSet", c.AppsV1().StatefulSets(ns), fromStatefulSet, send) })
	all.Go(func() { follow(ctx, "workload", "DaemonSet", c.AppsV1().DaemonSets(ns), fromDaemonSet, send) })
	all.Go(func() { follow(ctx, "workload", "Job", c.BatchV1().Jobs(ns), fromJob, send) })
	all.Go(func() { follow(ctx, "workload", "CronJob", c.BatchV1().CronJobs(ns), fromCronJob, send) })
	all.Go(func() { followUsage(ctx, c, ns, send) })
	all.Wait()
}

var emptyWatch = reflect.TypeOf(watch.NewEmptyWatch())

// follow keeps one kind up to date. The informer lists, watches, and tries again after errors.
func follow[T, V any, L runtime.Object](ctx context.Context, kind, source string, api lister[L], view func(*T) V, send func(any)) {
	tell := func(what string, object any) {
		send(apiMessage{Kind: kind, Type: what, Object: object, Source: source})
	}
	var lock sync.Mutex
	var last apiError
	report := func(err error) {
		if ctx.Err() != nil {
			return
		}
		var now apiError
		if err != nil {
			now = explainError(err)
		}
		lock.Lock()
		defer lock.Unlock()
		// The text of a refused list and of a refused watch differ, and both come again and again.
		if now == last || (now.Code == "forbidden" && last.Code == "forbidden") {
			return
		}
		last = now
		if err == nil {
			tell("OK", nil)
		} else {
			tell("ERROR", now)
		}
	}
	reads := &cache.ListWatch{
		ListWithContextFunc: func(ctx context.Context, o metav1.ListOptions) (runtime.Object, error) {
			list, err := api.List(context.WithValue(ctx, tellFailure{}, report), o)
			report(err)
			return list, err
		},
		WatchFuncWithContext: func(ctx context.Context, o metav1.ListOptions) (watch.Interface, error) {
			w, err := api.Watch(context.WithValue(ctx, tellFailure{}, report), o)
			// client-go gives an empty watch and no error after a timeout or a lost connection.
			// Without this, old data would look live.
			if err == nil && reflect.TypeOf(w) == emptyWatch {
				w, err = nil, errNoAnswer
			}
			report(err)
			return w, err
		},
	}
	set := func(object any) {
		send(apiMessage{Kind: kind, Type: "SET", Object: view(object.(*T))})
	}
	informer := cache.NewSharedInformer(reads, any(new(T)).(runtime.Object), 0)
	handler, err := informer.AddEventHandler(cache.ResourceEventHandlerFuncs{
		AddFunc:    set,
		UpdateFunc: func(_, object any) { set(object) },
		DeleteFunc: func(object any) {
			if gone, ok := object.(cache.DeletedFinalStateUnknown); ok {
				object = gone.Obj
			}
			send(apiMessage{Kind: kind, Type: "DELETED", Object: view(object.(*T))})
		},
	})
	if err != nil {
		report(err)
		return
	}
	go func() {
		if cache.WaitForCacheSync(ctx.Done(), handler.HasSynced) {
			tell("SYNCED", nil)
		}
	}()
	informer.RunWithContext(ctx)
}
