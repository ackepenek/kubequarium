package main

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	apierrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/client-go/kubernetes"
	_ "k8s.io/client-go/plugin/pkg/client/auth" // OIDC logins
	"k8s.io/client-go/rest"
	"k8s.io/client-go/tools/clientcmd"
	"k8s.io/client-go/tools/clientcmd/api"
)

// kube opens clusters from the kubeconfig of the user.
type kube struct {
	rules     *clientcmd.ClientConfigLoadingRules
	files     []string            // the kubeconfig files, absolute
	namespace string              // empty: all namespaces
	writable  map[string]*url.URL // the contexts of -allow-write, with their server at the start
	key       string              // a change needs it, see actions.go, and the values of an object, see object.go
}

func newKube(file, namespace string, allowWrite []string) (*kube, error) {
	k := &kube{rules: clientcmd.NewDefaultClientConfigLoadingRules(), files: []string{}, namespace: namespace, writable: map[string]*url.URL{}}
	paths := k.rules.Precedence
	if file != "" {
		paths = []string{file}
	}
	for _, path := range paths {
		if path == "" {
			continue
		}
		path, err := filepath.Abs(path)
		if err != nil {
			return nil, err
		}
		k.files = append(k.files, path)
	}
	// The page shows these paths in its commands, so this program must read the same ones.
	if file != "" {
		k.rules.ExplicitPath = k.files[0]
	} else {
		k.rules.Precedence = k.files
	}

	secret := make([]byte, 32)
	rand.Read(secret)
	k.key = hex.EncodeToString(secret)
	if len(allowWrite) == 0 {
		return k, nil
	}
	config, err := k.rules.Load()
	if err != nil {
		return nil, err
	}
	for _, name := range allowWrite {
		_, base, err := k.restConfig(config, name)
		if err != nil {
			return nil, fmt.Errorf("-allow-write: %w", err)
		}
		k.writable[name] = base
	}
	return k, nil
}

// hasKey is true for a tab that was opened with the address in the terminal.
func (k *kube) hasKey(r *http.Request) bool {
	return k.key != "" && subtle.ConstantTimeCompare([]byte(r.Header.Get(keyHeader)), []byte(k.key)) == 1
}

// contexts has names only, without addresses, users and tokens. An error of a connection can still show an address.
func (k *kube) contexts() ([]apiContext, error) {
	list := []apiContext{}
	config, err := k.rules.Load()
	if err != nil {
		return list, err
	}
	for name, c := range config.Contexts {
		_, writable := k.writable[name]
		list = append(list, apiContext{Name: name, Cluster: c.Cluster, Current: name == config.CurrentContext, Writable: writable})
	}
	sort.Slice(list, func(i, j int) bool { return list[i].Name < list[j].Name })
	return list, nil
}

func (k *kube) info() apiInfo {
	info := apiInfo{Namespace: k.namespace, Kubeconfig: k.files, PathSeparator: string(filepath.ListSeparator)}
	var err error
	if info.Contexts, err = k.contexts(); err != nil {
		info.Error = &apiProblem{Code: "kubeconfig", Message: err.Error()}
	}
	return info
}

// scope is the namespace to use for a request, "" for all. It is false if -namespace does not allow this one.
func (k *kube) scope(ns string) (string, bool) {
	if k.namespace == "" {
		return ns, true
	}
	return k.namespace, ns == "" || ns == k.namespace
}

func (k *kube) outsideText() string {
	return "Kubequarium was started for the namespace " + k.namespace + " only"
}

// restConfig never falls back to the current context: the user must name one.
func (k *kube) restConfig(config *api.Config, context string) (*rest.Config, *url.URL, error) {
	if _, ok := config.Contexts[context]; !ok {
		return nil, nil, fmt.Errorf("context %q is not in the kubeconfig", context)
	}
	rc, err := clientcmd.NewNonInteractiveClientConfig(*config, context, &clientcmd.ConfigOverrides{}, k.rules).ClientConfig()
	if err != nil {
		return nil, nil, err
	}
	base, _, err := rest.DefaultServerUrlFor(rc)
	return rc, base, err
}

// client can only read.
func (k *kube) client(context string) (kubernetes.Interface, error) {
	return k.open(context, func(next http.RoundTripper, base *url.URL) http.RoundTripper { return readOnly{next, base} })
}

// open makes a client. All its requests go through the guard, also those that follow a redirect.
func (k *kube) open(context string, guard func(http.RoundTripper, *url.URL) http.RoundTripper) (kubernetes.Interface, error) {
	config, err := k.rules.Load()
	if err != nil {
		return nil, err
	}
	rc, base, err := k.restConfig(config, context)
	if err != nil {
		return nil, err
	}
	rc.UserAgent = "kubequarium"
	rc.Dial = (&net.Dialer{Timeout: 10 * time.Second, KeepAlive: 30 * time.Second}).DialContext
	rc.QPS, rc.Burst = 50, 100 // eleven kinds start at the same time, and the default would slow them down
	rc.Wrap(func(next http.RoundTripper) http.RoundTripper { return guard(next, base) })
	return kubernetes.NewForConfig(rc)
}

// allowed is every path this program may read. Secrets are not here, and neither are
// exec, attach and proxy, which can change things with a GET.
var allowed = regexp.MustCompile(strings.NewReplacer("NAME", `[a-z0-9][a-z0-9.-]*`, "NS/", `namespaces/[a-z0-9][a-z0-9-]*/`).Replace(
	`^/(` +
		`api/v1/(nodes|namespaces)` +
		`|api/v1/nodes/NAME` +
		`|api/v1/(NS/)?(pods|events|services|configmaps)` +
		`|api/v1/NS/(services|configmaps)/NAME` +
		`|api/v1/NS/pods/NAME(/log)?` +
		`|apis/apps/v1/(NS/)?(deployments|statefulsets|daemonsets)` +
		`|apis/apps/v1/NS/(deployments|statefulsets|daemonsets)/NAME` +
		`|apis/apps/v1/NS/(replicasets|controllerrevisions)` +
		`|apis/batch/v1/(NS/)?(jobs|cronjobs)` +
		`|apis/batch/v1/NS/(jobs|cronjobs)/NAME` +
		`|apis/networking\.k8s\.io/v1/(NS/)?ingresses` +
		`|apis/networking\.k8s\.io/v1/NS/ingresses/NAME` +
		`|apis/metrics\.k8s\.io/v1beta1/((NS/)?pods|nodes)` +
		`)$`))

// readOnly stops every other request before it leaves this computer.
type readOnly struct {
	next http.RoundTripper
	base *url.URL // some clusters live under a path, for example behind Rancher
}

func (t readOnly) RoundTrip(r *http.Request) (*http.Response, error) {
	if r.Method != http.MethodGet || !allowed.MatchString(pathBelow(t.base, r)) {
		return nil, blocked(r)
	}
	response, err := t.next.RoundTrip(r)
	if tell, ok := r.Context().Value(tellFailure{}).(func(error)); ok && err != nil {
		tell(err)
	}
	return response, err
}

// tellFailure is the key of a func(error) in the context of a request. client-go repeats a watch
// ten times before it returns an error, and that can take minutes.
type tellFailure struct{}

// pathBelow is the path as it is sent, without the one of the base. It is "" for another server.
func pathBelow(base *url.URL, r *http.Request) string {
	path, ok := strings.CutPrefix(r.URL.EscapedPath(), strings.TrimSuffix(base.EscapedPath(), "/"))
	if !ok || r.URL.Scheme != base.Scheme || r.URL.Host != base.Host {
		return ""
	}
	return path
}

func blocked(r *http.Request) error {
	if r.Body != nil {
		r.Body.Close()
	}
	return fmt.Errorf("kubequarium does not allow this request, blocked: %s %s", r.Method, r.URL.Path)
}

// errNoAnswer replaces what client-go hides, see follow.
var errNoAnswer = errors.New("the cluster closed the connection, or did not answer in time")

// These texts of client-go are not a stable API. TestLoginProgramFails checks the first one.
var loginErrors = regexp.MustCompile(`^getting credentials:|failed to refresh token|No valid id-token|did not contain an id_token`)

// explainError sorts an error of the cluster into the codes that the page knows.
func explainError(err error) apiError {
	var request *url.Error
	if errors.As(err, &request) { // without the long address. It is also a net.Error, whatever is inside
		err = request.Err
	}
	e := apiError{Code: "other", Text: err.Error()}
	var status apierrors.APIStatus
	var network net.Error
	switch {
	case apierrors.IsUnauthorized(err), loginErrors.MatchString(e.Text):
		e.Code = "unauthorized"
	case apierrors.IsForbidden(err):
		e.Code = "forbidden"
	case errors.As(err, &status):
		if status.Status().Code >= 500 {
			e.Code = "unreachable"
		}
	case errors.As(err, &network), errors.Is(err, errNoAnswer), errors.Is(err, context.DeadlineExceeded),
		errors.Is(err, io.EOF), errors.Is(err, io.ErrUnexpectedEOF), strings.Contains(e.Text, "client connection lost"):
		e.Code = "unreachable"
	}
	return e
}
