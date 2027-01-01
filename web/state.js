// What the objects mean. Only pure functions. `now` is always a number in ms.
import { isBroken } from './ways.js';

// tone: fine, wait and calm never need the user. warn and bad always do.
// The order is the order of the rules in podState, and of worst() inside one tone.
export const STATES = {
  leaving:  { label: 'Leaving',          tone: 'calm' },
  done:     { label: 'Finished',         tone: 'calm' },
  unknown:  { label: 'Unknown',          tone: 'warn' },
  noroom:   { label: 'No node has room', tone: 'warn' },
  image:    { label: 'Image missing',    tone: 'bad' },
  config:   { label: 'Settings missing', tone: 'bad' },
  oom:      { label: 'Out of memory',    tone: 'bad' },
  crash:    { label: 'Keeps crashing',   tone: 'bad' },
  warming:  { label: 'Getting ready',    tone: 'wait' },
  notready: { label: 'Not ready',        tone: 'warn' },
  failed:   { label: 'Failed',           tone: 'bad' },
  starting: { label: 'Starting',         tone: 'wait' },
  ready:    { label: 'Ready',            tone: 'fine' },
};

const GRACE_MS = 30_000; // a pod that just started may need a moment
const LOOP_MS = 60_000; // a container that runs this long is out of its crash loop
const TONES = ['bad', 'warn', 'wait', 'fine', 'calm'];
const IMAGE_REASONS = ['ImagePullBackOff', 'ErrImagePull', 'InvalidImageName', 'ErrImageNeverPull'];
const QUIET_REASONS = ['', 'ContainerCreating', 'PodInitializing'];

const initFirst = (pod) => [...pod.containers.filter((c) => c.init), ...pod.containers.filter((c) => !c.init)];

function startsAgainAfterZero(container, pod) {
  if (container.init) return container.restartPolicy === 'Always'; // a sidecar
  return (container.restartPolicy || pod.restartPolicy) === 'Always';
}

function flaps(container, pod, now) {
  if (container.restarts < 2) return false;
  if (container.state === 'waiting') return true;
  if (container.state === 'running') return now - Date.parse(container.startedAt) < LOOP_MS;
  return container.exitCode !== 0 || startsAgainAfterZero(container, pod);
}

const flapping = (pod, now) => initFirst(pod).find((c) => flaps(c, pod, now));

const lastStop = (container) => (container.state === 'terminated'
  ? { exitCode: container.exitCode, reason: container.reason }
  : { exitCode: container.lastExitCode, reason: container.lastReason });

const hasProblem = (c) => (c.state === 'waiting' && !QUIET_REASONS.includes(c.reason))
  || (c.state === 'terminated' && c.exitCode !== 0)
  || (c.state === 'running' && !c.init && !c.ready);

// The container that explains the state of the pod, or null.
export const culprit = (pod, now = Date.now()) => flapping(pod, now) || initFirst(pod).find(hasProblem) || null;

export function podState(pod, now, store) {
  if (pod.phase === 'Terminating') return 'leaving';
  if (pod.phase === 'Succeeded') return 'done';
  if (pod.phase === 'Unknown' || store?.nodes.get(pod.node)?.ready === false) return 'unknown';
  if (pod.reason === 'Unschedulable') return 'noroom';
  if (IMAGE_REASONS.includes(pod.reason)) return 'image';
  if (pod.reason === 'CreateContainerConfigError') return 'config';
  const loop = flapping(pod, now);
  if (pod.reason === 'OOMKilled' || (loop && lastStop(loop).reason === 'OOMKilled')) return 'oom';
  if (pod.reason === 'CrashLoopBackOff' || loop) return 'crash';
  if (pod.reason === 'Unhealthy') return now - Date.parse(pod.notReadySince) < GRACE_MS ? 'warming' : 'notready';
  if (pod.reason || pod.phase === 'Failed') return 'failed';
  if (pod.phase === 'Pending') return 'starting';
  return pod.ready ? 'ready' : 'warming';
}

// When podState can change next although nothing arrives, in ms, or null.
export function nextCheck(pod, now) {
  const times = pod.containers.filter((c) => c.state === 'running' && c.restarts >= 2).map((c) => Date.parse(c.startedAt) + LOOP_MS);
  if (pod.reason === 'Unhealthy') times.push(Date.parse(pod.notReadySince) + GRACE_MS);
  const next = Math.min(...times.filter((time) => time > now));
  return next === Infinity ? null : next;
}

export function stateText(pod, now, store) {
  const state = podState(pod, now, store);
  const container = state === 'crash' && culprit(pod, now);
  return container && lastStop(container).exitCode === 0 ? 'Keeps stopping' : STATES[state].label;
}

// What Kubernetes calls it. Between two runs the pod has no reason, but its last stop has one.
export function rawReason(pod, now = Date.now()) {
  const loop = flapping(pod, now);
  return pod.reason || (loop && lastStop(loop).reason) || '';
}

// Old data is never shown as live data: nothing moves and nothing can be changed.
export const isOld = ({ phase }) => ['down', 'login', 'stale', 'noanswer'].includes(phase);

export const isProblem = (state) => ['warn', 'bad'].includes(STATES[state].tone);

export function worst(states) {
  const order = Object.keys(STATES);
  const rank = (state) => TONES.indexOf(STATES[state].tone) * order.length + order.indexOf(state);
  return [...states].sort((a, b) => rank(a) - rank(b))[0] ?? null;
}

const PRESSURE = { MemoryPressure: 'Low on memory', DiskPressure: 'Low on disk', PIDPressure: 'Too many processes' };

export function nodeState(node) {
  if (!node.ready) return { tone: 'bad', text: 'Not ready' };
  const texts = node.conditions.filter((c) => c.status === 'True' && PRESSURE[c.type]).map((c) => PRESSURE[c.type]);
  if (node.unschedulable) texts.unshift('No new pods');
  return texts.length ? { tone: 'warn', text: texts.join(', ') } : { tone: 'fine', text: 'Ready' };
}

// The card that a pod belongs to. A Job of a CronJob counts as the CronJob.
// Static pods and pods without an owner stand alone.
export function workloadOf(pod, store) {
  const make = (kind, name) => {
    const id = `${kind}/${pod.ns}/${name}`;
    return { id, kind, ns: pod.ns, name, workload: store.workloads.get(id) || null };
  };
  if (pod.ownerKind === 'Pod' || pod.ownerKind === 'Node') return make('Pod', pod.name);
  const own = make(pod.ownerKind, pod.owner);
  return own.kind === 'Job' && own.workload?.owner ? make('CronJob', own.workload.owner) : own;
}

const byAge = (a, b) => (Date.parse(a.created) || 0) - (Date.parse(b.created) || 0) || (a.name < b.name ? -1 : 1);
const groups = new WeakMap(); // store -> { version, map }. Lists ask for every workload in one drawing.

function podGroups(store) {
  const known = groups.get(store);
  if (known && known.version === store.version) return known.map;
  const map = new Map();
  for (const pod of [...store.pods.values()].sort(byAge)) {
    for (const id of new Set([workloadOf(pod, store).id, `${pod.ownerKind}/${pod.ns}/${pod.owner}`])) {
      if (!map.has(id)) map.set(id, []);
      map.get(id).push(pod);
    }
  }
  groups.set(store, { version: store.version, map });
  return map;
}

// Oldest first, then by name.
export const podsOf = (workloadId, store) => [...(podGroups(store).get(workloadId) || [])];

const selects = ({ selector, ns }, pod) => ns === pod.ns && Object.keys(selector).length > 0
  && Object.entries(selector).every(([name, value]) => pod.labels[name] === value);
export const servicesOf = (pod, store) => [...store.services.values()].filter((service) => selects(service, pod));
export const podsOfService = (service, store) => [...store.pods.values()].filter((pod) => selects(service, pod)).sort(byAge);

const WORKLOAD_KINDS = { deployment: 'Deployment', statefulset: 'StatefulSet', daemonset: 'DaemonSet', job: 'Job', cronjob: 'CronJob' };

// The object of route.sel, or null.
export function find(sel, store) {
  if (!sel) return null;
  if (sel.kind === 'node') return store.nodes.get(sel.name) || null;
  if (sel.kind === 'pod') return store.pods.get(`${sel.ns}/${sel.name}`) || null;
  if (sel.kind === 'service') return store.services.get(`${sel.ns}/${sel.name}`) || null;
  if (sel.kind === 'ingress') return store.ingresses.get(`${sel.ns}/${sel.name}`) || null;
  return store.workloads.get(`${WORKLOAD_KINDS[sel.kind]}/${sel.ns}/${sel.name}`) || null;
}

const statesOf = (workload, store, now) => podsOf(workload.id, store).map((pod) => podState(pod, now, store));

const FILTERS = {
  pod: {
    problems: (pod, store, now) => isProblem(podState(pod, now, store)),
    notready: (pod) => !pod.ready && pod.phase !== 'Succeeded',
    finished: (pod) => pod.phase === 'Succeeded',
  },
  workload: {
    problems: (workload, store, now) => statesOf(workload, store, now).some(isProblem),
    ...Object.fromEntries(Object.entries(WORKLOAD_KINDS).map(([key, kind]) => [key, (workload) => workload.kind === kind])),
  },
  service: { problems: isBroken },
  event: { warnings: (event) => event.warning },
};

const SEARCH = {
  pod: (p, store, now) => [p.name, p.ns, workloadOf(p, store).name, p.owner, p.node, p.image, ...p.containers.map((c) => c.image), stateText(p, now, store)],
  workload: (w, store, now) => [w.name, w.ns, w.kind, w.owner, ...w.images, ...podsOf(w.id, store).map((p) => stateText(p, now, store))],
  service: (s) => [s.name, s.ns, s.type, s.clusterIP, ...s.external],
  ingress: (i) => [i.name, i.ns, i.class, ...i.address, ...i.rules.flatMap((r) => [r.host + r.path, r.service])],
  node: (n) => [n.name, nodeState(n).text],
  event: (e) => [e.name, e.ns, e.kind, e.reason, e.message],
};

// Namespace, search and filter of the address, for all views.
export function matches(kind, object, route, store, now = Date.now()) {
  if (route.ns && kind !== 'node' && object.ns !== route.ns) return false;
  const filter = FILTERS[kind]?.[route.filter];
  if (filter && !filter(object, store, now)) return false;
  const words = route.q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = SEARCH[kind](object, store, now).join('\n').toLowerCase();
  return words.every((word) => text.includes(word));
}
