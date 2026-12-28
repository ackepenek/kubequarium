// A pretend cluster for tests and for bench.html. It has every pod state and every kind,
// and it answers actions like a real cluster: late, and with a code when the object is called "fail-CODE".

const DAY = 86400;
export const USAGE_MS = 5000; // the real one comes every 15 s
const APP = 'app';

// Complete objects of the contract (9.4). `changes` wins over the defaults.
export const makeContainer = (changes = {}) => ({
  name: APP, image: 'registry.example/app:1.4.0', init: false, ready: true, restartPolicy: '', state: 'running', reason: '', message: '',
  startedAt: null, exitCode: null, restarts: 0, memLimitMi: 256, memRequestMi: 128, cpuLimitM: 500, cpuRequestM: 100, lastExitCode: null, lastReason: '', lastFinishedAt: null, ...changes,
});

export function makePod(ns, name, changes = {}) {
  const containers = changes.containers || [makeContainer()], first = containers.find((c) => !c.init);
  return {
    id: `${ns}/${name}`, uid: `uid-${ns}-${name}`, ns, name, owner: name, ownerKind: 'Pod', node: 'node-a', image: first.image, phase: 'Running', ready: true,
    notReadySince: null, restarts: containers.reduce((sum, c) => sum + (c.init ? 0 : c.restarts), 0), exitCode: null, reason: '', message: '',
    memLimitMi: first.memLimitMi, restartPolicy: 'Always', created: null, ip: '10.1.0.7', labels: {}, conditions: [], containers, ...changes,
  };
}

export const makeWorkload = (kind, ns, name, changes = {}) => ({
  id: `${kind}/${ns}/${name}`, uid: `uid-${kind}-${ns}-${name}`, kind, ns, name, created: null, desired: 0, ready: 0, updated: 0, available: 0, replicas: 0,
  partition: 0, generation: 1, observedGeneration: 1, paused: false, suspended: false, strategy: '', schedule: '', lastRun: null,
  active: 0, succeeded: 0, failed: 0, owner: '', images: ['registry.example/app:1.4.0'], selector: { app: name }, conditions: [], ...changes,
});

export const makeService = (ns, name, changes = {}) => ({
  id: `${ns}/${name}`, ns, name, created: null, type: 'ClusterIP', clusterIP: '10.96.0.20', external: [], selector: { app: name },
  ports: [{ name: 'http', port: 80, target: 'http', nodePort: 0, protocol: 'TCP' }], ...changes,
});

export const makeNode = (name, changes = {}) => ({
  id: name, name, created: null, ready: true, unschedulable: false, version: 'v1.34.0', cpu: 8, memoryMi: 32768, maxPods: 110,
  conditions: [{ type: 'Ready', status: 'True', reason: 'KubeletReady', message: '', since: null }], ...changes,
});

const makeEvent = (kind, ns, name, reason, message, changes = {}) => ({
  id: `${ns || 'default'}/${name}.${reason}`, warning: true, reason, message, count: 1, time: null, ns, kind, name, ...changes,
});

// What Metrics Server would say. Each container has its own height and moves a little. full(pod): the share of the memory limit, or undefined.
export function makeUsage(pods, nodes, now, full = () => undefined) {
  const usage = { pods: {}, nodes: {}, error: null };
  pods.forEach((pod, i) => {
    const running = pod.containers.filter((c) => c.state === 'running');
    if (!running.length) return;
    usage.pods[pod.id] = Object.fromEntries(running.map((c) => {
      const wave = Math.sin(now / 20_000 + i), share = full(pod) ?? .25 + (i * 7 % 10) * .05 + wave * .06;
      return [c.name, { cpuM: Math.round((c.cpuLimitM || 500) * (.2 + (i * 3 % 10) * .05 + wave * .1)), memMi: Math.round((c.memLimitMi || 256) * share) }];
    }));
  });
  nodes.filter((node) => node.ready).forEach((node, i) => {
    const share = [.35, .72, .5, .93][i % 4] + Math.sin(now / 20_000 + i) * .02;
    usage.nodes[node.name] = { cpuM: Math.round(node.cpu * 1000 * share * .6), memMi: Math.round(node.memoryMi * share) };
  });
  return usage;
}

// What a pod looks like in each state. ago(seconds) gives a time.
const LOOKS = {
  ready: (ago) => ({ containers: [makeContainer({ startedAt: ago(3000) })] }),
  starting: () => ({ phase: 'Pending', ready: false, ip: '', containers: [makeContainer({ ready: false, state: 'waiting', reason: 'ContainerCreating' })] }),
  warming: (ago) => unhealthy(ago, 5),
  notready: (ago) => unhealthy(ago, 600),
  noroom: () => ({ phase: 'Pending', ready: false, ip: '', node: '', reason: 'Unschedulable', message: '0/3 nodes are available: 3 Insufficient memory.', containers: [makeContainer({ ready: false, state: 'waiting' })] }),
  image: () => waiting('ImagePullBackOff', 'Back-off pulling image "registry.example/app:no-such-version"', 'registry.example/app:no-such-version'),
  config: () => waiting('CreateContainerConfigError', 'configmap "app-config" not found'),
  oom: (ago) => looping(ago, 137, 'OOMKilled'),
  crash: (ago) => looping(ago, 3, 'Error'),
  quits: (ago) => looping(ago, 0, 'Completed'),
  failed: (ago) => ({ phase: 'Failed', ready: false, reason: 'Error', exitCode: 2, restartPolicy: 'Never', containers: [makeContainer({ ready: false, state: 'terminated', reason: 'Error', exitCode: 2, startedAt: ago(700) })] }),
  done: (ago) => ({ phase: 'Succeeded', ready: false, restartPolicy: 'Never', containers: [makeContainer({ ready: false, state: 'terminated', reason: 'Completed', exitCode: 0, startedAt: ago(700) })] }),
  leaving: (ago) => ({ phase: 'Terminating', containers: [makeContainer({ startedAt: ago(3000) })] }),
  lost: (ago) => ({ node: 'node-c', ready: false, containers: [makeContainer({ ready: false, startedAt: ago(3000) })] }),
  sidecar: (ago) => ({ // a normal container that runs, and a sidecar that ends with 0 again and again
    restartPolicy: 'OnFailure',
    containers: [
      makeContainer({ name: 'proxy', init: true, restartPolicy: 'Always', ready: false, state: 'terminated', reason: 'Completed', exitCode: 0, startedAt: ago(20), restarts: 4, lastExitCode: 0, lastReason: 'Completed', lastFinishedAt: ago(40) }),
      makeContainer({ startedAt: ago(900) }),
    ],
  }),
  initdone: (ago) => ({ // its init container failed two times and then did its work
    containers: [
      makeContainer({ name: 'setup', init: true, state: 'terminated', reason: 'Completed', exitCode: 0, restarts: 2, lastExitCode: 1, lastReason: 'Error', lastFinishedAt: ago(900) }),
      makeContainer({ startedAt: ago(800) }),
    ],
  }),
  halfdone: (ago) => ({ // one container is finished after two failures and is not started again
    restartPolicy: 'OnFailure',
    containers: [
      makeContainer({ name: 'load', ready: false, state: 'terminated', reason: 'Completed', exitCode: 0, restarts: 2, lastExitCode: 1, lastReason: 'Error', lastFinishedAt: ago(900) }),
      makeContainer({ name: 'report', startedAt: ago(800) }),
    ],
  }),
  two: (ago) => ({ containers: [makeContainer({ startedAt: ago(3000) }), makeContainer({ name: 'metrics', image: 'registry.example/metrics:2.1', memLimitMi: 64, startedAt: ago(3000) })] }),
};
const unhealthy = (ago, seconds) => ({ ready: false, reason: 'Unhealthy', message: 'containers with unready status: [app]', notReadySince: ago(seconds), containers: [makeContainer({ ready: false, startedAt: ago(seconds + 5) })] });
const waiting = (reason, message, image = 'registry.example/app:1.4.0') => ({ phase: 'Pending', ready: false, reason, message, containers: [makeContainer({ ready: false, state: 'waiting', image, reason, message })] });
const looping = (ago, exitCode, reason) => ({
  ready: false, exitCode, reason: reason === 'OOMKilled' ? reason : 'CrashLoopBackOff', message: 'back-off 5m0s restarting failed container',
  containers: [makeContainer({ ready: false, state: 'waiting', reason: 'CrashLoopBackOff', message: 'back-off 5m0s restarting failed container', restarts: 6, lastExitCode: exitCode, lastReason: reason, lastFinishedAt: ago(90) })],
});

// [namespace, kind, workload, looks of its pods]. The first 18 pods.
const BASE = [
  ['shop', 'Deployment', 'web', ['two', 'ready', 'starting']],
  ['shop', 'StatefulSet', 'db', ['warming']],
  ['shop', 'DaemonSet', 'log-agent', ['leaving']],
  ['shop', 'CronJob', 'nightly-report', ['done']],
  ['shop', 'Deployment', 'migrate', ['initdone']],
  ['shop', 'Job', 'import', ['halfdone']],
  ['trouble', 'Deployment', 'crash', ['crash']],
  ['trouble', 'Deployment', 'hungry', ['oom']],
  ['trouble', 'Deployment', 'giant', ['noroom']],
  ['trouble', 'Deployment', 'typo', ['image']],
  ['trouble', 'Deployment', 'forgetful', ['config']],
  ['trouble', 'Deployment', 'dizzy', ['notready']],
  ['trouble', 'Job', 'broken', ['failed']],
  ['trouble', 'Deployment', 'far-away', ['lost']],
  ['trouble', 'Deployment', 'quitter', ['quits']],
  ['trouble', 'Job', 'proxied', ['sidecar']],
];
// The next pods: a system namespace with a static pod, a pod alone, and an owner of an unknown kind.
const SYSTEM = [
  ['kube-system', 'Node', 'kube-apiserver', ['ready']],
  ['kube-system', 'Deployment', 'coredns', ['ready', 'ready']],
  ['shop', 'Pod', 'debug-shell', ['ready']],
  ['shop', 'Rollout', 'canary', ['ready']],
];
// The rest is shared between these.
const BIG = [
  ['payments', 'Deployment', 'checkout', .5],
  ['payments', 'Deployment', 'invoices', .1],
  ['payments', 'Deployment', 'payment-reconciliation-exporter-for-partners', .02],
  ['platform', 'Deployment', 'gateway', .15],
  ['platform', 'StatefulSet', 'queue', .08],
  ['platform', 'DaemonSet', 'node-exporter', .15],
];
const SPRINKLE = ['crash', 'oom', 'notready', 'image', 'config', 'warming', 'noroom', 'starting'];
const CODES = ['readonly', 'outside', 'badkey', 'invalid', 'unauthorized', 'forbidden', 'gone', 'conflict', 'rejected', 'unreachable', 'timeout'];

// The first `count` pods of the list above, as [namespace, kind, workload, looks].
function plan(count) {
  const result = [];
  let left = count;
  for (const [ns, kind, name, looks] of [...BASE, ...SYSTEM]) {
    if (left > 0) result.push([ns, kind, name, looks.slice(0, left)]);
    left -= looks.length;
  }
  const rest = Math.max(0, left);
  BIG.forEach(([ns, kind, name, share], i) => {
    const size = i === BIG.length - 1 ? left : Math.min(left, Math.round(rest * share));
    left -= Math.max(0, size);
    if (size > 0) result.push([ns, kind, name, Array.from({ length: size }, (_, n) => (n % 23 === 7 ? SPRINKLE[Math.floor(n / 23) % SPRINKLE.length] : 'ready'))]);
  });
  return result;
}

const FORBIDDEN = (text) => ({ code: 'forbidden', text: `${text} is forbidden: User "viewer" cannot list resource "${text}" at the cluster scope` });
const NO_ANSWER = { code: 'unreachable', text: 'dial tcp 10.0.0.1:6443: i/o timeout' };
const WORKLOAD_KINDS = ['Deployment', 'StatefulSet', 'DaemonSet', 'Job', 'CronJob'];

// state: live loading empty namespace partly stale noanswer down login. n=0 with "loading" is the time before the first data.
export function createFixtureSource(count = 18, { state = 'live', ns: onlyNs = '', name = 'fixture', writable = true, later = setTimeout, now = Date.now } = {}) {
  const pods = new Map(), workloads = new Map(), services = new Map(), nodes = new Map(), events = new Map();
  const template = new Map(); // pod id -> number of the pod template it was made from
  const listeners = new Set(), timers = new Set();
  const ago = (seconds) => new Date(now() - seconds * 1000).toISOString();
  let serial = 0, closed = false;

  const wait = (ms, fn) => {
    const timer = later(() => { timers.delete(timer); if (!closed) fn(); }, ms);
    timers.add(timer);
  };
  const emit = (message) => { if (!closed) listeners.forEach((fn) => fn(message)); };
  const setPod = (pod) => { pods.set(pod.id, pod); emit({ kind: 'pod', type: 'SET', object: pod }); };
  const removePod = (pod) => { if (pods.delete(pod.id)) emit({ kind: 'pod', type: 'DELETED', object: pod }); };

  const ownerOf = (workload) => (workload.kind === 'CronJob' ? { owner: `${workload.name}-29381760`, ownerKind: 'Job' } : { owner: workload.name, ownerKind: workload.kind });
  const podsFor = (workload) => {
    const { owner, ownerKind } = ownerOf(workload);
    return [...pods.values()].filter((p) => p.ns === workload.ns && p.owner === owner && p.ownerKind === ownerKind);
  };

  function newPod(ns, kind, name, look, created) {
    const id = (++serial * 7919 + 46656).toString(36).slice(-5), single = kind === 'Pod';
    const ordinal = [...pods.values()].filter((p) => p.ns === ns && p.owner === name).length;
    const podName = { Pod: name, Node: `${name}-node-a`, StatefulSet: `${name}-${ordinal}`, Deployment: `${name}-6f7c9b${(name.length % 10)}d5-${id}` }[kind] || `${name}-${id}`;
    const { owner, ownerKind } = kind === 'CronJob' ? ownerOf({ kind, name }) : { owner: name, ownerKind: single ? 'Pod' : kind };
    const usable = [...nodes.values()].filter((n) => n.ready && !n.unschedulable);
    const pod = makePod(ns, podName, {
      uid: `uid-${serial}`, owner, ownerKind, node: usable[serial % usable.length].name, labels: { app: name, tier: 'demo' }, created, ip: `10.1.${serial >> 8}.${serial & 255}`,
      ...LOOKS[look](ago),
    });
    pod.conditions = [
      { type: 'PodScheduled', status: pod.node ? 'True' : 'False', reason: pod.node ? '' : 'Unschedulable', message: pod.node ? '' : pod.message, since: created },
      { type: 'Ready', status: pod.ready ? 'True' : 'False', reason: pod.ready ? '' : 'ContainersNotReady', message: pod.ready ? '' : 'containers with unready status: [app]', since: pod.notReadySince || created },
    ];
    return pod;
  }

  // The numbers of a workload always follow from its pods, as in a real cluster.
  function withCounts(workload) {
    const own = podsFor(workload).filter((p) => p.phase !== 'Terminating'), ready = own.filter((p) => p.ready).length;
    const current = template.get(workload.id) || 0;
    return { ...workload, replicas: own.length, ready, available: ready, updated: own.filter((p) => (template.get(p.id) || 0) === current).length };
  }
  function setWorkload(workload) {
    workloads.set(workload.id, workload);
    emit({ kind: 'workload', type: 'SET', object: workload });
  }
  function recount(id) {
    const workload = workloads.get(id);
    if (workload && workload.kind !== 'Job' && workload.kind !== 'CronJob') setWorkload(withCounts(workload));
  }

  function fill() {
    const names = ['node-a', 'node-b', 'node-c', ...Array.from({ length: Math.ceil(Math.max(0, count - 18) / 60) }, (_, i) => `node-${i + 1}`)];
    for (const node of names) nodes.set(node, makeNode(node, { created: ago(30 * DAY) }));
    nodes.set('node-b', makeNode('node-b', { created: ago(30 * DAY), unschedulable: true }));
    nodes.set('node-c', makeNode('node-c', { created: ago(30 * DAY), ready: false, conditions: [{ type: 'Ready', status: 'Unknown', reason: 'NodeStatusUnknown', message: 'Kubelet stopped posting node status.', since: ago(400) }] }));
    if (state === 'empty') return;

    for (const [ns, kind, name, looks] of plan(count)) {
      looks.forEach((look, i) => { const pod = newPod(ns, kind, name, look, ago(3 * DAY - i * 60)); pods.set(pod.id, pod); });
      if (!WORKLOAD_KINDS.includes(kind)) continue;
      const base = makeWorkload(kind, ns, name, { created: ago(3 * DAY), desired: looks.length });
      const strategy = { Deployment: 'RollingUpdate', StatefulSet: 'RollingUpdate', DaemonSet: name === 'log-agent' ? 'OnDelete' : 'RollingUpdate' }[kind] || '';
      if (kind === 'Job') workloads.set(base.id, { ...base, active: looks[0] === 'failed' ? 0 : 1, failed: looks[0] === 'failed' ? 1 : 0 });
      else if (kind === 'CronJob') {
        const job = makeWorkload('Job', ns, `${name}-29381760`, { created: ago(700), desired: 1, succeeded: 1, owner: name });
        workloads.set(job.id, job);
        workloads.set(base.id, { ...base, desired: 0, schedule: '0 2 * * *', lastRun: ago(700), selector: {} });
      } else workloads.set(base.id, withCounts({ ...base, strategy, partition: name === 'queue' ? 2 : 0 }));
    }
    if (count > 0) {
      for (const code of CODES) { const w = makeWorkload('Deployment', 'zz-answers', `fail-${code}`, { created: ago(DAY), strategy: 'RollingUpdate' }); workloads.set(w.id, w); }
      for (const service of [
        makeService('shop', 'web', { type: 'LoadBalancer', external: ['203.0.113.7'], ports: [{ name: 'http', port: 80, target: 'http', nodePort: 30080, protocol: 'TCP' }, { name: 'metrics', port: 9090, target: '9090', nodePort: 30090, protocol: 'TCP' }] }),
        makeService('shop', 'db', { clusterIP: 'None' }),
        makeService('shop', 'nobody'),
        makeService('shop', 'mail', { type: 'ExternalName', clusterIP: '', external: ['mail.example.com'], selector: {}, ports: [] }),
        makeService('trouble', 'dizzy'),
      ]) services.set(service.id, { ...service, created: ago(3 * DAY) });
    }
    const add = (event) => events.set(event.id, event);
    for (const pod of pods.values()) {
      if (pod.reason) add(makeEvent('Pod', pod.ns, pod.name, { CrashLoopBackOff: 'BackOff', OOMKilled: 'BackOff', Unschedulable: 'FailedScheduling' }[pod.reason] || 'Failed', pod.message || 'The container stopped with an error.', { count: 12, time: ago(40) }));
      else if (pod.phase === 'Pending') add(makeEvent('Pod', pod.ns, pod.name, 'Pulling', `Pulling image "${pod.image}"`, { warning: false, time: ago(6) }));
    }
    for (const workload of workloads.values()) if (workload.kind === 'Deployment') add(makeEvent('Deployment', workload.ns, workload.name, 'ScalingReplicaSet', `Scaled up replica set ${workload.name} to ${workload.desired}`, { warning: false, time: ago(3000) }));
    add(makeEvent('Node', '', 'node-c', 'NodeNotReady', 'Node node-c status is now: NodeNotReady', { time: ago(400) }));
  }

  const measure = () => makeUsage([...pods.values()].filter((pod) => !onlyNs || pod.ns === onlyNs), [...nodes.values()], now(), (pod) => (pod.owner === 'migrate' ? .94 : undefined));
  function measureAgain() {
    if (state === 'live') emit({ kind: 'usage', type: 'SET', object: measure() });
    wait(USAGE_MS, measureAgain);
  }

  // Everything again, as after each connection.
  function sendAll(fn) {
    const send = (kind, type, rest) => fn({ kind, type, ...rest });
    const mine = (object) => !onlyNs || object.ns === onlyNs;
    const all = (kind, objects, error) => {
      if (error) return send(kind, 'ERROR', { object: error });
      objects.forEach((object) => send(kind, 'SET', { object }));
      send(kind, 'SYNCED');
    };
    fn({ kind: 'link', type: 'UP' });
    if (state === 'noanswer') return send('cluster', 'ERROR', { object: NO_ANSWER });
    const partly = state === 'partly', names = new Set(['default', 'empty', ...[...pods.values(), ...workloads.values()].map((o) => o.ns)]);
    all('namespace', state === 'loading' && !count ? [] : [...names].map((id) => ({ id, name: id, phase: 'Active' })));
    if (state === 'loading') { // half of the pods, and no SYNCED
      [...pods.values()].slice(0, count / 2).forEach((object) => send('pod', 'SET', { object }));
      return;
    }
    all('node', [...nodes.values()], partly && FORBIDDEN('nodes'));
    all('service', [...services.values()].filter(mine), partly && FORBIDDEN('services'));
    all('event', [...events.values()].filter(mine));
    for (const source of WORKLOAD_KINDS) {
      if (partly && source === 'StatefulSet') { send('workload', 'ERROR', { source, object: FORBIDDEN('statefulsets') }); continue; }
      [...workloads.values()].filter((w) => w.kind === source && mine(w)).forEach((object) => send('workload', 'SET', { object }));
      send('workload', 'SYNCED', { source });
    }
    all('pod', [...pods.values()].filter(mine), state === 'namespace' && !onlyNs && FORBIDDEN('pods'));
    send('usage', 'SET', { object: partly ? { pods: {}, nodes: {}, error: { code: 'missing', text: 'the server could not find the requested resource' } } : measure() });
    if (state === 'stale') wait(300, () => send('cluster', 'ERROR', { object: NO_ANSWER }));
    if (state === 'login') wait(300, () => send('cluster', 'ERROR', { object: { code: 'unauthorized', text: 'getting credentials: exec: executable login-helper failed with exit code 1' } }));
    if (state === 'down') wait(300, () => fn({ kind: 'link', type: 'DOWN' }));
  }

  // The life of one pod: on the hook, landed, ready.
  function grow(workload) {
    const pod = newPod(workload.ns, workload.kind, workload.name, 'starting', ago(0));
    template.set(pod.id, template.get(workload.id) || 0);
    const next = (look, extra) => {
      if (!pods.has(pod.id) || pods.get(pod.id).phase === 'Terminating') return;
      setPod({ ...pods.get(pod.id), phase: 'Running', ready: false, reason: '', message: '', notReadySince: null, ip: '10.1.9.9', ...LOOKS[look](ago), ...extra });
      recount(workload.id);
    };
    setPod(pod);
    recount(workload.id);
    wait(1500, () => next('warming'));
    wait(3000, () => next('ready', { ready: true }));
  }
  function shrink(pod, workloadId) {
    setPod({ ...pod, phase: 'Terminating', ready: false, reason: '' });
    recount(workloadId);
    wait(1000, () => { removePod(pod); recount(workloadId); });
  }

  // As in a real cluster, the old object stays for 2 s after the answer.
  function applyLater(workload, changes, then) {
    const generation = workload.generation + 1;
    wait(2000, () => {
      setWorkload(withCounts({ ...workloads.get(workload.id), ...changes, generation, observedGeneration: generation }));
      then();
    });
    return { ok: true, generation };
  }
  function scale(workload, replicas) {
    return applyLater(workload, { desired: replicas }, () => {
      const own = podsFor(workload);
      for (let i = own.length; i < replicas; i++) grow(workload);
      own.slice(replicas).reverse().forEach((pod) => shrink(pod, workload.id));
    });
  }
  function restart(workload) {
    template.set(workload.id, (template.get(workload.id) || 0) + 1);
    return applyLater(workload, {}, () => {
      if (workload.strategy === 'OnDelete') return;
      podsFor(workload).forEach((pod, i) => wait(i * 1500, () => { grow(workload); wait(3000, () => shrink(pods.get(pod.id) || pod, workload.id)); }));
    });
  }

  function act(action) {
    const code = action.name.match(/^fail-(.+)/)?.[1];
    const message = `Fixture answer for "${action.name}".`;
    if (code) return { ok: false, code, message };
    if (!writable) return { ok: false, code: 'readonly', message };
    if (action.kind === 'Pod') {
      const pod = pods.get(`${action.ns}/${action.name}`);
      if (!pod) return { ok: false, code: 'gone', message };
      if (pod.uid !== action.uid) return { ok: false, code: 'conflict', message };
      const workload = workloads.get(`${pod.ownerKind}/${pod.ns}/${pod.owner}`);
      wait(300, () => { shrink(pod, workload?.id); if (workload?.desired) grow(workload); });
      return { ok: true, generation: null };
    }
    const workload = workloads.get(`${action.kind}/${action.ns}/${action.name}`);
    if (!workload) return { ok: false, code: 'gone', message };
    return action.verb === 'scale' ? scale(workload, action.replicas) : restart(workload);
  }

  function logs({ ns, pod: podName, container, previous }, fn) {
    const pod = pods.get(`${ns}/${podName}`);
    let stopped = false, tick = 0;
    const send = (line) => { if (!stopped) fn(line); };
    const line = (c, text) => send({ container: c.name, time: new Date(now()).toISOString(), line: text });
    const chosen = pod ? pod.containers.filter((c) => container === '*' || c.name === container) : [];
    wait(50, () => {
      send({ reset: true });
      if (!chosen.length) return send({ container: '', note: 'pod not found', code: 'gone' });
      if (state === 'partly') return send({ container: '', note: 'pods/log is forbidden', code: 'forbidden' });
      for (const c of chosen) {
        const end = previous || c.state !== 'running'; // a stopped container has only the output of its last run
        if (end && c.state === 'waiting' && c.lastExitCode === null) { send({ container: c.name, note: 'the container has not started', code: 'notstarted' }); continue; }
        if (pod.ownerKind === 'StatefulSet') continue; // runs, but wrote nothing
        for (let i = 1; i <= 120; i++) line(c, i % 40 ? `GET /items/${i} 200 ${i % 17} ms` : `warning: \u001b[33mslow answer\u001b[0m <b>${i}</b>`);
        if (!end) continue;
        const exitCode = c.state === 'terminated' && !previous ? c.exitCode : c.lastExitCode;
        if (exitCode) line(c, 'fatal: cannot start');
        send({ container: c.name, end: { exitCode } });
      }
      const running = previous || pod.ownerKind === 'StatefulSet' ? [] : chosen.filter((c) => c.state === 'running');
      const more = () => { if (stopped) return; running.forEach((c) => line(c, `tick ${++tick}`)); wait(1000, more); };
      if (running.length) wait(1000, more);
    });
    return () => { stopped = true; };
  }

  const web = () => workloads.get('Deployment/shop/web') || [...workloads.values()].find((w) => w.kind === 'Deployment');
  const setLook = (pod, look) => setPod({ ...pod, phase: 'Running', ready: true, reason: '', message: '', exitCode: null, notReadySince: null, ...LOOKS[look](ago) });
  const CHANGES = {
    add: () => { const w = web(); setWorkload({ ...w, desired: w.desired + 1 }); grow(w); },
    remove: () => { const w = web(), pod = podsFor(w).find((p) => p.phase !== 'Terminating'); if (pod) { setWorkload({ ...w, desired: w.desired - 1 }); shrink(pod, w.id); } },
    crash: () => { const pod = podsFor(web()).find((p) => p.ready); if (pod) { setLook(pod, 'crash'); recount(web().id); } },
    ready: () => { podsFor(web()).filter((p) => !p.ready && p.phase !== 'Terminating').forEach((pod) => setLook(pod, 'ready')); recount(web().id); },
    many: () => { // up to 100 pods change their state at once
      const looks = ['crash', 'notready', 'oom', 'config'];
      [...pods.values()].filter((p) => p.ownerKind !== 'Job' && p.phase === 'Running').slice(0, 100).forEach((pod, i) => setLook(pod, pod.ready ? looks[i % looks.length] : 'ready'));
      [...workloads.keys()].forEach(recount);
    },
  };

  fill();
  let measuring = false;
  return {
    name, demo: false, writable, ns: onlyNs,
    subscribe(fn) {
      listeners.add(fn);
      wait(0, () => { if (listeners.has(fn)) sendAll(fn); });
      if (!measuring) wait(USAGE_MS, measureAgain);
      measuring = true;
      return () => listeners.delete(fn);
    },
    logs,
    act: (action) => new Promise((resolve) => { wait(400, () => resolve(act(action))); }),
    change: (change) => CHANGES[change](),
    tools: [['Add a pod', 'add'], ['Remove a pod', 'remove'], ['Crash a pod', 'crash'], ['Make web ready', 'ready'], ['Change 100 pods', 'many']]
      .map(([label, change]) => ({ label, run: CHANGES[change] })),
    close() {
      closed = true;
      listeners.clear();
      timers.forEach((timer) => clearTimeout(timer));
    },
  };
}
