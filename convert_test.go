package main

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"
	"time"

	appsv1 "k8s.io/api/apps/v1"
	batchv1 "k8s.io/api/batch/v1"
	corev1 "k8s.io/api/core/v1"
	networkingv1 "k8s.io/api/networking/v1"
	"k8s.io/apimachinery/pkg/api/resource"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/util/intstr"
)

func testPod(change func(*corev1.Pod)) *corev1.Pod {
	yes := true
	p := &corev1.Pod{
		ObjectMeta: metav1.ObjectMeta{Namespace: "shop", Name: "web-abc-1", Labels: map[string]string{"pod-template-hash": "abc"},
			OwnerReferences: []metav1.OwnerReference{{Kind: "ReplicaSet", Name: "web-abc", Controller: &yes}}},
		Spec: corev1.PodSpec{NodeName: "n1", Containers: []corev1.Container{{Name: "app", Image: "web:1",
			Resources: corev1.ResourceRequirements{Limits: corev1.ResourceList{"memory": resource.MustParse("64Mi")}}}}},
		Status: corev1.PodStatus{Phase: corev1.PodRunning, Conditions: []corev1.PodCondition{{Type: corev1.PodReady, Status: corev1.ConditionFalse}}},
	}
	change(p)
	return p
}

func TestPodProblems(t *testing.T) {
	container := func(s corev1.ContainerStatus) func(*corev1.Pod) {
		s.Name = "app"
		return func(p *corev1.Pod) { p.Status.ContainerStatuses = []corev1.ContainerStatus{s} }
	}
	waiting := func(reason string) corev1.ContainerState {
		return corev1.ContainerState{Waiting: &corev1.ContainerStateWaiting{Reason: reason}}
	}
	stopped := func(reason string, code int32) corev1.ContainerState {
		return corev1.ContainerState{Terminated: &corev1.ContainerStateTerminated{Reason: reason, ExitCode: code}}
	}
	for name, c := range map[string]struct {
		change        func(*corev1.Pod)
		phase, reason string
		exit          int32
	}{
		"healthy":    {func(p *corev1.Pod) { p.Status.Conditions[0].Status = corev1.ConditionTrue }, "Running", "", 0},
		"not ready":  {func(p *corev1.Pod) {}, "Running", "Unhealthy", 0},
		"crash loop": {container(corev1.ContainerStatus{State: waiting("CrashLoopBackOff"), LastTerminationState: stopped("Error", 3)}), "Running", "CrashLoopBackOff", 3},
		"memory":     {container(corev1.ContainerStatus{State: waiting("CrashLoopBackOff"), LastTerminationState: stopped("OOMKilled", 137)}), "Running", "OOMKilled", 137},
		"just died":  {container(corev1.ContainerStatus{State: stopped("Error", 1)}), "Running", "Error", 1},
		"starting": {func(p *corev1.Pod) {
			p.Status.Phase = corev1.PodPending
			container(corev1.ContainerStatus{State: waiting("ContainerCreating")})(p)
		}, "Pending", "", 0},
		"no room": {func(p *corev1.Pod) {
			p.Status = corev1.PodStatus{Phase: corev1.PodPending, Conditions: []corev1.PodCondition{{Type: corev1.PodScheduled, Status: corev1.ConditionFalse, Reason: "Unschedulable"}}}
		}, "Pending", "Unschedulable", 0},
		"evicted": {func(p *corev1.Pod) { p.Status = corev1.PodStatus{Phase: corev1.PodFailed, Reason: "Evicted"} }, "Failed", "Evicted", 0},
		"leaving": {func(p *corev1.Pod) { p.DeletionTimestamp = &metav1.Time{Time: time.Now()} }, "Terminating", "", 0},
	} {
		v := toPod(testPod(c.change))
		exit := int32(0)
		if v.ExitCode != nil {
			exit = *v.ExitCode
		}
		if v.Phase != c.phase || v.Reason != c.reason || exit != c.exit {
			t.Errorf("%s: got %s %q %d", name, v.Phase, v.Reason, exit)
		}
		if v.Owner != "web" || v.OwnerKind != "Deployment" || v.MemLimitMi != 64 {
			t.Errorf("%s: owner %s %s, memory %d", name, v.OwnerKind, v.Owner, v.MemLimitMi)
		}
	}
}

func same(t *testing.T, name string, got, want any) {
	t.Helper()
	if !reflect.DeepEqual(got, want) {
		g, _ := json.Marshal(got)
		w, _ := json.Marshal(want)
		t.Errorf("%s:\n got %s\nwant %s", name, g, w)
	}
}

func pointer[T any](v T) *T { return &v }

var (
	noon     = metav1.Date(2026, 1, 2, 12, 0, 0, 0, time.UTC)
	template = corev1.PodTemplateSpec{Spec: corev1.PodSpec{
		Containers:     []corev1.Container{{Image: "web:1", Env: []corev1.EnvVar{{Value: "hidden"}}}, {Image: "web:1"}},
		InitContainers: []corev1.Container{{Image: "setup:1"}},
	}}
	selector = &metav1.LabelSelector{MatchLabels: map[string]string{"app": "web"}}
	about    = metav1.ObjectMeta{Namespace: "shop", Name: "web", UID: "u1", Generation: 4, CreationTimestamp: noon, Annotations: map[string]string{"x": "hidden"}}
)

func TestToPod(t *testing.T) {
	always := corev1.ContainerRestartPolicyAlways
	p := toPod(testPod(func(p *corev1.Pod) {
		p.UID, p.CreationTimestamp, p.Status.PodIP, p.Spec.RestartPolicy = "u1", noon, "10.1.0.7", corev1.RestartPolicyAlways
		p.Spec.InitContainers = []corev1.Container{{Name: "proxy", Image: "proxy:1", RestartPolicy: &always}}
		p.Status.InitContainerStatuses = []corev1.ContainerStatus{{Name: "proxy", Ready: true, State: corev1.ContainerState{Running: &corev1.ContainerStateRunning{StartedAt: noon}}}}
		p.Status.ContainerStatuses = []corev1.ContainerStatus{{Name: "app", RestartCount: 3,
			State:                corev1.ContainerState{Waiting: &corev1.ContainerStateWaiting{Reason: "CrashLoopBackOff", Message: "back-off"}},
			LastTerminationState: corev1.ContainerState{Terminated: &corev1.ContainerStateTerminated{Reason: "Completed", FinishedAt: noon}}}}
	}))
	same(t, "containers", p.Containers, []apiContainer{
		{Name: "proxy", Image: "proxy:1", Init: true, Ready: true, RestartPolicy: "Always", State: "running", StartedAt: &noon.Time},
		{Name: "app", Image: "web:1", State: "waiting", Reason: "CrashLoopBackOff", Message: "back-off", Restarts: 3, MemLimitMi: 64,
			LastExitCode: pointer(int32(0)), LastReason: "Completed", LastFinishedAt: &noon.Time},
	})
	if p.UID != "u1" || p.IP != "10.1.0.7" || p.RestartPolicy != "Always" || p.Restarts != 3 || !p.Created.Equal(noon.Time) || p.Labels["pod-template-hash"] != "abc" || p.Conditions[0].Type != "Ready" {
		t.Errorf("got %+v", p)
	}

	// Without a node there is no status, but the containers are known.
	p = toPod(testPod(func(p *corev1.Pod) { p.Status = corev1.PodStatus{Phase: corev1.PodPending}; p.Labels = nil }))
	same(t, "no status", p.Containers, []apiContainer{{Name: "app", Image: "web:1", State: "waiting", MemLimitMi: 64}})

	finished := toPod(testPod(func(p *corev1.Pod) { p.Status.Phase = corev1.PodSucceeded }))
	if finished.Phase != "Succeeded" {
		t.Errorf("a finished pod has the phase %s", finished.Phase)
	}
}

// Empty objects must have empty lists and maps, not null.
func TestNoNullLists(t *testing.T) {
	for _, object := range []any{toPod(&corev1.Pod{}), toService(&corev1.Service{}), toNode(&corev1.Node{}), fromDeployment(&appsv1.Deployment{}),
		fromStatefulSet(&appsv1.StatefulSet{}), fromDaemonSet(&appsv1.DaemonSet{}), fromJob(&batchv1.Job{}), fromCronJob(&batchv1.CronJob{})} {
		for i, v := 0, reflect.ValueOf(object); i < v.NumField(); i++ {
			if f := v.Field(i); (f.Kind() == reflect.Slice || f.Kind() == reflect.Map) && f.IsNil() {
				t.Errorf("%T.%s is null", object, v.Type().Field(i).Name)
			}
		}
	}
}

func TestWorkloads(t *testing.T) {
	want := func(kind string, change func(*apiWorkload)) apiWorkload {
		w := apiWorkload{ID: kind + "/shop/web", UID: "u1", Kind: kind, NS: "shop", Name: "web", Created: &noon.Time, Generation: 4,
			Images: []string{"web:1", "setup:1"}, Selector: map[string]string{"app": "web"}, Conditions: []apiCondition{}}
		change(&w)
		return w
	}
	same(t, "Deployment", fromDeployment(&appsv1.Deployment{ObjectMeta: about,
		Spec: appsv1.DeploymentSpec{Replicas: pointer(int32(5)), Selector: selector, Template: template, Paused: true, Strategy: appsv1.DeploymentStrategy{Type: "Recreate"}},
		Status: appsv1.DeploymentStatus{ObservedGeneration: 3, Replicas: 4, UpdatedReplicas: 3, ReadyReplicas: 2, AvailableReplicas: 1,
			Conditions: []appsv1.DeploymentCondition{{Type: "Progressing", Status: "False", Reason: "R", Message: "M", LastTransitionTime: noon}}},
	}), want("Deployment", func(w *apiWorkload) {
		w.Desired, w.Replicas, w.Updated, w.Ready, w.Available, w.ObservedGeneration, w.Paused, w.Strategy = 5, 4, 3, 2, 1, 3, true, "Recreate"
		w.Conditions = []apiCondition{{Type: "Progressing", Status: "False", Reason: "R", Message: "M", Since: &noon.Time}}
	}))
	same(t, "StatefulSet", fromStatefulSet(&appsv1.StatefulSet{ObjectMeta: about,
		Spec: appsv1.StatefulSetSpec{Selector: selector, Template: template,
			UpdateStrategy: appsv1.StatefulSetUpdateStrategy{Type: "RollingUpdate", RollingUpdate: &appsv1.RollingUpdateStatefulSetStrategy{Partition: pointer(int32(2))}}},
		Status: appsv1.StatefulSetStatus{ObservedGeneration: 4, Replicas: 4, UpdatedReplicas: 3, ReadyReplicas: 2, AvailableReplicas: 1},
	}), want("StatefulSet", func(w *apiWorkload) {
		w.Desired, w.Replicas, w.Updated, w.Ready, w.Available, w.ObservedGeneration, w.Partition, w.Strategy = 1, 4, 3, 2, 1, 4, 2, "RollingUpdate"
	}))
	same(t, "DaemonSet", fromDaemonSet(&appsv1.DaemonSet{ObjectMeta: about,
		Spec:   appsv1.DaemonSetSpec{Selector: selector, Template: template, UpdateStrategy: appsv1.DaemonSetUpdateStrategy{Type: "OnDelete"}},
		Status: appsv1.DaemonSetStatus{ObservedGeneration: 4, DesiredNumberScheduled: 5, CurrentNumberScheduled: 4, UpdatedNumberScheduled: 3, NumberReady: 2, NumberAvailable: 1},
	}), want("DaemonSet", func(w *apiWorkload) {
		w.Desired, w.Replicas, w.Updated, w.Ready, w.Available, w.ObservedGeneration, w.Strategy = 5, 4, 3, 2, 1, 4, "OnDelete"
	}))
	job := about
	job.OwnerReferences = []metav1.OwnerReference{{Kind: "CronJob", Name: "nightly", Controller: pointer(true)}}
	same(t, "Job", fromJob(&batchv1.Job{ObjectMeta: job, Spec: batchv1.JobSpec{Completions: pointer(int32(3)), Selector: selector, Template: template, Suspend: pointer(true)},
		Status: batchv1.JobStatus{Active: 1, Succeeded: 2, Failed: 4, Ready: pointer(int32(1))},
	}), want("Job", func(w *apiWorkload) {
		w.Desired, w.Active, w.Succeeded, w.Failed, w.Ready, w.Suspended, w.Owner = 3, 1, 2, 4, 1, true, "nightly"
	}))
	same(t, "CronJob", fromCronJob(&batchv1.CronJob{ObjectMeta: about, Spec: batchv1.CronJobSpec{Schedule: "0 2 * * *", JobTemplate: batchv1.JobTemplateSpec{Spec: batchv1.JobSpec{Template: template}}},
		Status: batchv1.CronJobStatus{LastScheduleTime: &noon, Active: []corev1.ObjectReference{{}, {}}},
	}), want("CronJob", func(w *apiWorkload) {
		w.Schedule, w.LastRun, w.Active, w.Selector = "0 2 * * *", &noon.Time, 2, map[string]string{}
	}))
	if text, _ := json.Marshal(fromDeployment(&appsv1.Deployment{ObjectMeta: about, Spec: appsv1.DeploymentSpec{Template: template}})); strings.Contains(string(text), "hidden") {
		t.Errorf("a secret is in %s", text)
	}
}

func TestUpdateHash(t *testing.T) {
	if got := fromStatefulSet(&appsv1.StatefulSet{Status: appsv1.StatefulSetStatus{UpdateRevision: "db-5d4f"}}).UpdateHash; got != "db-5d4f" {
		t.Errorf("StatefulSet: %q", got)
	}
	for _, c := range []struct {
		reason, message   string
		observed          int64
		replicas, updated int32
		want              string
	}{
		{"NewReplicaSetCreated", `Created new replica set "web-api-7c9f"`, 4, 3, 0, "7c9f"},
		{"FoundNewReplicaSet", `Found new replica set "web-api-7c9f"`, 4, 3, 0, "7c9f"},
		{"ReplicaSetUpdated", `ReplicaSet "web-api-7c9f" is progressing.`, 4, 4, 1, "7c9f"},
		{"NewReplicaSetAvailable", `ReplicaSet "web-api-7c9f" has successfully progressed.`, 4, 3, 3, "7c9f"},
		{"ProgressDeadlineExceeded", `ReplicaSet "web-api-7c9f" has timed out progressing.`, 4, 4, 1, "7c9f"},
		{"ReplicaSetUpdated", `ReplicaSet "web-7c9f" is progressing.`, 4, 4, 1, "7c9f"},                   // a name that was cut
		{"NewReplicaSetAvailable", `ReplicaSet "web-api-7c9f" has successfully progressed.`, 4, 3, 0, ""}, // still the old text
		{"NewReplicaSetAvailable", `ReplicaSet "web-api-7c9f" has successfully progressed.`, 4, 0, 0, ""}, // the same, in the middle of a Recreate
		{"ReplicaSetUpdated", `ReplicaSet "web-api-7c9f" is progressing.`, 3, 4, 1, ""},
		{"ReplicaSetUpdated", `ReplicaSet "other-7c9f" is progressing.`, 4, 4, 1, ""},
		{"ReplicaSetCreateError", `Failed to create new replica set "web-api-7c9f": no`, 4, 3, 0, ""},
		{"DeploymentPaused", "Deployment is paused", 4, 3, 3, ""},
	} {
		d := &appsv1.Deployment{ObjectMeta: metav1.ObjectMeta{Name: "web-api", Generation: 4}, Status: appsv1.DeploymentStatus{ObservedGeneration: c.observed,
			Replicas: c.replicas, UpdatedReplicas: c.updated, Conditions: []appsv1.DeploymentCondition{{Type: "Available"}, {Type: "Progressing", Reason: c.reason, Message: c.message}}}}
		if got := fromDeployment(d).UpdateHash; got != c.want {
			t.Errorf("%s, observed %d: got %q, want %q", c.message, c.observed, got, c.want)
		}
	}
}

func TestToServiceAndNode(t *testing.T) {
	same(t, "service", toService(&corev1.Service{ObjectMeta: about,
		Spec: corev1.ServiceSpec{Type: "LoadBalancer", ClusterIP: "10.96.0.1", ExternalIPs: []string{"1.1.1.1"}, Selector: map[string]string{"app": "web"},
			Ports: []corev1.ServicePort{{Name: "http", Port: 80, TargetPort: intstr.FromString("web"), NodePort: 30080, Protocol: "TCP"}}},
		Status: corev1.ServiceStatus{LoadBalancer: corev1.LoadBalancerStatus{Ingress: []corev1.LoadBalancerIngress{{IP: "2.2.2.2"}, {Hostname: "lb.example"}}}},
	}), apiService{ID: "shop/web", NS: "shop", Name: "web", Created: &noon.Time, Type: "LoadBalancer", ClusterIP: "10.96.0.1", External: []string{"1.1.1.1", "2.2.2.2", "lb.example"},
		Selector: map[string]string{"app": "web"}, Ports: []apiPort{{Name: "http", Port: 80, Target: "web", NodePort: 30080, Protocol: "TCP"}}})

	same(t, "node", toNode(&corev1.Node{ObjectMeta: metav1.ObjectMeta{Name: "n1"}, Spec: corev1.NodeSpec{Unschedulable: true},
		Status: corev1.NodeStatus{NodeInfo: corev1.NodeSystemInfo{KubeletVersion: "v1.34.0"}, Conditions: []corev1.NodeCondition{{Type: "Ready", Status: "True"}},
			Capacity: corev1.ResourceList{"cpu": resource.MustParse("8"), "memory": resource.MustParse("32Gi"), "pods": resource.MustParse("110")}},
	}), apiNode{ID: "n1", Name: "n1", Ready: true, Unschedulable: true, Version: "v1.34.0", CPU: 8, MemoryMi: 32768, MaxPods: 110, Conditions: []apiCondition{{Type: "Ready", Status: "True"}}})
}

func TestIngress(t *testing.T) {
	class, prefix := "nginx", networkingv1.PathTypePrefix
	service := func(name, port string, number int32) networkingv1.IngressBackend {
		return networkingv1.IngressBackend{Service: &networkingv1.IngressServiceBackend{Name: name, Port: networkingv1.ServiceBackendPort{Name: port, Number: number}}}
	}
	standard := service("web", "", 80)
	paths := networkingv1.IngressRuleValue{HTTP: &networkingv1.HTTPIngressRuleValue{Paths: []networkingv1.HTTPIngressPath{
		{Path: "/", PathType: &prefix, Backend: service("web", "http", 0)},
		{Path: "/files", Backend: networkingv1.IngressBackend{Resource: &corev1.TypedLocalObjectReference{Kind: "Bucket", Name: "hidden-bucket"}}}}}}
	i := &networkingv1.Ingress{
		ObjectMeta: metav1.ObjectMeta{Namespace: "shop", Name: "web", Annotations: map[string]string{"auth": "hidden-annotation"}},
		Spec: networkingv1.IngressSpec{IngressClassName: &class, DefaultBackend: &standard, TLS: []networkingv1.IngressTLS{{Hosts: []string{"a.example"}, SecretName: "hidden-secret"}, {}},
			Rules: []networkingv1.IngressRule{{Host: "a.example", IngressRuleValue: paths}, {Host: "b.example"}}},
		Status: networkingv1.IngressStatus{LoadBalancer: networkingv1.IngressLoadBalancerStatus{Ingress: []networkingv1.IngressLoadBalancerIngress{{IP: "192.0.2.1"}, {Hostname: "lb.example"}}}},
	}
	want := apiIngress{ID: "shop/web", NS: "shop", Name: "web", Class: "nginx", Address: []string{"192.0.2.1", "lb.example"},
		TLS: []apiIngressTLS{{Hosts: []string{"a.example"}}, {Hosts: []string{}}}, Rules: []apiIngressRule{
			{Host: "a.example", Path: "/", PathType: "Prefix", Service: "web", Port: "http"},
			{Host: "a.example", Path: "/files", Resource: true},
			{Host: "b.example", Service: "web", Port: "80", Fallback: true},
			{Service: "web", Port: "80", Fallback: true}}}
	got := toIngress(i)
	if !reflect.DeepEqual(got, want) {
		t.Errorf("\n got %+v\nwant %+v", got, want)
	}
	if text, _ := json.Marshal(got); strings.Contains(string(text), "hidden") {
		t.Errorf("a secret is in %s", text)
	}
	i.Spec.DefaultBackend = nil // then b.example goes nowhere
	if got := toIngress(i).Rules; len(got) != 2 {
		t.Errorf("without a default backend: %+v", got)
	}
	if text, _ := json.Marshal(toIngress(&networkingv1.Ingress{})); strings.Contains(string(text), "[") && !strings.Contains(string(text), `"address":[],"tls":[],"rules":[]`) {
		t.Errorf("an empty one: %s", text)
	}
}

func TestServiceWithPodsThatAreNotReady(t *testing.T) {
	if !toService(&corev1.Service{Spec: corev1.ServiceSpec{PublishNotReadyAddresses: true}}).NotReadyToo || toService(&corev1.Service{}).NotReadyToo {
		t.Error("notReadyToo is wrong")
	}
}
