// A pretend cluster that heals itself like a real one: it makes missing pods again, replaces them step by step
// after a restart, and stops there if the new ones do not work. Same API as live-source.js.
import { makeContainer, makeNode, makePod, makeService, makeUsage, makeWorkload, USAGE_MS } from './fixtures.js';

const HOUR = 3600, DAY = 24 * HOUR;
const CONTROLLED = ['Deployment', 'StatefulSet', 'DaemonSet'];
const WORKLOAD_KINDS = [...CONTROLLED, 'Job', 'CronJob'];
const LAST_EVENTS = 150;

// [namespace, kind, name, look of each pod, what is wrong with its template]
const START = [
  ['shop', 'Deployment', 'web', ['ready', 'ready', 'starting']],
  ['shop', 'Deployment', 'cart', ['ready', 'ready']],
  ['shop', 'Deployment', 'search', ['ready', 'warming']],
  ['shop', 'StatefulSet', 'db', ['ready', 'ready', 'ready']],
  ['shop', 'DaemonSet', 'log-agent', ['ready', 'ready', 'ready', 'ready']],
  ['bank', 'Deployment', 'checkout', ['ready', 'ready', 'ready', 'ready']],
  ['bank', 'Deployment', 'invoices', ['ready', 'leaving']],
  ['bank', 'Deployment', 'mailer', ['notready'], 'notready'],
  ['lab', 'Deployment', 'crash', ['crash', 'crash'], 'crash'],
  ['lab', 'Deployment', 'hungry', ['oom'], 'oom'],
  ['lab', 'Deployment', 'typo', ['image'], 'image'],
  ['lab', 'Deployment', 'forgetful', ['config'], 'config'],
  ['lab', 'Deployment', 'giant', ['noroom'], 'noroom'],
  ['lab', 'Deployment', 'quitter', ['quits'], 'quits'],
  ['kube-system', 'Deployment', 'coredns', ['ready', 'ready']],
];

const waiting = (reason, message = '') => ({ phase: 'Pending', ready: false, reason, message, container: { ready: false, state: 'waiting', reason, message } });
const looping = (exitCode, lastReason, ago) => {
  const message = 'back-off 5m0s restarting failed container';
  return {
    ready: false, exitCode, reason: lastReason === 'OOMKilled' ? lastReason : 'CrashLoopBackOff', message,
    container: { ready: false, state: 'waiting', reason: 'CrashLoopBackOff', message, restarts: 6, lastExitCode: exitCode, lastReason, lastFinishedAt: ago(20) },
  };
};
const unhealthy = (seconds, ago) => ({
  ready: false, reason: 'Unhealthy', message: 'containers with unready status: [app]', notReadySince: ago(seconds), container: { ready: false, startedAt: ago(seconds + 2) },
});
const ended = (phase, exitCode, reason, ago) => ({
  phase, ready: false, ...(exitCode ? { exitCode, reason } : {}), container: { ready: false, state: 'terminated', reason, exitCode, startedAt: ago(30) },
});

// How a pod looks to Kubernetes. ago(seconds) gives a time.
const LOOKS = {
  ready: (ago) => ({ container: { startedAt: ago(0) } }),
  starting: () => ({ phase: 'Pending', ready: false, container: { ready: false, state: 'waiting', reason: 'ContainerCreating' } }),
  warming: (ago) => unhealthy(0, ago),
  notready: (ago) => unhealthy(600, ago),
  noroom: () => ({ ...waiting(''), node: '', reason: 'Unschedulable', message: '0/4 nodes are available: 4 Insufficient memory.' }),
  image: () => waiting('ImagePullBackOff', 'Back-off pulling image: not found'),
  config: () => waiting('CreateContainerConfigError', 'configmap "app-config" not found'),
  oom: (ago) => looping(137, 'OOMKilled', ago),
  crash: (ago) => looping(3, 'Error', ago),
  quits: (ago) => looping(0, 'Completed', ago),
  failed: (ago) => ended('Failed', 2, 'Error', ago),
  done: (ago) => ended('Succeeded', 0, 'Completed', ago),
};
const EVENTS = { // reason, message
  noroom: ['FailedScheduling', '0/4 nodes are available: 4 Insufficient memory.'],
  image: ['Failed', 'Failed to pull image: not found'],
  config: ['Failed', 'Error: configmap "app-config" not found'],
  oom: ['BackOff', 'Back-off restarting failed container app'],
  crash: ['BackOff', 'Back-off restarting failed container app'],
  quits: ['BackOff', 'Back-off restarting failed container app'],
  notready: ['Unhealthy', 'Readiness probe failed: HTTP probe failed with statuscode: 503'],
  failed: ['BackoffLimitExceeded', 'Job has reached the specified backoff limit'],
};
const BAD_START = ['noroom', 'image', 'config', 'oom', 'crash', 'quits']; // a pod with this fault never gets ready
const TROUBLE = ['crash', 'oom', 'notready', 'image', 'config', 'noroom'];

export function createDemoSource({ later = setTimeout, random = Math.random, now = Date.now } = {}) {
  const maps = { namespace: new Map(), node: new Map(), service: new Map(), event: new Map(), workload: new Map(), pod: new Map() };
  const { node: nodes, workload: workloads, pod: pods, event: events } = maps;
  const hidden = new Map(); // workload id -> { version of its template, fault, waiting: accepted changes that are not visible yet }
  const about = new Map(); // pod id -> { look, version, workload: id or '' }
  const listeners = new Set(), timers = new Set();
  let serial = 0, closed = false;

  const ago = (seconds) => new Date(now() - seconds * 1000).toISOString();
  const pick = (list) => list[Math.floor(random() * list.length)];
  const wait = (ms, fn) => {
    const timer = later(() => { timers.delete(timer); if (!closed) fn(); }, ms);
    timers.add(timer);
  };
  const emit = (message) => listeners.forEach((fn) => fn(message));
  const set = (kind, object) => { maps[kind].set(object.id, object); emit({ kind, type: 'SET', object }); };
  const remove = (kind, object) => { if (maps[kind].delete(object.id)) emit({ kind, type: 'DELETED', object }); };

  function tell(kind, { ns = '', name }, reason, message, warning = false) {
    const id = `${ns || 'default'}/${name}.${++serial}`;
    set('event', { id, warning, reason, message, count: 1, time: ago(0), ns, kind, name });
    if (events.size > LAST_EVENTS) remove('event', events.values().next().value);
  }

  // Pods

  const leaving = (pod) => pod.phase === 'Terminating';
  const podsFor = (id) => [...pods.values()].filter((pod) => about.get(pod.id).workload === id);
  const usableNodes = () => [...nodes.values()].filter((node) => node.ready && !node.unschedulable);

  function show(pod, look) {
    const { container, ...changes } = LOOKS[look](ago);
    const image = look === 'image' ? pod.image.replace(/:.*/, ':no-such-version') : pod.image;
    const { id, uid, ns, name, owner, ownerKind, node, labels, created, restartPolicy } = pod;
    const next = makePod(ns, name, {
      id, uid, owner, ownerKind, node, labels, created, restartPolicy, ip: changes.phase === 'Pending' ? '' : pod.ip || `10.1.${serial >> 8}.${serial & 255}`,
      containers: [makeContainer({ ...container, image })], ...changes,
    });
    if (next.node && !nodes.get(next.node).ready) next.ready = false; // nobody can ask it
    next.conditions = [
      { type: 'PodScheduled', status: next.node ? 'True' : 'False', reason: next.node ? '' : 'Unschedulable', message: next.node ? '' : next.message, since: created },
      { type: 'Ready', status: next.ready ? 'True' : 'False', reason: next.ready ? '' : 'ContainersNotReady', message: '', since: next.notReadySince || ago(0) },
    ];
    about.get(id).look = look;
    set('pod', next);
    if (EVENTS[look]) tell('Pod', next, ...EVENTS[look], true);
  }

  // place is the number of a StatefulSet pod or the node of a DaemonSet pod.
  function addPod({ id: workload, kind, ns, name: owner }, look, place) {
    const code = (++serial * 7919 + 46656).toString(36).slice(-5);
    const name = { StatefulSet: `${owner}-${place}`, Deployment: `${owner}-${(owner.length * 104729).toString(36)}d5-${code}`, Pod: owner, Node: `${owner}-${place}` }[kind] || `${owner}-${code}`;
    const id = `${ns}/${name}`;
    const node = nodes.has(place) ? place : pick(usableNodes()).name;
    about.set(id, { look, version: hidden.get(workload)?.version ?? 0, workload: workloads.has(workload) ? workload : '', place });
    show({
      id, uid: `demo-${serial}`, ns, name, owner, ownerKind: kind, node, labels: { app: owner }, created: ago(0), ip: '',
      image: `registry.example/${owner}:1.4.0`, restartPolicy: kind === 'Job' ? 'Never' : 'Always',
    }, look);
    return id;
  }

  // Goes on only if nothing else happened to the pod.
  function step(id, from, to) {
    const pod = pods.get(id);
    if (!pod || leaving(pod) || about.get(id).look !== from || !nodes.get(pod.node)?.ready) return false;
    show(pod, to);
    settle(about.get(id).workload);
    return true;
  }

  function wakeUp(id, ms = 1000 + random() * 800) {
    const fault = hidden.get(about.get(id).workload)?.fault;
    const warmUp = () => { if (fault !== 'notready') wait(1500, () => step(id, 'warming', 'ready')); };
    if (about.get(id).look === 'warming') warmUp();
    else wait(ms, () => { if (step(id, 'starting', BAD_START.includes(fault) ? fault : 'warming')) warmUp(); });
  }

  function grow(workload, place) {
    const noRoom = hidden.get(workload.id).fault === 'noroom';
    const id = addPod(workload, noRoom ? 'noroom' : 'starting', place);
    if (!noRoom) wakeUp(id);
  }

  function shrink(pod) {
    set('pod', { ...pod, phase: 'Terminating', ready: false, reason: '', message: '' });
    tell('Pod', pod, 'Killing', 'Stopping container app');
    wait(1200, () => forget(pods.get(pod.id)));
  }

  function forget(pod) {
    if (!pod) return;
    const { workload } = about.get(pod.id);
    remove('pod', pod);
    about.delete(pod.id);
    settle(workload);
  }

  // Workloads

  // Takes the next steps to the wanted state, and then sends the numbers.
  function settle(id) {
    const workload = workloads.get(id);
    if (!workload || !CONTROLLED.includes(workload.kind)) return;
    if (workload.kind === 'Deployment') settleDeployment(workload); else settlePlaces(workload);
    const own = podsFor(id).filter((pod) => !leaving(pod)), ready = own.filter((pod) => pod.ready).length;
    const updated = own.filter((pod) => about.get(pod.id).version === hidden.get(id).version).length;
    set('workload', { ...workload, replicas: own.length, ready, available: ready, updated });
  }

  const isOld = (pod) => about.get(pod.id).version !== hidden.get(about.get(pod.id).workload).version;

  // One more pod than wanted, and never fewer that work.
  function settleDeployment(workload) {
    const own = podsFor(workload.id).filter((pod) => !leaving(pod)), old = own.filter(isOld);
    const victims = [...own].sort((a, b) => isOld(b) - isOld(a) || a.ready - b.ready).slice(0, Math.max(0, own.length - workload.desired - (old.length ? 1 : 0)));
    let ready = own.filter((pod) => pod.ready && !victims.includes(pod)).length;
    for (const pod of old.filter((p) => !victims.includes(p))) {
      if (!pod.ready || ready > workload.desired) { victims.push(pod); ready -= pod.ready; }
    }
    victims.forEach(shrink);
    const left = own.length - victims.length, wanted = workload.desired + (old.some((pod) => !victims.includes(pod)) ? 1 : 0);
    for (let i = left; i < wanted; i++) grow(workload);
  }

  // Each pod of a StatefulSet or DaemonSet has its own place, so the old one must go first.
  function settlePlaces(workload) {
    const all = podsFor(workload.id), places = workload.kind === 'DaemonSet' ? [...nodes.keys()] : Array.from({ length: workload.desired }, (_, i) => i);
    const placeOf = (pod) => about.get(pod.id).place;
    all.filter((pod) => !leaving(pod) && !places.includes(placeOf(pod))).forEach(shrink);
    const missing = places.filter((place) => !all.some((pod) => placeOf(pod) === place));
    missing.forEach((place) => grow(workload, place));
    if (missing.length || all.some(leaving) || workload.strategy === 'OnDelete') return;
    const old = all.filter(isOld), next = old.find((pod) => !pod.ready) || (all.every((pod) => pod.ready) && old.at(-1));
    if (next) shrink(next);
  }

  // As in a real cluster, the page sees the change a moment after the answer.
  function change(id, fields, template) {
    const secret = hidden.get(id);
    const generation = workloads.get(id).generation + ++secret.waiting;
    wait(500, () => {
      const workload = workloads.get(id);
      secret.waiting--;
      if (template) { secret.version = ++serial; Object.assign(secret, template); }
      workloads.set(id, { ...workload, ...fields, generation: workload.generation + 1, observedGeneration: workload.generation + 1 });
      settle(id);
    });
    return generation;
  }

  function addWorkload(kind, ns, name, changes) {
    const workload = makeWorkload(kind, ns, name, { uid: `demo-${++serial}`, created: ago(3 * DAY), images: [`registry.example/${name}:1.4.0`], ...changes });
    hidden.set(workload.id, { version: 0, fault: null, waiting: 0 });
    set('workload', workload);
    return workload;
  }

  function runJob(id) {
    const update = (changes) => set('workload', { ...workloads.get(id), ...changes });
    update({ active: 1, failed: 0, succeeded: 0 });
    const pod = addPod(workloads.get(id), 'starting');
    wait(1500, () => step(pod, 'starting', 'ready'));
    wait(8000, () => { if (step(pod, 'ready', 'done') && workloads.has(id)) update({ active: 0, succeeded: 1 }); });
  }

  function runReport() {
    const report = workloads.get('CronJob/shop/report');
    const job = addWorkload('Job', 'shop', `report-${29381760 + ++serial}`, { created: ago(0), desired: 1, owner: 'report' });
    runJob(job.id);
    set('workload', { ...report, lastRun: ago(0) });
    for (const old of [...workloads.values()].filter((w) => w.owner === 'report').slice(0, -2)) {
      podsFor(old.id).forEach(forget);
      remove('workload', old);
    }
    wait(60_000, runReport);
  }

  function fill() {
    for (const id of ['shop', 'bank', 'lab', 'kube-system', 'default']) set('namespace', { id, name: id, phase: 'Active' });
    for (const name of ['node-a', 'node-b', 'node-c', 'node-d']) set('node', makeNode(name, { created: ago(30 * DAY) }));
    set('node', { ...nodes.get('node-c'), unschedulable: true });
    setNode('node-d', false); // before the pods, so that only the log-agent is there
    for (const [ns, kind, name, looks, fault = null] of START) {
      const workload = addWorkload(kind, ns, name, { desired: looks.length - looks.includes('leaving'), strategy: name === 'log-agent' ? 'OnDelete' : 'RollingUpdate' });
      hidden.get(workload.id).fault = fault;
      looks.forEach((look, i) => {
        const id = addPod(workload, look === 'leaving' ? 'ready' : look, { StatefulSet: i, DaemonSet: [...nodes.keys()][i] }[kind]);
        if (look === 'leaving') set('pod', { ...pods.get(id), phase: 'Terminating', ready: false }); // it hangs until "Fix everything"
        if (look === 'starting') wakeUp(id, 20_000);
        if (look === 'warming') wakeUp(id);
      });
    }
    addPod({ kind: 'Pod', ns: 'shop', name: 'debug-shell' }, 'ready');
    addPod({ kind: 'Node', ns: 'kube-system', name: 'kube-apiserver' }, 'ready', 'node-a');
    const broken = addWorkload('Job', 'lab', 'import', { desired: 1, failed: 1 });
    addPod(broken, 'failed');
    addWorkload('CronJob', 'shop', 'report', { schedule: '* * * * *', selector: {}, lastRun: ago(HOUR) });
    addPod(addWorkload('Job', 'shop', 'report-29381700', { created: ago(HOUR), desired: 1, succeeded: 1, owner: 'report' }), 'done');
    for (const service of [
      makeService('shop', 'web', { type: 'LoadBalancer', external: ['203.0.113.7'] }), makeService('shop', 'db', { clusterIP: 'None' }),
      makeService('shop', 'nobody'), makeService('bank', 'checkout'), makeService('bank', 'mailer'),
    ]) set('service', { ...service, created: ago(3 * DAY) });
    for (const pod of pods.values()) pods.set(pod.id, { ...pod, created: ago(2 * HOUR) });
    [...workloads.keys()].forEach(settle);
    wait(15_000, runReport);
  }

  function setNode(name, ready) {
    const status = ready ? { status: 'True', reason: 'KubeletReady', message: '' } : { status: 'Unknown', reason: 'NodeStatusUnknown', message: 'Kubelet stopped posting node status.' };
    set('node', { ...nodes.get(name), ready, conditions: [{ type: 'Ready', ...status, since: ago(0) }] });
    tell('Node', { name }, ready ? 'NodeReady' : 'NodeNotReady', `Node ${name} status is now: ${ready ? 'NodeReady' : 'NodeNotReady'}`, !ready);
    for (const pod of [...pods.values()].filter((p) => p.node === name && !leaving(p))) {
      const { look, workload } = about.get(pod.id);
      if (look === 'ready') set('pod', { ...pod, ready });
      else if (ready && ['starting', 'warming'].includes(look)) wakeUp(pod.id);
      settle(workload);
    }
  }

  // The buttons

  function causeTrouble() {
    const healthy = [...workloads.values()].filter((w) => w.kind === 'Deployment' && w.ns !== 'kube-system' && w.desired > 0 && !hidden.get(w.id).fault);
    if (!healthy.length) return;
    const { id } = pick(healthy), fault = pick(TROUBLE);
    if (['image', 'config', 'noroom'].includes(fault)) { change(id, {}, { fault }); return; } // a bad new version. The old pods stay
    hidden.get(id).fault = fault;
    for (const pod of podsFor(id)) step(pod.id, 'ready', fault === 'notready' ? 'warming' : fault);
  }

  function stopNode() {
    const usable = usableNodes();
    if (usable.length > 1) setNode(pick(usable).name, false); // new pods need one
  }

  function fixEverything() {
    for (const node of [...nodes.values()]) {
      if (node.unschedulable) set('node', { ...node, unschedulable: false });
      if (!node.ready) setNode(node.name, true);
    }
    podsFor('Deployment/bank/invoices').filter(leaving).forEach(forget);
    for (const [id, { fault }] of hidden) if (fault) change(id, {}, { fault: null });
    for (const pod of [...pods.values()].filter((p) => about.get(p.id).look === 'failed' && !leaving(p))) {
      runJob(about.get(pod.id).workload);
      shrink(pod);
    }
  }

  // Actions and logs

  function act({ verb, kind, ns, name, replicas, uid }) {
    const no = (code, message) => ({ ok: false, code, message });
    if (verb === 'delete' && kind === 'Pod') {
      const pod = pods.get(`${ns}/${name}`);
      if (!pod) return no('gone', `pods "${name}" not found`);
      if (pod.uid !== uid) return no('conflict', 'the uid is another one');
      if (!leaving(pod)) { shrink(pod); settle(about.get(pod.id).workload); }
      return { ok: true, generation: null };
    }
    if (!CONTROLLED.includes(kind) || !['scale', 'restart'].includes(verb) || (verb === 'scale' && kind === 'DaemonSet')) return no('invalid', 'this action does not exist for this kind');
    if (verb === 'scale' && !(Number.isInteger(replicas) && replicas >= 0 && replicas <= 500)) return no('invalid', 'replicas must be from 0 to 500');
    const workload = workloads.get(`${kind}/${ns}/${name}`);
    if (!workload) return no('gone', `"${name}" not found`);
    if (verb === 'restart') return { ok: true, generation: change(workload.id, {}, {}) };
    tell(kind, workload, 'ScalingReplicaSet', `Scaled from ${workload.desired} to ${replicas}`);
    return { ok: true, generation: change(workload.id, { desired: replicas }) };
  }

  function logs({ ns, pod: name, previous }, fn) {
    let stopped = false, count = 0;
    const send = (line) => { if (!stopped) fn(line); };
    const write = (text) => send({ container: 'app', time: ago(0), line: text });
    const request = () => write(`GET /items/${++count} 200 ${3 + Math.floor(random() * 20)} ms`);
    const end = (exitCode) => {
      if (exitCode) write(exitCode === 137 ? 'loading everything into memory' : 'fatal: cannot start');
      else write('all done');
      send({ container: 'app', end: { exitCode } });
    };
    const first = pods.get(`${ns}/${name}`);
    const more = () => {
      if (stopped) return;
      const pod = pods.get(`${ns}/${name}`);
      if (pod?.uid !== first.uid) { send({ container: '', note: `pods "${name}" not found`, code: 'gone' }); return; }
      const [container] = pod.containers;
      if (container.state !== 'running') { end(container.exitCode ?? container.lastExitCode); return; }
      request();
      wait(1000, more);
    };
    wait(50, () => {
      send({ reset: true });
      if (!first) { send({ container: '', note: `pods "${name}" not found`, code: 'gone' }); return; }
      const [container] = first.containers;
      if (previous && container.lastExitCode === null) send({ container: 'app', note: 'previous terminated container "app" not found', code: 'other' });
      else if (previous || container.state === 'terminated') end(container.lastExitCode ?? container.exitCode);
      else if (container.state === 'waiting' && container.lastExitCode === null) send({ container: 'app', note: 'the container has not started', code: 'notstarted' });
      else {
        if (container.state === 'running') for (let i = 0; i < 40; i++) request();
        more();
      }
    });
    return () => { stopped = true; };
  }

  // One box of "cart" is almost full, so that the gull has something to say about it.
  const almostFull = (pod) => (pod.owner === 'cart' && podsFor(about.get(pod.id).workload)[0].id === pod.id ? .93 : undefined);
  const measure = () => ({ kind: 'usage', type: 'SET', object: makeUsage([...pods.values()], [...nodes.values()], now(), almostFull) });
  function measureAgain() {
    emit(measure());
    wait(USAGE_MS, measureAgain);
  }

  function sendAll(fn) {
    fn({ kind: 'link', type: 'UP' });
    for (const [kind, map] of Object.entries(maps)) {
      map.forEach((object) => fn({ kind, type: 'SET', object }));
      if (kind === 'workload') WORKLOAD_KINDS.forEach((source) => fn({ kind, type: 'SYNCED', source }));
      else fn({ kind, type: 'SYNCED' });
    }
    fn(measure());
  }

  fill();
  wait(USAGE_MS, measureAgain);
  return {
    name: 'Demo cluster', demo: true, writable: true, ns: '',
    subscribe(fn) {
      let stopped = false;
      wait(0, () => { if (!stopped) { sendAll(fn); listeners.add(fn); } });
      return () => { stopped = true; listeners.delete(fn); };
    },
    logs,
    act: (action) => new Promise((resolve) => { wait(300, () => resolve(act(action))); }),
    tools: [{ label: 'Cause trouble', run: causeTrouble }, { label: 'Stop a node', run: stopNode }, { label: 'Fix everything', run: fixEverything }],
    close() {
      closed = true;
      listeners.clear();
      timers.forEach((timer) => clearTimeout(timer));
    },
  };
}
