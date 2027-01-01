package main

import (
	"cmp"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	appsv1 "k8s.io/api/apps/v1"
	batchv1 "k8s.io/api/batch/v1"
	corev1 "k8s.io/api/core/v1"
	networkingv1 "k8s.io/api/networking/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
)

// The browser gets these small objects, never the full Kubernetes ones.
// A pod spec can hold passwords in its environment variables.

func toPod(p *corev1.Pod) apiPod {
	v := apiPod{
		ID: p.Namespace + "/" + p.Name, UID: string(p.UID), NS: p.Namespace, Name: p.Name, Node: p.Spec.NodeName, Phase: string(p.Status.Phase),
		RestartPolicy: string(p.Spec.RestartPolicy), Created: moment(p.CreationTimestamp), IP: p.Status.PodIP,
		Labels: filled(p.Labels), Conditions: []apiCondition{}, Containers: []apiContainer{},
	}
	v.Owner, v.OwnerKind = owner(p)
	if len(p.Spec.Containers) > 0 {
		v.Image, v.MemLimitMi = p.Spec.Containers[0].Image, memLimit(p.Spec.Containers[0])
	}
	for _, s := range p.Status.ContainerStatuses {
		v.Restarts += s.RestartCount
	}
	for _, c := range p.Status.Conditions {
		v.Conditions = append(v.Conditions, toCondition(string(c.Type), string(c.Status), c.Reason, c.Message, c.LastTransitionTime))
		if c.Type == corev1.PodReady {
			v.Ready = c.Status == corev1.ConditionTrue
		}
	}
	// From the spec, because a pod without a node has no container statuses.
	for _, c := range p.Spec.InitContainers {
		v.Containers = append(v.Containers, toContainer(c, true, containerStatus(p, c.Name)))
	}
	for _, c := range p.Spec.Containers {
		v.Containers = append(v.Containers, toContainer(c, false, containerStatus(p, c.Name)))
	}
	if p.DeletionTimestamp != nil {
		v.Phase = "Terminating"
		return v
	}
	diagnose(p, &v)
	return v
}

// diagnose looks for the first real problem. It copies what Kubernetes says and does not guess.
func diagnose(p *corev1.Pod, v *apiPod) {
	for _, c := range p.Status.Conditions {
		if c.Type == corev1.PodScheduled && c.Status == corev1.ConditionFalse && c.Reason == corev1.PodReasonUnschedulable {
			v.Reason, v.Message = c.Reason, c.Message
			return
		}
	}
	statuses := append(append([]corev1.ContainerStatus{}, p.Status.InitContainerStatuses...), p.Status.ContainerStatuses...)
	for _, s := range statuses {
		stopped := s.State.Terminated
		if w := s.State.Waiting; w != nil {
			if w.Reason == "" || w.Reason == "ContainerCreating" || w.Reason == "PodInitializing" {
				continue
			}
			v.Reason, v.Message = w.Reason, w.Message
			stopped = s.LastTerminationState.Terminated
		} else if stopped == nil || stopped.ExitCode == 0 {
			continue
		} else {
			v.Reason, v.Message = stopped.Reason, stopped.Message
			if v.Reason == "" {
				v.Reason = "Error"
			}
		}
		if stopped != nil {
			v.ExitCode = &stopped.ExitCode
			if stopped.Reason == "OOMKilled" { // the cause, not "CrashLoopBackOff", which is only the result
				v.Reason = stopped.Reason
			}
		}
		for _, c := range append(append([]corev1.Container{}, p.Spec.InitContainers...), p.Spec.Containers...) {
			if c.Name == s.Name {
				v.Image, v.MemLimitMi = c.Image, memLimit(c)
			}
		}
		return
	}
	if p.Status.Phase == corev1.PodFailed { // for example "Evicted"
		v.Reason, v.Message = p.Status.Reason, p.Status.Message
		if v.Reason == "" {
			v.Reason = "Failed"
		}
	}
	if p.Status.Phase == corev1.PodRunning && !v.Ready {
		v.Reason, v.Message = "Unhealthy", "the pod runs but is not ready"
		for _, c := range v.Conditions {
			if c.Type == string(corev1.PodReady) {
				v.Message, v.NotReadySince = cmp.Or(c.Message, v.Message), c.Since
			}
		}
	}
}

func memLimit(c corev1.Container) int64 { return c.Resources.Limits.Memory().Value() / (1 << 20) }

// owner finds the app of a pod. A ReplicaSet is named "<deployment>-<hash>", and the pod
// carries the same hash as a label, so there is no need to read ReplicaSets.
func owner(p *corev1.Pod) (name, kind string) {
	ref := metav1.GetControllerOf(p)
	if ref == nil {
		return p.Name, "Pod"
	}
	if hash := p.Labels[appsv1.DefaultDeploymentUniqueLabelKey]; ref.Kind == "ReplicaSet" && hash != "" {
		if app, ok := strings.CutSuffix(ref.Name, "-"+hash); ok {
			return app, "Deployment"
		}
	}
	if ref.Kind == "Node" { // a static pod: the kubelet adds the node name
		return strings.TrimSuffix(p.Name, "-"+ref.Name), "Node"
	}
	return ref.Name, ref.Kind
}

// moment is null for a time that is not set.
func moment(t metav1.Time) *time.Time {
	if t.IsZero() {
		return nil
	}
	return &t.Time
}

func number(n *int32, otherwise int32) int32 {
	if n == nil {
		return otherwise
	}
	return *n
}

func isTrue(b *bool) bool { return b != nil && *b }

// A list or a map is never null in the browser.
func filled(m map[string]string) map[string]string {
	if m == nil {
		return map[string]string{}
	}
	return m
}

// containerStatus is empty if Kubernetes did not report one yet.
func containerStatus(p *corev1.Pod, name string) corev1.ContainerStatus {
	for _, list := range [][]corev1.ContainerStatus{p.Status.InitContainerStatuses, p.Status.ContainerStatuses} {
		for _, s := range list {
			if s.Name == name {
				return s
			}
		}
	}
	return corev1.ContainerStatus{}
}

func toContainer(c corev1.Container, init bool, s corev1.ContainerStatus) apiContainer {
	v := apiContainer{
		Name: c.Name, Image: c.Image, Init: init, Ready: s.Ready, State: "waiting", Restarts: s.RestartCount, MemLimitMi: memLimit(c),
		MemRequestMi: c.Resources.Requests.Memory().Value() / (1 << 20), CPULimitM: c.Resources.Limits.Cpu().MilliValue(), CPURequestM: c.Resources.Requests.Cpu().MilliValue(),
	}
	if c.RestartPolicy != nil {
		v.RestartPolicy = string(*c.RestartPolicy)
	}
	if now := s.State.Waiting; now != nil {
		v.Reason, v.Message = now.Reason, now.Message
	}
	if now := s.State.Running; now != nil {
		v.State, v.StartedAt = "running", moment(now.StartedAt)
	}
	if now := s.State.Terminated; now != nil {
		v.State, v.Reason, v.Message, v.StartedAt, v.ExitCode = "terminated", now.Reason, now.Message, moment(now.StartedAt), &now.ExitCode
	}
	if last := s.LastTerminationState.Terminated; last != nil {
		v.LastExitCode, v.LastReason, v.LastFinishedAt = &last.ExitCode, last.Reason, moment(last.FinishedAt)
	}
	return v
}

func toCondition(kind, status, reason, message string, since metav1.Time) apiCondition {
	return apiCondition{Type: kind, Status: status, Reason: reason, Message: message, Since: moment(since)}
}

// newWorkload has what all five kinds have in common.
func newWorkload(kind string, m metav1.ObjectMeta, selector *metav1.LabelSelector, template corev1.PodTemplateSpec) apiWorkload {
	w := apiWorkload{
		ID: kind + "/" + m.Namespace + "/" + m.Name, UID: string(m.UID), Kind: kind, NS: m.Namespace, Name: m.Name,
		Created: moment(m.CreationTimestamp), Generation: m.Generation, Images: []string{}, Selector: map[string]string{}, Conditions: []apiCondition{},
	}
	if selector != nil {
		w.Selector = filled(selector.MatchLabels)
	}
	for _, c := range append(append([]corev1.Container{}, template.Spec.Containers...), template.Spec.InitContainers...) {
		if !slices.Contains(w.Images, c.Image) {
			w.Images = append(w.Images, c.Image)
		}
	}
	return w
}

func fromDeployment(d *appsv1.Deployment) apiWorkload {
	w := newWorkload("Deployment", d.ObjectMeta, d.Spec.Selector, d.Spec.Template)
	w.Desired, w.Ready, w.Updated = number(d.Spec.Replicas, 1), d.Status.ReadyReplicas, d.Status.UpdatedReplicas
	w.Available, w.Replicas = d.Status.AvailableReplicas, d.Status.Replicas
	w.ObservedGeneration, w.Paused, w.Strategy = d.Status.ObservedGeneration, d.Spec.Paused, string(d.Spec.Strategy.Type)
	w.UpdateHash = updateHash(d)
	for _, c := range d.Status.Conditions {
		w.Conditions = append(w.Conditions, toCondition(string(c.Type), string(c.Status), c.Reason, c.Message, c.LastTransitionTime))
	}
	return w
}

// These texts of Kubernetes are not a stable API. If they change, the hash is just not known.
var newReplicaSet = regexp.MustCompile(`^(?:ReplicaSet|Created new replica set|Found new replica set) "([a-z0-9.-]+)-([a-z0-9]+)"`)

// updateHash is the hash of the new pods. Only the condition Progressing names their ReplicaSet.
func updateHash(d *appsv1.Deployment) string {
	if d.Status.ObservedGeneration != d.Generation {
		return ""
	}
	for _, c := range d.Status.Conditions {
		if c.Type != appsv1.DeploymentProgressing {
			continue
		}
		// After a rollback this can still be the text of the rollout before. That one was complete, this one is not.
		// With no pods at all the numbers are equal too, for example in the middle of a Recreate.
		if c.Reason == "NewReplicaSetAvailable" && (d.Status.UpdatedReplicas != d.Status.Replicas || d.Status.Replicas == 0) {
			return ""
		}
		// Kubernetes can cut a long name before it adds the hash.
		if m := newReplicaSet.FindStringSubmatch(c.Message); m != nil && strings.HasPrefix(d.Name, m[1]) {
			return m[2]
		}
	}
	return ""
}

func fromStatefulSet(s *appsv1.StatefulSet) apiWorkload {
	w := newWorkload("StatefulSet", s.ObjectMeta, s.Spec.Selector, s.Spec.Template)
	w.Desired, w.Ready, w.Updated = number(s.Spec.Replicas, 1), s.Status.ReadyReplicas, s.Status.UpdatedReplicas
	w.Available, w.Replicas = s.Status.AvailableReplicas, s.Status.Replicas
	w.ObservedGeneration, w.Strategy, w.UpdateHash = s.Status.ObservedGeneration, string(s.Spec.UpdateStrategy.Type), s.Status.UpdateRevision
	if rolling := s.Spec.UpdateStrategy.RollingUpdate; rolling != nil {
		w.Partition = number(rolling.Partition, 0)
	}
	for _, c := range s.Status.Conditions {
		w.Conditions = append(w.Conditions, toCondition(string(c.Type), string(c.Status), c.Reason, c.Message, c.LastTransitionTime))
	}
	return w
}

func fromDaemonSet(d *appsv1.DaemonSet) apiWorkload {
	w := newWorkload("DaemonSet", d.ObjectMeta, d.Spec.Selector, d.Spec.Template)
	w.Desired, w.Ready, w.Updated = d.Status.DesiredNumberScheduled, d.Status.NumberReady, d.Status.UpdatedNumberScheduled
	w.Available, w.Replicas = d.Status.NumberAvailable, d.Status.CurrentNumberScheduled
	w.ObservedGeneration, w.Strategy = d.Status.ObservedGeneration, string(d.Spec.UpdateStrategy.Type)
	for _, c := range d.Status.Conditions {
		w.Conditions = append(w.Conditions, toCondition(string(c.Type), string(c.Status), c.Reason, c.Message, c.LastTransitionTime))
	}
	return w
}

func fromJob(j *batchv1.Job) apiWorkload {
	w := newWorkload("Job", j.ObjectMeta, j.Spec.Selector, j.Spec.Template)
	w.Desired, w.Ready, w.Suspended = number(j.Spec.Completions, 1), number(j.Status.Ready, 0), isTrue(j.Spec.Suspend)
	w.Active, w.Succeeded, w.Failed = j.Status.Active, j.Status.Succeeded, j.Status.Failed
	if owner := metav1.GetControllerOf(j); owner != nil && owner.Kind == "CronJob" {
		w.Owner = owner.Name
	}
	for _, c := range j.Status.Conditions {
		w.Conditions = append(w.Conditions, toCondition(string(c.Type), string(c.Status), c.Reason, c.Message, c.LastTransitionTime))
	}
	return w
}

func fromCronJob(c *batchv1.CronJob) apiWorkload {
	w := newWorkload("CronJob", c.ObjectMeta, nil, c.Spec.JobTemplate.Spec.Template)
	w.Schedule, w.Suspended, w.Active = c.Spec.Schedule, isTrue(c.Spec.Suspend), int32(len(c.Status.Active))
	if c.Status.LastScheduleTime != nil {
		w.LastRun = moment(*c.Status.LastScheduleTime)
	}
	return w
}

func toService(s *corev1.Service) apiService {
	v := apiService{
		ID: s.Namespace + "/" + s.Name, NS: s.Namespace, Name: s.Name, Created: moment(s.CreationTimestamp), Type: string(s.Spec.Type),
		ClusterIP: s.Spec.ClusterIP, External: append([]string{}, s.Spec.ExternalIPs...), Selector: filled(s.Spec.Selector), Ports: []apiPort{},
		NotReadyToo: s.Spec.PublishNotReadyAddresses,
	}
	for _, in := range s.Status.LoadBalancer.Ingress {
		v.External = append(v.External, cmp.Or(in.IP, in.Hostname))
	}
	if s.Spec.ExternalName != "" {
		v.External = append(v.External, s.Spec.ExternalName)
	}
	for _, p := range s.Spec.Ports {
		v.Ports = append(v.Ports, apiPort{Name: p.Name, Port: p.Port, Target: p.TargetPort.String(), NodePort: p.NodePort, Protocol: string(p.Protocol)})
	}
	return v
}

// toIngress leaves out the annotations and the names of the Secrets.
func toIngress(i *networkingv1.Ingress) apiIngress {
	v := apiIngress{
		ID: i.Namespace + "/" + i.Name, NS: i.Namespace, Name: i.Name, Created: moment(i.CreationTimestamp),
		Address: []string{}, TLS: []apiIngressTLS{}, Rules: []apiIngressRule{},
	}
	if i.Spec.IngressClassName != nil {
		v.Class = *i.Spec.IngressClassName
	}
	for _, in := range i.Status.LoadBalancer.Ingress {
		v.Address = append(v.Address, cmp.Or(in.IP, in.Hostname))
	}
	for _, t := range i.Spec.TLS {
		v.TLS = append(v.TLS, apiIngressTLS{Hosts: append([]string{}, t.Hosts...)})
	}
	for _, rule := range i.Spec.Rules {
		if rule.HTTP == nil { // everything for this host goes to the default backend
			v.Rules = append(v.Rules, toFallback(rule.Host, i.Spec.DefaultBackend)...)
			continue
		}
		for _, p := range rule.HTTP.Paths {
			entry := toRule(rule.Host, p.Backend)
			entry.Path = p.Path
			if p.PathType != nil {
				entry.PathType = string(*p.PathType)
			}
			v.Rules = append(v.Rules, entry)
		}
	}
	v.Rules = append(v.Rules, toFallback("", i.Spec.DefaultBackend)...)
	return v
}

// toFallback is empty if there is no default backend.
func toFallback(host string, backend *networkingv1.IngressBackend) []apiIngressRule {
	if backend == nil {
		return nil
	}
	entry := toRule(host, *backend)
	entry.Fallback = true
	return []apiIngressRule{entry}
}

func toRule(host string, backend networkingv1.IngressBackend) apiIngressRule {
	entry := apiIngressRule{Host: host, Resource: backend.Service == nil}
	if s := backend.Service; s != nil {
		entry.Service, entry.Port = s.Name, s.Port.Name
		if s.Port.Number != 0 {
			entry.Port = strconv.Itoa(int(s.Port.Number))
		}
	}
	return entry
}

func toNode(n *corev1.Node) apiNode {
	v := apiNode{
		ID: n.Name, Name: n.Name, Created: moment(n.CreationTimestamp), Unschedulable: n.Spec.Unschedulable,
		Version: n.Status.NodeInfo.KubeletVersion, CPU: n.Status.Capacity.Cpu().Value(), MemoryMi: n.Status.Capacity.Memory().Value() / (1 << 20),
		MaxPods: n.Status.Capacity.Pods().Value(), Conditions: []apiCondition{},
	}
	for _, c := range n.Status.Conditions {
		v.Conditions = append(v.Conditions, toCondition(string(c.Type), string(c.Status), c.Reason, c.Message, c.LastTransitionTime))
		if c.Type == corev1.NodeReady {
			v.Ready = c.Status == corev1.ConditionTrue
		}
	}
	return v
}

func toNamespace(n *corev1.Namespace) apiNamespace {
	return apiNamespace{ID: n.Name, Name: n.Name, Phase: string(n.Status.Phase)}
}

func toEvent(e *corev1.Event) apiEvent {
	v := apiEvent{
		ID: e.Namespace + "/" + e.Name, Warning: e.Type == corev1.EventTypeWarning, Reason: e.Reason, Message: e.Message,
		Count: max(e.Count, 1), NS: e.InvolvedObject.Namespace, Kind: e.InvolvedObject.Kind, Name: e.InvolvedObject.Name,
	}
	for _, t := range []time.Time{e.CreationTimestamp.Time, e.EventTime.Time, e.FirstTimestamp.Time, e.LastTimestamp.Time} {
		if t.After(v.Time) {
			v.Time = t
		}
	}
	if e.Series != nil {
		v.Count = max(v.Count, e.Series.Count)
		if e.Series.LastObservedTime.After(v.Time) {
			v.Time = e.Series.LastObservedTime.Time
		}
	}
	return v
}
