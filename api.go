package main

import "time"

// The JSON between this program and the browser (docs/design.md, 9.4).
// test/web/contract.json has one full example of each type. Tests on both sides use it.
//
// Rules: a time is RFC 3339 or null. A list or a map is never null, so make it before you send it.
// A number that a kind does not have is 0.

// GET /api/info
type apiInfo struct {
	Namespace     string       `json:"namespace"` // from the flag, "" for all
	Contexts      []apiContext `json:"contexts"`
	Kubeconfig    []string     `json:"kubeconfig"`    // absolute paths
	PathSeparator string       `json:"pathSeparator"` // between these paths in $KUBECONFIG
	Error         *apiProblem  `json:"error"`         // code "kubeconfig", or null
}

type apiContext struct {
	Name     string `json:"name"`
	Cluster  string `json:"cluster"`
	Current  bool   `json:"current"`
	Writable bool   `json:"writable"`
}

// GET /api/watch sends apiMessage as server-sent events.
type apiMessage struct {
	Kind   string `json:"kind"`             // namespace node workload service ingress event pod usage, or cluster
	Type   string `json:"type"`             // SET DELETED SYNCED OK ERROR
	Object any    `json:"object,omitempty"` // SET, DELETED: one of the objects below. ERROR: apiError
	Source string `json:"source,omitempty"` // only SYNCED, OK and ERROR of "workload": Deployment StatefulSet DaemonSet Job CronJob
}

type apiError struct {
	Code string `json:"code"` // forbidden unauthorized unreachable outside other
	Text string `json:"text"`
}

// GET /api/log sends apiLogLine as server-sent events.
type apiLogLine struct {
	Container string     `json:"container"`      // "" if the line is about the whole pod
	Time      *time.Time `json:"time,omitempty"` // of the line
	Line      *string    `json:"line,omitempty"` // a pointer, because a container can write an empty line
	Note      string     `json:"note,omitempty"`
	Code      string     `json:"code,omitempty"` // forbidden outside notstarted gone other
	End       *apiLogEnd `json:"end,omitempty"`
}

type apiLogEnd struct {
	ExitCode *int32 `json:"exitCode"` // null if it is not known
}

// POST /api/action takes apiAction and answers with apiResult or apiProblem.
type apiAction struct {
	Verb     string `json:"verb"` // scale restart delete rollback pause resume evict cordon uncordon
	Kind     string `json:"kind"` // Deployment StatefulSet DaemonSet Pod Node
	NS       string `json:"ns"`   // "" for a Node
	Name     string `json:"name"`
	Replicas *int32 `json:"replicas,omitempty"` // only scale, and needed there: 0 is a real value
	UID      string `json:"uid,omitempty"`      // only delete, evict, cordon, uncordon and rollback, and needed there

	Revision   int64 `json:"revision,omitempty"`   // only rollback, and needed there
	Generation int64 `json:"generation,omitempty"` // the same: what the user saw
}

// GET /api/history answers with apiHistory or apiProblem (docs/design-rollout.md).
type apiHistory struct {
	UID        string        `json:"uid"` // of the workload, as generation
	Generation int64         `json:"generation"`
	More       bool          `json:"more"` // older ones are not in the list
	Revisions  []apiRevision `json:"revisions"`
}

type apiRevision struct {
	Revision int64       `json:"revision"`
	Name     string      `json:"name"` // of the ReplicaSet or ControllerRevision
	Hash     string      `json:"hash"` // as in the label of its pods
	Created  *time.Time  `json:"created"`
	Current  bool        `json:"current"`
	Cause    string      `json:"cause"` // kubernetes.io/change-cause
	Images   []string    `json:"images"`
	Changes  []apiChange `json:"changes"` // since the revision before
	Undo     []apiChange `json:"undo"`    // what a rollback to it would change now
}

// apiChange has names only. From and To are filled for image and resources, never for another one.
type apiChange struct {
	What      string `json:"what"` // image env command args resources ports probe volume label annotation restart container other
	Op        string `json:"op"`   // added removed changed
	Container string `json:"container"`
	Name      string `json:"name"`
	From      string `json:"from"`
	To        string `json:"to"`
}

// GET /api/object answers with apiObject or apiProblem (docs/design-manage.md, 3).
type apiObject struct {
	YAML            string `json:"yaml"`
	Hidden          int    `json:"hidden"` // how many values are "<hidden>" in it. Always 0 with values=1
	ResourceVersion string `json:"resourceVersion"`
}

// GET /api/configmaps answers with apiConfigMaps or apiProblem.
type apiConfigMaps struct {
	Items []apiConfigMap `json:"items"`
	More  bool           `json:"more"` // there are others that are not in the list
}

type apiConfigMap struct {
	ID        string         `json:"id"` // NS/NAME
	NS        string         `json:"ns"`
	Name      string         `json:"name"`
	Created   *time.Time     `json:"created"`
	Immutable bool           `json:"immutable"`
	Keys      []apiConfigKey `json:"keys"` // sorted by name
}

type apiConfigKey struct {
	Name  string `json:"name"`
	Bytes int    `json:"bytes"` // of the value
}

type apiResult struct {
	OK         bool   `json:"ok"`
	Generation *int64 `json:"generation"` // null for a pod, a node, or if it is not known
}

type apiProblem struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

// The objects. Never add environment values, commands, arguments, annotations or volumes.

type apiPod struct {
	ID            string            `json:"id"` // NS/NAME
	UID           string            `json:"uid"`
	NS            string            `json:"ns"`
	Name          string            `json:"name"`
	Owner         string            `json:"owner"`
	OwnerKind     string            `json:"ownerKind"` // "Pod": no owner. "Node": a static pod
	Node          string            `json:"node"`
	Image         string            `json:"image"`
	Phase         string            `json:"phase"` // of Kubernetes, or "Terminating"
	Ready         bool              `json:"ready"`
	NotReadySince *time.Time        `json:"notReadySince"`
	Restarts      int32             `json:"restarts"`
	ExitCode      *int32            `json:"exitCode"`
	Reason        string            `json:"reason"`
	Message       string            `json:"message"`
	MemLimitMi    int64             `json:"memLimitMi"`
	RestartPolicy string            `json:"restartPolicy"`
	Created       *time.Time        `json:"created"`
	IP            string            `json:"ip"`
	Labels        map[string]string `json:"labels"`
	Conditions    []apiCondition    `json:"conditions"`
	Containers    []apiContainer    `json:"containers"` // init containers first
}

type apiCondition struct {
	Type    string     `json:"type"`
	Status  string     `json:"status"` // True False Unknown
	Reason  string     `json:"reason"`
	Message string     `json:"message"`
	Since   *time.Time `json:"since"`
}

type apiContainer struct {
	Name           string     `json:"name"`
	Image          string     `json:"image"`
	Init           bool       `json:"init"`
	Ready          bool       `json:"ready"`
	RestartPolicy  string     `json:"restartPolicy"` // its own, "" if not set
	State          string     `json:"state"`         // waiting running terminated
	Reason         string     `json:"reason"`
	Message        string     `json:"message"`
	StartedAt      *time.Time `json:"startedAt"`
	ExitCode       *int32     `json:"exitCode"` // only if it is terminated now
	Restarts       int32      `json:"restarts"`
	MemLimitMi     int64      `json:"memLimitMi"`
	MemRequestMi   int64      `json:"memRequestMi"`
	CPULimitM      int64      `json:"cpuLimitM"` // 1000 is one core
	CPURequestM    int64      `json:"cpuRequestM"`
	LastExitCode   *int32     `json:"lastExitCode"`
	LastReason     string     `json:"lastReason"`
	LastFinishedAt *time.Time `json:"lastFinishedAt"`
}

type apiWorkload struct {
	ID                 string            `json:"id"` // KIND/NS/NAME
	UID                string            `json:"uid"`
	Kind               string            `json:"kind"`
	NS                 string            `json:"ns"`
	Name               string            `json:"name"`
	Created            *time.Time        `json:"created"`
	Desired            int32             `json:"desired"`
	Ready              int32             `json:"ready"`
	Updated            int32             `json:"updated"`
	Available          int32             `json:"available"`
	Replicas           int32             `json:"replicas"`
	Partition          int32             `json:"partition"`
	Generation         int64             `json:"generation"`
	ObservedGeneration int64             `json:"observedGeneration"`
	UpdateHash         string            `json:"updateHash"` // of the new pods, "" if it is not known
	Paused             bool              `json:"paused"`
	Suspended          bool              `json:"suspended"`
	Strategy           string            `json:"strategy"`
	Schedule           string            `json:"schedule"`
	LastRun            *time.Time        `json:"lastRun"`
	Active             int32             `json:"active"`
	Succeeded          int32             `json:"succeeded"`
	Failed             int32             `json:"failed"`
	Owner              string            `json:"owner"` // of a Job: the name of its CronJob, or ""
	Images             []string          `json:"images"`
	Selector           map[string]string `json:"selector"` // only matchLabels
	Conditions         []apiCondition    `json:"conditions"`
}

type apiService struct {
	ID        string            `json:"id"` // NS/NAME
	NS        string            `json:"ns"`
	Name      string            `json:"name"`
	Created   *time.Time        `json:"created"`
	Type      string            `json:"type"`
	ClusterIP string            `json:"clusterIP"`
	External  []string          `json:"external"`
	Selector  map[string]string `json:"selector"`
	Ports     []apiPort         `json:"ports"`

	NotReadyToo bool `json:"notReadyToo"` // publishNotReadyAddresses: requests also go to pods that are not ready
}

type apiPort struct {
	Name     string `json:"name"`
	Port     int32  `json:"port"`
	Target   string `json:"target"` // a number or the name of a container port
	NodePort int32  `json:"nodePort"`
	Protocol string `json:"protocol"`
}

type apiIngress struct {
	ID      string           `json:"id"` // NS/NAME
	NS      string           `json:"ns"`
	Name    string           `json:"name"`
	Created *time.Time       `json:"created"`
	Class   string           `json:"class"`
	Address []string         `json:"address"` // IPs and host names
	TLS     []apiIngressTLS  `json:"tls"`
	Rules   []apiIngressRule `json:"rules"` // one for each path, the default backend last
}

// apiIngressTLS never names the Secret.
type apiIngressTLS struct {
	Hosts []string `json:"hosts"`
}

type apiIngressRule struct {
	Host     string `json:"host"` // "" for all
	Path     string `json:"path"`
	PathType string `json:"pathType"`
	Service  string `json:"service"`  // "" if resource is true
	Port     string `json:"port"`     // the number or the name
	Resource bool   `json:"resource"` // the backend is not a Service
	Fallback bool   `json:"fallback"` // the default backend
}

type apiNode struct {
	ID            string         `json:"id"`
	Name          string         `json:"name"`
	Created       *time.Time     `json:"created"`
	Ready         bool           `json:"ready"`
	Unschedulable bool           `json:"unschedulable"`
	Version       string         `json:"version"`
	CPU           int64          `json:"cpu"` // whole cores
	MemoryMi      int64          `json:"memoryMi"`
	MaxPods       int64          `json:"maxPods"`
	Conditions    []apiCondition `json:"conditions"`
}

// apiUsage is what Metrics Server measured last. It always replaces the one before.
type apiUsage struct {
	Pods  map[string]map[string]apiUse `json:"pods"`  // NS/NAME of the pod -> name of the container
	Nodes map[string]apiUse            `json:"nodes"` // empty if they may not be read
	Error *apiError                    `json:"error"` // why there are no pods, also "missing": no Metrics Server. Or null
}

type apiUse struct {
	CPUm  int64 `json:"cpuM"` // 1000 is one core
	MemMi int64 `json:"memMi"`
}

type apiNamespace struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Phase string `json:"phase"`
}

type apiEvent struct {
	ID      string    `json:"id"` // NS/NAME of the event
	Warning bool      `json:"warning"`
	Reason  string    `json:"reason"`
	Message string    `json:"message"`
	Count   int32     `json:"count"`
	Time    time.Time `json:"time"`
	NS      string    `json:"ns"` // ns, kind and name are those of the object
	Kind    string    `json:"kind"`
	Name    string    `json:"name"`
}
