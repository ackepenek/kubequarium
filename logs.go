package main

import (
	"bufio"
	"context"
	"io"
	"slices"
	"strings"
	"sync"
	"time"

	corev1 "k8s.io/api/core/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/kubernetes"
	typedv1 "k8s.io/client-go/kubernetes/typed/core/v1"
)

const (
	firstLines    = 200  // of a log that goes on
	previousLines = 2000 // the page keeps no more
	maxLine       = 4096
)

// sendLog sends the log of one container, or of all with "*": the last lines and then the new ones,
// or only the lines of the run before.
func sendLog(ctx context.Context, c kubernetes.Interface, ns, name, container string, previous bool, send func(any)) {
	pods := c.CoreV1().Pods(ns)
	pod, err := pods.Get(ctx, name, metav1.GetOptions{})
	if err != nil {
		send(logProblem("", err))
		return
	}
	names := containerNames(pod)
	if container != "*" {
		if !slices.Contains(names, container) {
			send(apiLogLine{Note: "the pod has no container with this name", Code: "gone"})
			return
		}
		names = []string{container}
	}
	var all sync.WaitGroup
	for _, name := range names {
		l := &containerLog{pods: pods, pod: pod.Name, container: name, send: func(line apiLogLine) { send(line) }}
		status := containerStatus(pod, name)
		all.Go(func() {
			if previous {
				l.sendPrevious(ctx, status)
			} else {
				l.follow(ctx, status)
			}
		})
	}
	all.Wait()
}

func containerNames(pod *corev1.Pod) []string {
	names := []string{}
	for _, c := range append(append([]corev1.Container{}, pod.Spec.InitContainers...), pod.Spec.Containers...) {
		names = append(names, c.Name)
	}
	return names
}

func logProblem(container string, err error) apiLogLine {
	line := apiLogLine{Container: container, Note: explainError(err).Text, Code: "other"}
	if apierrors.IsNotFound(err) {
		line.Code = "gone"
	} else if apierrors.IsForbidden(err) {
		line.Code = "forbidden"
	}
	return line
}

type containerLog struct {
	pods           typedv1.PodInterface
	pod, container string
	send           func(apiLogLine)
	told           time.Time // the end of the last run that the page knows
}

func (l *containerLog) open(ctx context.Context, options *corev1.PodLogOptions) (io.ReadCloser, error) {
	options.Container, options.Timestamps = l.container, true
	return l.pods.GetLogs(l.pod, options).Stream(ctx)
}

func (l *containerLog) line(at time.Time, text string) {
	line := apiLogLine{Container: l.container, Line: &text}
	if !at.IsZero() {
		line.Time = &at
	}
	l.send(line)
}

func (l *containerLog) sendPrevious(ctx context.Context, status corev1.ContainerStatus) {
	lines := int64(previousLines)
	body, err := l.open(ctx, &corev1.PodLogOptions{Previous: true, TailLines: &lines})
	if err != nil {
		l.send(logProblem(l.container, err))
		return
	}
	defer body.Close()
	readLines(body, time.Time{}, l.line)
	end := &apiLogEnd{}
	if last := status.LastTerminationState.Terminated; last != nil {
		end.ExitCode = &last.ExitCode
	}
	l.send(apiLogLine{Container: l.container, End: end})
}

func (l *containerLog) follow(ctx context.Context, status corev1.ContainerStatus) {
	if last := status.LastTerminationState.Terminated; last != nil && status.State.Running != nil {
		l.told = last.FinishedAt.Time // it ended before the first line that we show
	}
	var last time.Time
	var problem apiLogLine
	pause := time.Second
	for {
		options := &corev1.PodLogOptions{Follow: true}
		if last.IsZero() {
			lines := int64(firstLines)
			options.TailLines = &lines
		} else {
			options.SinceTime = &metav1.Time{Time: last}
		}
		body, err := l.open(ctx, options)
		if ctx.Err() != nil {
			return
		}
		ended, now := false, apiLogLine{}
		if err == nil {
			before := last
			last = readLines(body, last, l.line)
			body.Close()
			if last.After(before) {
				pause = time.Second
			}
			ended = l.tellEnd(ctx)
			if !ended && last.IsZero() && l.notStarted(ctx) { // a pod without a node has an empty log, and no error
				now = apiLogLine{Container: l.container, Note: "the container has not started", Code: "notstarted"}
			}
		} else {
			now = logProblem(l.container, err)
			if now.Code == "other" && l.notStarted(ctx) {
				now.Code = "notstarted"
			}
			ended = now.Code == "gone" || now.Code == "forbidden"
		}
		if now != problem && now.Code != "" {
			l.send(now)
		}
		problem = now
		if ended {
			return
		}
		// The container stopped or did not start yet. A restarted one gets a new log.
		select {
		case <-ctx.Done():
			return
		case <-time.After(pause):
		}
		pause = min(pause*2, 10*time.Second)
		// The cluster can need a moment to report the end, and it must come before the lines of the next run.
		if err == nil && l.tellEnd(ctx) {
			return
		}
	}
}

// tellEnd sends the exit code of a run one time. It returns true if there will be no other run.
func (l *containerLog) tellEnd(ctx context.Context) bool {
	pod, err := l.pods.Get(ctx, l.pod, metav1.GetOptions{})
	if err != nil {
		return false // the next open gets the same error, and tells it
	}
	status := containerStatus(pod, l.container)
	stop := status.State.Terminated
	if stop == nil {
		stop = status.LastTerminationState.Terminated
	}
	if stop != nil && stop.FinishedAt.After(l.told) {
		l.told = stop.FinishedAt.Time
		l.send(apiLogLine{Container: l.container, End: &apiLogEnd{ExitCode: &stop.ExitCode}})
	}
	return status.State.Terminated != nil && (pod.Status.Phase == corev1.PodSucceeded || pod.Status.Phase == corev1.PodFailed || finishedInit(pod, l.container, stop))
}

// finishedInit is true for an init container that did its work. A sidecar runs again.
func finishedInit(pod *corev1.Pod, name string, stop *corev1.ContainerStateTerminated) bool {
	return stop.ExitCode == 0 && slices.ContainsFunc(pod.Spec.InitContainers, func(c corev1.Container) bool {
		return c.Name == name && (c.RestartPolicy == nil || *c.RestartPolicy != corev1.ContainerRestartPolicyAlways)
	})
}

func (l *containerLog) notStarted(ctx context.Context) bool {
	pod, err := l.pods.Get(ctx, l.pod, metav1.GetOptions{})
	if err != nil {
		return false
	}
	s := containerStatus(pod, l.container)
	return s.State.Running == nil && s.State.Terminated == nil && s.LastTerminationState.Terminated == nil
}

// readLines skips lines up to "since": the API repeats them, because it only knows whole seconds.
// It returns the time of the newest line.
func readLines(body io.Reader, since time.Time, line func(time.Time, string)) time.Time {
	last := since
	reader := bufio.NewReaderSize(body, maxLine)
	for {
		raw, long, err := reader.ReadLine()
		if err != nil {
			return last
		}
		stamp, text, _ := strings.Cut(string(raw), " ")
		for long && err == nil { // drop the rest of a very long line
			_, long, err = reader.ReadLine()
		}
		at, bad := time.Parse(time.RFC3339Nano, stamp)
		if bad != nil {
			line(time.Time{}, string(raw))
			continue
		}
		if at.After(since) {
			line(at, text)
		}
		if at.After(last) {
			last = at
		}
	}
}
