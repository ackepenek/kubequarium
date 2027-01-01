// A pretend cluster that heals itself like a real one: it makes missing pods again, replaces them step by step
// after a new version, and stops there if the new ones do not work. Same API as live-source.js.
import {
  createRevisions, hashLabels, makeContainer, makeIngress, makeNode, makePod, makeService, makeTemplate, makeUsage, makeWorkload, refusal, updateHashOf, USAGE_MS,
} from './fixtures.js';
import { ingressObject, nodeObject, podObject, pretendAnswer, pretendConfigMaps, serviceObject, workloadObject } from './pretend-objects.js';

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

// A drain meets this disruption budget: for a time it lets no pod of db go. Then somebody allows one at a time.
const BUDGET = { workload: 'StatefulSet/shop/db', strictMs: 12_000, strict: 3, needs: 2 };
const LOCAL_DATA = ['cart', 'search']; // their pods have a volume of the kind emptyDir

// For the map: good ways, and each break once. mail has no selector, and db has no ingress.
const WEB = makeService('shop', 'web', { type: 'LoadBalancer', external: ['203.0.113.7'] });
const SERVICES = [
  WEB, makeService('shop', 'db', { clusterIP: 'None' }), makeService('shop', 'nobody', { selector: { app: 'card' } }), makeService('shop', 'cart'), makeService('shop', 'search'),
  makeService('shop', 'mail', { type: 'ExternalName', clusterIP: '', external: ['mail.example.com'], selector: {}, ports: [] }),
  makeService('bank', 'checkout'), makeService('bank', 'mailer'), makeService('bank', 'invoices'),
];
const INGRESSES = [
  makeIngress('shop', 'web', [['shop.example', '/', 'web']], { tls: [{ hosts: ['shop.example'] }] }),
  makeIngress('shop', 'tools', [['tools.shop.example', '/cart', 'cart'], ['tools.shop.example', '/search', 'search']]),
  makeIngress('shop', 'old-checkout', [['old.shop.example', '/pay', 'payments']]), // no such service
  makeIngress('shop', 'gift-cards', [['gifts.shop.example', '/', 'nobody']]), // no pod matches
  makeIngress('bank', 'checkout', [['pay.bank.example', '/', 'checkout']], { tls: [{ hosts: ['*.bank.example'] }] }),
  makeIngress('bank', 'mail', [['mail.bank.example', '/', 'mailer']]), // no pod is ready
  makeIngress('bank', 'invoices', [['bank.example', '/invoices', 'invoices', '8080']]), // no such port
];
// What "Fix everything" does with them.
const REPAIRED = [
  WEB, makeService('shop', 'nobody', { selector: { app: 'cart' } }), makeService('shop', 'payments', { selector: { app: 'cart' } }),
  makeService('bank', 'invoices', { ports: [{ name: 'http', port: 8080, target: 'http', nodePort: 0, protocol: 'TCP' }] }),
];

const NO_ROOM_MI = 512 * 1024; // no node has this much memory
// What each version changed, the oldest first. The last one runs now. tag: of the image. All others have only one version.
const PAST = {
  web: [{ tag: '1.3.0', memLimitMi: 128, cause: 'first shop' }, { tag: '1.4.0', cause: 'new front page' }, { env: ['PORT', 'PAYMENT_URL'] }, { memLimitMi: 256, cause: 'more memory for the sale' }],
  cart: [{ tag: '1.3.2' }, { tag: '1.4.0' }],
  db: [{ tag: '1.3.0', memLimitMi: 128 }, { memLimitMi: 256 }, { tag: '1.4.0', cause: 'security update' }],
  'log-agent': [{ tag: '1.3.0' }, { tag: '1.4.0', env: ['PORT', 'LOG_LEVEL'] }],
  hungry: [{ memLimitMi: 512 }, { memLimitMi: 256, cause: 'save memory' }],
  typo: [{ tag: '1.3.0' }, { tag: '1.4.0' }, { tag: 'no-such-version' }],
  forgetful: [{}, { env: ['PORT', 'app-config'] }],
  giant: [{}, { memRequestMi: NO_ROOM_MI }],
};
const setTag = (template, tag) => ({ ...template, image: template.image.replace(/[^:]*$/, tag) });
const nextTag = (template) => setTag(template, template.image.replace(/.*:/, '').replace(/\d+$/, (n) => Number(n) + 1));

// A bad new version, for "Cause trouble".
const SPOIL = {
  image: (template) => setTag(template, 'no-such-version'),
  config: (template) => ({ ...template, env: [...template.env, 'app-config'] }),
  noroom: (template) => ({ ...template, memRequestMi: NO_ROOM_MI }),
};
// The version that repairs it. good: the template of the newest version without a fault, if there is one.
const REPAIR = {
  image: (template, good) => setTag(template, good ? good.image.replace(/.*:/, '') : '1.4.0'),
  config: (template) => ({ ...template, env: template.env.filter((name) => name !== 'app-config') }),
  noroom: (template) => ({ ...template, memRequestMi: 128 }),
  oom: (template) => ({ ...template, memLimitMi: template.memLimitMi * 2 }),
};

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
  nonode: () => ({ ...waiting(''), node: '', reason: 'Unschedulable', message: '0/4 nodes are available: they are closed for new pods, or do not answer.' }),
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
  nonode: ['FailedScheduling', '0/4 nodes are available: they are closed for new pods, or do not answer.'],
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
  const maps = { namespace: new Map(), node: new Map(), service: new Map(), ingress: new Map(), event: new Map(), workload: new Map(), pod: new Map() };
  const { node: nodes, workload: workloads, pod: pods, event: events } = maps;
  const hidden = new Map(); // workload id -> { revisions, waiting: accepted changes that are not visible yet, held: while it is paused, how many pods of each revision }
  const about = new Map(); // pod id -> { look, made: its revision, workload: id or '', place }
  const listeners = new Set(), timers = new Set();
  let serial = 0, closed = false, budgetAsked = null; // budgetAsked: when somebody first wanted to evict a pod with the budget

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
    const { image, memLimitMi, memRequestMi } = about.get(pod.id).made.template;
    const { id, uid, ns, name, owner, ownerKind, node, labels, created, restartPolicy } = pod;
    const next = makePod(ns, name, {
      id, uid, owner, ownerKind, node, labels, created, restartPolicy, ip: changes.phase === 'Pending' ? '' : pod.ip || `10.1.${serial >> 8}.${serial & 255}`,
      containers: [makeContainer({ ...container, image, memLimitMi, memRequestMi })], ...changes,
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
  function addPod({ id: workload, kind, ns, name: owner }, look, place, made = hidden.get(workload)?.revisions.now || { template: makeTemplate(owner), fault: null }, on = '') {
    const code = (++serial * 7919 + 46656).toString(36).slice(-5);
    const name = { StatefulSet: `${owner}-${place}`, Deployment: `${owner}-${made.hash}-${code}`, Pod: owner, Node: `${owner}-${place}` }[kind] || `${owner}-${code}`;
    const id = `${ns}/${name}`;
    const node = nodes.has(place) ? place : on || pick(usableNodes())?.name || '';
    about.set(id, { look, made, workload: workloads.has(workload) ? workload : '', place });
    show({
      id, uid: `demo-${serial}`, ns, name, owner, ownerKind: kind, node, labels: { app: owner, ...(CONTROLLED.includes(kind) && hashLabels(kind, owner, made)) }, created: ago(0), ip: '',
      restartPolicy: kind === 'Job' ? 'Never' : 'Always',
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
    const { fault } = about.get(id).made;
    const warmUp = () => { if (fault !== 'notready') wait(1500, () => step(id, 'warming', 'ready')); };
    if (about.get(id).look === 'warming') warmUp();
    else wait(ms, () => { if (step(id, 'starting', BAD_START.includes(fault) ? fault : 'warming')) warmUp(); });
  }

  function grow(workload, place, made = hidden.get(workload.id).revisions.now) {
    const look = made.fault === 'noroom' ? 'noroom' : nodes.has(place) || usableNodes().length ? 'starting' : 'nonode';
    const id = addPod(workload, look, place, made);
    if (look === 'starting') wakeUp(id);
  }

  // Pods that waited for a node get one.
  function placeWaiting() {
    if (!usableNodes().length) return;
    for (const pod of [...pods.values()].filter((p) => about.get(p.id).look === 'nonode' && !leaving(p))) {
      show({ ...pod, node: pick(usableNodes()).name }, 'starting');
      wakeUp(pod.id);
    }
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
    if (workload.paused) settlePaused(workload); else if (workload.kind === 'Deployment') settleDeployment(workload); else settlePlaces(workload);
    const own = livePods(id), ready = own.filter((pod) => pod.ready).length, { now: made } = hidden.get(id).revisions;
    set('workload', {
      ...workload, replicas: own.length, ready, available: ready, updated: own.filter((pod) => !isOld(pod)).length,
      images: [made.template.image], updateHash: updateHashOf(workload, made),
    });
  }

  const livePods = (id) => podsFor(id).filter((pod) => !leaving(pod));
  const madeFrom = (pod) => about.get(pod.id).made;
  const isOld = (pod) => madeFrom(pod) !== hidden.get(about.get(pod.id).workload).revisions.now;

  // No pod is replaced, but each version keeps its number of pods.
  function settlePaused(workload) {
    const own = livePods(workload.id);
    for (const [made, wanted] of hidden.get(workload.id).held) {
      const mine = own.filter((pod) => madeFrom(pod) === made).sort((a, b) => a.ready - b.ready);
      mine.slice(0, Math.max(0, mine.length - wanted)).forEach(shrink);
      for (let i = mine.length; i < wanted; i++) grow(workload, undefined, made);
    }
  }
  // Scale while it is paused: the version with the most pods gets more or loses some.
  function holdMore({ held, revisions }, from, to) {
    if (!to) held.forEach((n, made) => held.set(made, 0));
    else if (!from) held.set(revisions.now, to);
    else for (let left = Math.abs(to - from); left > 0; left--) {
      const [made, n] = [...held].reduce((most, entry) => (entry[1] > most[1] ? entry : most));
      held.set(made, Math.max(0, n + Math.sign(to - from)));
    }
  }

  // One more pod than wanted, and never fewer that work.
  function settleDeployment(workload) {
    const own = livePods(workload.id), old = own.filter(isOld);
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

  // As in a real cluster, the page sees the change a moment after the answer. release(revisions) adds a new version.
  function change(id, fields, release) {
    const secret = hidden.get(id);
    const generation = workloads.get(id).generation + ++secret.waiting;
    wait(500, () => {
      const workload = workloads.get(id);
      secret.waiting--;
      release?.(secret.revisions);
      if (fields.paused) {
        secret.held = new Map([[secret.revisions.now, 0]]);
        for (const pod of livePods(id)) secret.held.set(madeFrom(pod), (secret.held.get(madeFrom(pod)) || 0) + 1);
      }
      if (workload.paused && 'desired' in fields) holdMore(secret, workload.desired, fields.desired);
      workloads.set(id, { ...workload, ...fields, generation: workload.generation + 1, observedGeneration: workload.generation + 1 });
      settle(id);
    });
    return generation;
  }

  function addWorkload(kind, ns, name, changes) {
    const workload = makeWorkload(kind, ns, name, { uid: `demo-${++serial}`, created: ago(3 * DAY), images: [`registry.example/${name}:1.4.0`], ...changes });
    if (CONTROLLED.includes(kind)) hidden.set(workload.id, { revisions: pastOf(kind, name), waiting: 0, held: null });
    set('workload', workload);
    return workload;
  }

  function pastOf(kind, name) {
    const revisions = createRevisions(kind, name), past = PAST[name] || [{}];
    let template = makeTemplate(name);
    past.forEach(({ tag, cause, ...changes }, i) => {
      template = { ...template, ...changes };
      if (tag) template = setTag(template, tag);
      revisions.add(template, ago(3 * DAY * (1 - i / past.length)), { cause });
    });
    return revisions;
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
      const generation = PAST[name]?.length || 1;
      const workload = addWorkload(kind, ns, name, {
        desired: looks.length - looks.includes('leaving'), strategy: name === 'log-agent' ? 'OnDelete' : 'RollingUpdate', generation, observedGeneration: generation,
      });
      hidden.get(workload.id).revisions.now.fault = fault;
      looks.forEach((look, i) => {
        // The pods of db are on both usable nodes, so the drain of each one meets the budget.
        const id = addPod(workload, look === 'leaving' ? 'ready' : look, { StatefulSet: i, DaemonSet: [...nodes.keys()][i] }[kind], undefined, kind === 'StatefulSet' ? ['node-a', 'node-b'][i % 2] : '');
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
    for (const service of SERVICES) set('service', { ...service, created: ago(3 * DAY) });
    for (const ingress of INGRESSES) set('ingress', { ...ingress, created: ago(3 * DAY) });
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
    if (ready) placeWaiting();
  }

  // The buttons

  function causeTrouble() {
    const healthy = [...workloads.values()].filter((w) => w.kind === 'Deployment' && w.ns !== 'kube-system' && w.desired > 0 && !w.paused && !hidden.get(w.id).revisions.now.fault);
    if (!healthy.length) return;
    const { id } = pick(healthy), fault = pick(TROUBLE);
    if (SPOIL[fault]) { // a bad new version. The old pods stay
      change(id, {}, (revisions) => revisions.add(SPOIL[fault](revisions.now.template), ago(0), { fault }));
      return;
    }
    hidden.get(id).revisions.now.fault = fault;
    for (const pod of podsFor(id).filter((p) => !isOld(p))) step(pod.id, 'ready', fault === 'notready' ? 'warming' : fault);
  }

  function repair(revisions) {
    const { template, fault } = revisions.now;
    if (fault) revisions.add((REPAIR[fault] || nextTag)(template, revisions.find((r) => !r.fault)?.template), ago(0), { cause: 'repaired' });
  }

  function stopNode() {
    const usable = usableNodes();
    if (usable.length > 1) setNode(pick(usable).name, false); // new pods need one
  }

  // The service of the shop looks for other pods, as after a typing mistake in its selector.
  const cutRope = () => set('service', { ...maps.service.get('shop/web'), selector: { app: 'wep' } });

  function fixEverything() {
    for (const service of REPAIRED) set('service', { ...service, created: maps.service.get(service.id)?.created || ago(0) });
    for (const node of [...nodes.values()]) {
      if (node.unschedulable) set('node', { ...node, unschedulable: false });
      if (!node.ready) setNode(node.name, true);
    }
    placeWaiting();
    podsFor('Deployment/bank/invoices').filter(leaving).forEach(forget);
    for (const [id, { revisions }] of hidden) {
      const { paused } = workloads.get(id);
      if (paused || revisions.now.fault) change(id, paused ? { paused: false } : {}, revisions.now.fault ? repair : undefined);
    }
    for (const pod of [...pods.values()].filter((p) => about.get(p.id).look === 'failed' && !leaving(p))) {
      runJob(about.get(pod.id).workload);
      shrink(pod);
    }
  }

  // Actions and logs

  const nodeUid = ({ name }) => `demo-${name}`;
  function closeNode({ verb, name, uid }, no) {
    const node = nodes.get(name), unschedulable = verb === 'cordon';
    if (!node) return no('gone', `nodes "${name}" not found`);
    if (nodeUid(node) !== uid) return no('conflict', 'the uid is another one');
    if (node.unschedulable !== unschedulable) {
      set('node', { ...node, unschedulable });
      tell('Node', node, unschedulable ? 'NodeNotSchedulable' : 'NodeSchedulable', `Node ${name} status is now: ${unschedulable ? 'NodeNotSchedulable' : 'NodeSchedulable'}`);
      placeWaiting();
    }
    return { ok: true, generation: null };
  }

  // The words of Kubernetes when a disruption budget says no, or ''.
  function budgetSaysNo(pod) {
    const { workload } = about.get(pod.id);
    if (workload !== BUDGET.workload || !pod.ready) return '';
    budgetAsked ??= now();
    const needs = now() - budgetAsked < BUDGET.strictMs ? BUDGET.strict : BUDGET.needs, healthy = livePods(workload).filter((p) => p.ready).length;
    return healthy > needs ? '' : `Cannot evict pod as it would violate the pod's disruption budget. The disruption budget db needs ${needs} healthy pods and has ${healthy} currently`;
  }

  function act(action) {
    const { verb, kind, ns, name, replicas, uid } = action;
    const no = (code, message) => ({ ok: false, code, message });
    if (['cordon', 'uncordon'].includes(verb) && kind === 'Node') return closeNode(action, no);
    if (['delete', 'evict'].includes(verb) && kind === 'Pod') {
      const pod = pods.get(`${ns}/${name}`);
      if (!pod) return no('gone', `pods "${name}" not found`);
      if (pod.uid !== uid) return no('conflict', 'the uid is another one');
      const why = verb === 'evict' && !leaving(pod) && budgetSaysNo(pod);
      if (why) return no('budget', why);
      if (!leaving(pod)) { shrink(pod); settle(about.get(pod.id).workload); }
      return { ok: true, generation: null };
    }
    if (!CONTROLLED.includes(kind) || !['scale', 'restart', 'rollback', 'pause', 'resume'].includes(verb) || (verb === 'scale' && kind === 'DaemonSet')) return no('invalid', 'this action does not exist for this kind');
    if (verb === 'scale' && !(Number.isInteger(replicas) && replicas >= 0 && replicas <= 500)) return no('invalid', 'replicas must be from 0 to 500');
    const workload = workloads.get(`${kind}/${ns}/${name}`);
    if (!workload) return no('gone', `"${name}" not found`);
    const done = (fields, release) => ({ ok: true, generation: change(workload.id, fields, release) });
    if (verb === 'scale') {
      tell(kind, workload, 'ScalingReplicaSet', `Scaled from ${workload.desired} to ${replicas}`);
      return done({ desired: replicas });
    }
    const { revisions, waiting: coming } = hidden.get(workload.id);
    const refused = refusal(action, { ...workload, generation: workload.generation + coming }, revisions);
    if (refused) return no(refused.code, refused.message);
    if (verb === 'restart') return done({}, (all) => all.add({ ...all.now.template, restartedAt: ago(0) }, ago(0), { fault: all.now.fault }));
    if (verb === 'rollback') {
      const { template, fault } = revisions.find((r) => r.revision === action.revision);
      return done({}, (all) => all.add(template, ago(0), { fault }));
    }
    const paused = verb === 'pause';
    return workload.paused === paused && !coming ? { ok: true, generation: workload.generation } : done({ paused });
  }

  function history({ kind, ns, name }) {
    const id = `${kind}/${ns}/${name}`, workload = workloads.get(id);
    if (!CONTROLLED.includes(kind)) return { ok: false, code: 'invalid', message: 'this kind has no history' };
    return workload ? { ok: true, history: hidden.get(id).revisions.history(workload) } : { ok: false, code: 'gone', message: `"${name}" not found` };
  }

  const config = pretendConfigMaps(ago(3 * DAY));
  const OBJECTS = {
    Pod: ({ ns, name }) => { const pod = pods.get(`${ns}/${name}`); return pod && podObject(pod, LOCAL_DATA.includes(pod.owner)); },
    Node: ({ name }) => { const node = nodes.get(name); return node && nodeObject(node, nodeUid(node)); },
    Service: ({ ns, name }) => { const service = maps.service.get(`${ns}/${name}`); return service && serviceObject(service); },
    Ingress: ({ ns, name }) => { const ingress = maps.ingress?.get(`${ns}/${name}`); return ingress && ingressObject(ingress); },
    ConfigMap: ({ ns, name }) => config.find(ns, name),
  };
  function object(target, values) {
    const { kind, ns, name } = target, workload = workloads.get(`${kind}/${ns}/${name}`), found = OBJECTS[kind] ? OBJECTS[kind](target) : workload && workloadObject(workload);
    return found ? { ok: true, object: pretendAnswer(found, values) } : { ok: false, code: 'gone', message: `"${name}" not found` };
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
    history: (workload) => new Promise((resolve) => { wait(300, () => resolve(history(workload))); }),
    object: (target, values = false) => new Promise((resolve) => { wait(200, () => resolve(object(target, values))); }),
    configMaps: ({ ns = '' } = {}) => new Promise((resolve) => { wait(300, () => resolve({ ok: true, list: config.list(ns) })); }),
    tools: [{ label: 'Cause trouble', run: causeTrouble }, { label: 'Stop a node', run: stopNode }, { label: 'Cut a rope', run: cutRope }, { label: 'Fix everything', run: fixEverything }],
    close() {
      closed = true;
      listeners.clear();
      timers.forEach((timer) => clearTimeout(timer));
    },
  };
}
