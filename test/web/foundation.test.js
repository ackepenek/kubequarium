import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock, test } from 'node:test';
import { figure } from '../../web/figure.js';
import { createFixtureSource, makeContainer, makeNode, makePod, makeService, makeWorkload } from '../../web/fixtures.js';
import { KIND_NAMES, kindIcon } from '../../web/kind-icons.js';
import { createNav } from '../../web/nav.js';
import { culprit, find, isProblem, matches, nextCheck, nodeState, podsOf, podsOfService, podState, rawReason, servicesOf, STATES, stateText, workloadOf, worst } from '../../web/state.js';
import { createStore } from '../../web/store.js';
import { age, bytes, kubectl, splitName } from '../../web/ui.js';

const T0 = Date.parse('2026-01-02T12:00:00Z');
const at = (seconds) => new Date(T0 + seconds * 1000).toISOString();
const set = (kind, object) => ({ kind, type: 'SET', object });
const FORBIDDEN = { code: 'forbidden', text: 'no' }, UNREACHABLE = { code: 'unreachable', text: 'timeout' };

function clock(t) {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0 });
  t.after(() => mock.timers.reset());
}
// In small steps, because a timer that is made during a tick starts at the end of it.
const pass = (ms) => { for (let i = 0; i < ms; i += 50) mock.timers.tick(50); };
function filledStore(source) {
  const store = createStore();
  source.subscribe(store.apply);
  mock.timers.tick(200);
  return store;
}

// ---- states ----

test('podState names the problems of the test cluster', () => {
  const store = createStore();
  const pod = (changes) => podState(makePod('trouble', 'x', changes), T0, store);
  assert.equal(pod({ ready: false, reason: 'CrashLoopBackOff' }), 'crash');
  assert.equal(pod({ ready: false, reason: 'OOMKilled' }), 'oom');
  for (const reason of ['ImagePullBackOff', 'ErrImagePull', 'InvalidImageName', 'ErrImageNeverPull']) assert.equal(pod({ phase: 'Pending', ready: false, reason }), 'image');
  assert.equal(pod({ phase: 'Pending', ready: false, reason: 'CreateContainerConfigError' }), 'config');
  assert.equal(pod({ phase: 'Pending', ready: false, reason: 'Unschedulable' }), 'noroom');
  assert.equal(pod({ ready: false, reason: 'Unhealthy', notReadySince: at(-31) }), 'notready');
  assert.equal(pod({ ready: false, reason: 'Unhealthy', notReadySince: at(-29) }), 'warming');
  assert.equal(pod({ ready: false, reason: 'Evicted', phase: 'Failed' }), 'failed');
  assert.equal(pod({ ready: false, phase: 'Pending' }), 'starting');
  assert.equal(pod({ ready: false, phase: 'Succeeded' }), 'done');
  assert.equal(pod({ phase: 'Terminating', reason: 'CrashLoopBackOff' }), 'leaving');
  assert.equal(pod({}), 'ready');
  store.apply(set('node', makeNode('node-a', { ready: false })));
  assert.equal(pod({}), 'unknown');
});

test('a crash loop keeps its name all the time', () => {
  for (const [exitCode, reason, state, label] of [[3, 'Error', 'crash', 'Keeps crashing'], [137, 'OOMKilled', 'oom', 'Out of memory'], [0, 'Completed', 'crash', 'Keeps stopping']]) {
    const loop = (container, changes) => makePod('trouble', 'x', { ready: false, containers: [makeContainer({ ready: false, restarts: 5, lastExitCode: exitCode, lastReason: reason, ...container })], ...changes });
    // convert.go gives a pod that ended with 0 no reason, or "Unhealthy"
    const stopped = loop({ state: 'terminated', exitCode, reason }, exitCode ? { reason } : { reason: 'Unhealthy', notReadySince: at(0) });
    const waits = loop({ state: 'waiting', reason: 'CrashLoopBackOff' }, { reason: reason === 'OOMKilled' ? reason : 'CrashLoopBackOff' });
    const runs = loop({ state: 'running', startedAt: at(300) }, { reason: 'Unhealthy', notReadySince: at(0) });
    const seen = [[stopped, 0], [waits, 1], [waits, 299], [runs, 301], [runs, 305], [stopped, 306]].map(([pod, second]) => {
      const now = T0 + second * 1000;
      return `${podState(pod, now)} ${stateText(pod, now)}`;
    });
    assert.deepEqual(new Set(seen), new Set([`${state} ${label}`]));
    assert.equal(rawReason(runs, T0 + 301_000), 'Unhealthy');
  }
});

test('a sidecar that keeps stopping counts, finished containers do not', () => {
  const stopped = { ready: false, state: 'terminated', exitCode: 0, reason: 'Completed', restarts: 2, lastExitCode: 1, lastReason: 'Error' };
  const main = makeContainer({ name: 'main', startedAt: at(-900) });
  const pod = (container, changes) => makePod('shop', 'x', { containers: [makeContainer({ ...stopped, ...container }), main], ...changes });

  const sidecar = pod({ name: 'proxy', init: true, restartPolicy: 'Always' }, { restartPolicy: 'OnFailure' });
  assert.equal(podState(sidecar, T0), 'crash');
  assert.equal(stateText(sidecar, T0), 'Keeps stopping');
  assert.equal(culprit(sidecar, T0).name, 'proxy');
  assert.equal(podState(pod({ init: true }), T0), 'ready');
  assert.equal(podState(pod({}, { restartPolicy: 'OnFailure' }), T0), 'ready');
  assert.equal(podState(pod({ restartPolicy: 'Never' }), T0), 'ready');
  assert.equal(podState(pod({}, { restartPolicy: 'Always' }), T0), 'crash');
  assert.equal(podState(pod({ restarts: 1 }), T0), 'ready');
});

test('the store tells when a state changes without a message', (t) => {
  clock(t);
  const store = createStore(), calls = [];
  const pod = makePod('shop', 'x', { containers: [makeContainer({ restarts: 3, startedAt: at(-10), lastExitCode: 1, lastReason: 'Error' })] });
  assert.equal(nextCheck(pod, T0), T0 + 50_000);
  store.apply(set('pod', pod));
  store.on((changed) => calls.push([...changed]));
  mock.timers.tick(10);
  assert.equal(podState(pod, Date.now(), store), 'crash');
  assert.deepEqual(calls, [['pod']]);
  mock.timers.tick(50_200);
  assert.equal(podState(pod, Date.now(), store), 'ready');
  assert.deepEqual(calls, [['pod'], ['pod']]);
  assert.equal(nextCheck(pod, Date.now()), null);
});

test('worst, nodeState and isProblem', () => {
  assert.equal(worst(['ready', 'done', 'notready', 'crash']), 'crash');
  assert.equal(worst(['done', 'ready', 'starting']), 'starting');
  assert.equal(worst([]), null);
  assert.deepEqual(Object.keys(STATES).filter(isProblem), ['unknown', 'noroom', 'image', 'config', 'oom', 'crash', 'notready', 'failed']);
  assert.deepEqual(nodeState(makeNode('n', { unschedulable: true, conditions: [{ type: 'DiskPressure', status: 'True' }] })), { tone: 'warn', text: 'No new pods, Low on disk' });
  assert.equal(nodeState(makeNode('n', { ready: false, unschedulable: true })).tone, 'bad');
});

// ---- store ----

test('the order of the connection states', () => {
  const store = createStore();
  const kinds = ['namespace', 'node', 'service', 'event', 'pod'], sources = ['Deployment', 'StatefulSet', 'DaemonSet', 'Job', 'CronJob'];
  const phase = (...messages) => { messages.forEach(store.apply); return store.status.phase; };
  const error = (kind, object) => ({ kind, type: 'ERROR', object });
  const syncAll = () => [...kinds.map((kind) => ({ kind, type: 'SYNCED' })), ...sources.map((source) => ({ kind: 'workload', type: 'SYNCED', source }))];
  const up = { kind: 'link', type: 'UP' }, down = { kind: 'link', type: 'DOWN' };

  assert.equal(phase(), 'loading');
  assert.equal(phase(up, error('pod', UNREACHABLE)), 'noanswer');
  assert.equal(phase(up, error('cluster', UNREACHABLE)), 'noanswer');
  assert.equal(phase(up, error('cluster', { code: 'unauthorized', text: '' })), 'login');
  assert.equal(phase(up), 'loading');
  assert.equal(phase(...syncAll()), 'live');
  assert.equal(store.status.since, null);
  assert.equal(phase(error('service', FORBIDDEN)), 'partly');
  assert.equal(phase(error('pod', { code: 'outside', text: '' })), 'namespace');
  assert.equal(phase(error('pod', UNREACHABLE)), 'stale');
  assert.ok(store.status.since instanceof Date);
  assert.equal(phase(error('node', { code: 'unauthorized', text: '' })), 'login');
  assert.equal(phase(down), 'down');
  assert.equal(phase(up), 'loading');
  // a forbidden kind is settled: it does not keep the app in "Reading"
  assert.equal(phase(error('node', FORBIDDEN), { kind: 'workload', type: 'ERROR', source: 'StatefulSet', object: FORBIDDEN },
    ...syncAll().filter((m) => m.kind !== 'node' && m.source !== 'StatefulSet')), 'partly');
  assert.equal(phase({ kind: 'node', type: 'OK' }), 'loading');
  assert.equal(phase({ kind: 'node', type: 'SYNCED' }, { kind: 'workload', type: 'OK', source: 'StatefulSet' }, { kind: 'workload', type: 'SYNCED', source: 'StatefulSet' }), 'live');
  // an error after SYNCED, and then OK: the data is still complete
  assert.equal(phase(error('pod', UNREACHABLE), { kind: 'pod', type: 'OK' }), 'live');
});

test('after a new connection each source cleans up alone', () => {
  const store = createStore();
  const [web, old, db, job] = [makeWorkload('Deployment', 'shop', 'web'), makeWorkload('Deployment', 'shop', 'old'), makeWorkload('StatefulSet', 'shop', 'db'), makeWorkload('Job', 'shop', 'job')];
  [web, old, db, job].forEach((w) => store.apply(set('workload', w)));
  store.apply({ kind: 'link', type: 'UP' });
  store.apply({ kind: 'workload', type: 'ERROR', source: 'StatefulSet', object: FORBIDDEN });
  store.apply(set('workload', web));
  assert.equal(store.workloads.size, 4);
  store.apply({ kind: 'workload', type: 'SYNCED', source: 'Deployment' });
  assert.deepEqual([...store.workloads.keys()], [web.id, db.id, job.id]);
  store.apply({ kind: 'workload', type: 'SYNCED', source: 'Job' });
  assert.deepEqual([...store.workloads.keys()], [web.id, db.id]);
});

test('listeners hear at most every 100 ms, and clear() at once', (t) => {
  clock(t);
  const store = createStore(), calls = [];
  const off = store.on((changed) => calls.push([...changed].sort().join()));
  for (let i = 0; i < 10; i++) { store.apply(set('pod', makePod('shop', `p${i}`))); mock.timers.tick(30); }
  assert.ok(calls.length >= 3 && calls.length <= 4, `${calls.length} calls`);
  store.apply(set('node', makeNode('n')));
  calls.length = 0;
  store.clear();
  assert.deepEqual(calls, ['event,ingress,namespace,node,pod,service,status,usage,workload']);
  assert.equal(store.pods.size + store.nodes.size, 0);
  mock.timers.tick(500);
  assert.equal(calls.length, 1);
  off();
  store.apply(set('pod', makePod('shop', 'late')));
  mock.timers.tick(500);
  assert.equal(calls.length, 1);
});

// ---- who belongs to whom, and search ----

test('pods find their workload and services', () => {
  const store = createStore();
  store.apply(set('workload', makeWorkload('CronJob', 'shop', 'report')));
  store.apply(set('workload', makeWorkload('Job', 'shop', 'report-1', { owner: 'report' })));
  store.apply(set('service', makeService('shop', 'web')));
  store.apply(set('service', makeService('shop', 'all', { selector: {} })));
  const pods = {
    job: makePod('shop', 'report-1-x', { owner: 'report-1', ownerKind: 'Job', created: at(5) }),
    web: makePod('shop', 'web-1', { owner: 'web', ownerKind: 'Deployment', labels: { app: 'web' }, created: at(5) }),
    older: makePod('shop', 'web-2', { owner: 'web', ownerKind: 'Deployment', created: at(1) }),
    fixed: makePod('kube-system', 'etcd-node-a', { owner: 'etcd', ownerKind: 'Node' }),
    other: makePod('trouble', 'web-1', { labels: { app: 'web' } }),
  };
  Object.values(pods).forEach((pod) => store.apply(set('pod', pod)));
  assert.equal(workloadOf(pods.job, store).id, 'CronJob/shop/report');
  assert.deepEqual(podsOf('CronJob/shop/report', store), [pods.job]);
  assert.deepEqual(podsOf('Job/shop/report-1', store), [pods.job]);
  assert.deepEqual(podsOf('Deployment/shop/web', store), [pods.older, pods.web]);
  assert.equal(workloadOf(pods.web, store).workload, null);
  assert.equal(workloadOf(pods.fixed, store).id, 'Pod/kube-system/etcd-node-a');
  assert.deepEqual(servicesOf(pods.web, store).map((s) => s.name), ['web']);
  assert.deepEqual(podsOfService(store.services.get('shop/web'), store), [pods.web]);
  assert.equal(find({ kind: 'cronjob', ns: 'shop', name: 'report' }, store).kind, 'CronJob');
  assert.equal(find({ kind: 'pod', ns: 'shop', name: 'nope' }, store), null);
});

test('namespace, search and filter', () => {
  const store = createStore();
  const pod = makePod('shop', 'web-1', { owner: 'web', ownerKind: 'Deployment', reason: 'ImagePullBackOff', phase: 'Pending', ready: false });
  const workload = makeWorkload('Deployment', 'shop', 'web');
  store.apply(set('pod', pod));
  const hit = (kind, object, route) => matches(kind, object, { ns: '', q: '', filter: '', ...route }, store, T0);
  assert.ok(hit('pod', pod, { ns: 'shop', q: ' WEB missing ', filter: 'problems' }));
  assert.ok(!hit('pod', pod, { q: 'web ready' }));
  assert.ok(!hit('pod', pod, { ns: 'other' }));
  assert.ok(!hit('pod', pod, { filter: 'finished' }));
  assert.ok(hit('workload', workload, { filter: 'problems', q: 'missing' }));
  assert.ok(!hit('workload', workload, { filter: 'job' }));
  assert.ok(hit('node', makeNode('a'), { ns: 'shop' }));
});

// ---- address ----

function fakeWindow(hash = '') {
  const listeners = [], store = {}, log = [];
  const win = {
    location: { hash }, log,
    history: { pushState: (a, b, url) => { log.push('push'); win.location.hash = url; }, replaceState: (a, b, url) => { log.push('replace'); win.location.hash = url; } },
    sessionStorage: { getItem: (name) => store[name] ?? null, setItem: (name, value) => { store[name] = value; } },
    addEventListener: (name, fn) => listeners.push(fn),
    type: (text) => { win.location.hash = text; listeners.forEach((fn) => fn()); },
  };
  return win;
}

test('the address holds the place', () => {
  const win = fakeWindow('#c=arn:aws:eks:eu/a%20b&v=pods&ns=shop&q=x%26y&sel=pod/shop/web-1&tab=logs&n=300');
  const nav = createNav(win);
  assert.deepEqual(nav.get(), { context: 'arn:aws:eks:eu/a b', view: 'pods', ns: 'shop', q: 'x&y', filter: '', sel: { kind: 'pod', ns: 'shop', name: 'web-1' }, tab: 'logs' });
  assert.deepEqual(createNav(fakeWindow(nav.href({}))).get(), nav.get());
  nav.go({ sel: { kind: 'node', ns: '', name: 'n1' } });
  assert.match(win.location.hash, /sel=node\/\/n1&n=300$/);
  assert.equal(nav.get().tab, 'summary');
  assert.equal(createNav(fakeWindow('#c=100%&v=nope')).get().view, 'overview');
});

test('the back button undoes a view, a cluster and an opened panel only', () => {
  const win = fakeWindow('#c=a'), nav = createNav(win), sel = (name) => ({ kind: 'pod', ns: 's', name });
  nav.go({ view: 'pods' }); nav.go({ q: 'a' }); nav.go({ filter: 'problems' }); nav.go({ ns: 's' });
  nav.go({ sel: sel('1') }); nav.go({ sel: sel('2') }); nav.go({ tab: 'logs' }); nav.go({ sel: null });
  nav.go({ sel: null }); // nothing changed
  assert.equal(win.log.join(' '), 'push replace replace replace push replace replace replace');
  nav.go({ view: 'events' });
  assert.equal(nav.get().filter, '');
  assert.equal(nav.get().q, 'a');
});

test('a pasted key keeps the place and leaves the address', () => {
  const win = fakeWindow('#c=a&v=pods&sel=pod/s/1'), nav = createNav(win), before = nav.get();
  let calls = 0;
  nav.on(() => calls++);
  win.type('#key=secret');
  assert.deepEqual(nav.get(), before);
  assert.equal(win.location.hash, '#c=a&v=pods&sel=pod/s/1');
  assert.equal(nav.key(), 'secret');
  assert.equal(calls, 1);
  win.type('#c=b&key=other');
  assert.equal(nav.get().context, 'b');
  assert.equal(win.location.hash, '#c=b');
  assert.equal(nav.key(), 'other');
  const start = fakeWindow('#key=k');
  assert.equal(createNav(start).get().context, '');
  assert.equal(start.location.hash, '#');
});

// ---- helpers ----

test('kubectl texts mean the same in a shell', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'kubequarium-'));
  t.after(() => rmSync(dir, { recursive: true }));
  writeFileSync(join(dir, 'kubectl'), '#!/bin/sh\nprintf "%s\\n" "$KUBECONFIG" "$@"\n');
  chmodSync(join(dir, 'kubectl'), 0o755);
  const run = (text) => execFileSync('/bin/sh', ['-c', text], { env: { PATH: dir } }).toString().trimEnd().split('\n');
  const info = (...kubeconfig) => ({ kubeconfig, pathSeparator: ':' });
  const scale = { verb: 'scale', kind: 'Deployment', ns: 'shop', name: 'web', replicas: 5 };

  assert.equal(kubectl(scale, 'a', info('/home/me/.kube/config')), "kubectl --kubeconfig '/home/me/.kube/config' --context 'a' -n shop scale deployment/web --replicas=5");
  assert.equal(kubectl(scale, 'a', info('/a', '/b')), "KUBECONFIG='/a:/b' kubectl --context 'a' -n shop scale deployment/web --replicas=5");
  const context = "it's $HOME `x`";
  for (const file of ['/etc/kube', '/my files/kube', "/it's/kube"]) {
    assert.deepEqual(run(kubectl(scale, context, info(file))), ['', '--kubeconfig', file, '--context', context, '-n', 'shop', 'scale', 'deployment/web', '--replicas=5']);
    assert.deepEqual(run(kubectl({ ...scale, verb: 'restart', kind: 'StatefulSet' }, 'c', info(file, '/b'))), [`${file}:/b`, '--context', 'c', '-n', 'shop', 'rollout', 'restart', 'statefulset/web']);
  }
  assert.deepEqual(run(kubectl({ verb: 'delete', kind: 'Pod', ns: 'shop', name: 'odd name' }, 'c', info('/a'))).slice(-3), ['delete', 'pod', 'odd name']);
  assert.equal(kubectl(scale, 'a\nb', info('/a')), null);
  assert.equal(kubectl(scale, 'a', info('/a\u0007')), null);
});

test('short texts', () => {
  assert.deepEqual([8, 300, 3600 * 47, 3600 * 49].map((s) => age(at(-s), T0)), ['8 s', '5 min', '47 h', '2 d']);
  assert.equal(age(null, T0), '');
  assert.deepEqual([0, 64, 1536].map(bytes), ['', '64 Mi', '1.5 Gi']);
  assert.deepEqual(splitName('kube-controller-manager-control-plane'), ['kube-controller-manager-co', 'ntrol-plane']);
});

// ---- drawings and colours ----

test('every state and kind has a drawing in both sizes', () => {
  for (const size of [16, 24, 32, 48, 96]) {
    for (const state of Object.keys(STATES)) assert.doesNotMatch(figure(state, size), /undefined|NaN/, `${state} ${size}`);
    for (const kind of [...KIND_NAMES, 'Rollout']) assert.doesNotMatch(kindIcon(kind, size), /undefined|NaN/, `${kind} ${size}`);
  }
});

test('only the figure modules and the tokens know the wood', () => {
  const owners = ['base.css', 'figure.css', 'figure.js', 'kind-icons.js', 'scene-art.js', 'icons.js', 'story-art.js', 'story.css', 'map-art.js', 'map.css'];
  for (const file of readdirSync('web').filter((name) => !owners.includes(name))) {
    assert.doesNotMatch(readFileSync(`web/${file}`, 'utf8'), /--(wood|plank|cream|grain|edge|metal)\b|<path|<svg/, file);
  }
});

test('colours have enough contrast', () => {
  const css = readFileSync('web/base.css', 'utf8');
  const luminance = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const TEXT = {
    ink: 'bg surface sunk pick accent-soft warn-soft bad-soft', muted: 'bg surface sunk pick', accent: 'surface bg sunk accent-soft',
    'on-accent': 'accent bad-t', 'fine-t': 'surface', 'wait-t': 'surface', 'warn-t': 'surface bg sunk warn-soft accent-soft', 'bad-t': 'surface bg sunk bad-soft accent-soft', 'log-ink': 'log-bg',
    fig: 'fine wait warn bad calm', 'q-face': 'q-fine q-calm q-wait',
  };
  const SHAPE = { ink: 'plank cream wood', edge: 'surface wood', 'edge-small': 'surface', fig: 'wood metal', grain: 'surface', 'line-strong': 'surface bg sunk', 'q-edge': 'surface' };
  for (const name of ['light', 'dark']) {
    const block = css.match(new RegExp(`\\[data-theme=${name}\\] \\{([^}]+)\\}`))[1];
    const colours = Object.fromEntries([...block.matchAll(/--([\w-]+):(#[0-9a-f]{6})\b/g)].map((m) => [m[1], luminance(m[2])]));
    for (const [pairs, least] of [[TEXT, 4.5], [SHAPE, 3]]) {
      for (const [front, backs] of Object.entries(pairs)) for (const back of backs.split(' ')) {
        const [low, high] = [colours[front], colours[back]].sort((a, b) => a - b), ratio = (high + 0.05) / (low + 0.05);
        assert.ok(ratio >= least, `${name}: ${front} on ${back} is ${ratio.toFixed(2)}`);
      }
    }
  }
});

// ---- fixture ----

const contract = JSON.parse(readFileSync('test/web/contract.json', 'utf8'));
const KIND_MAPS = { pod: 'pods', workload: 'workloads', service: 'services', ingress: 'ingresses',node: 'nodes', namespace: 'namespaces', event: 'events' };

test('the fixture has the shape of the contract, every state and every kind', (t) => {
  clock(t);
  for (const count of [0, 1, 18, 300]) assert.equal(filledStore(createFixtureSource(count)).pods.size, count);
  const store = filledStore(createFixtureSource(18));
  const keys = (object) => Object.keys(object).sort();
  for (const [kind, map] of Object.entries(KIND_MAPS)) for (const object of store[map].values()) assert.deepEqual(keys(object), keys(contract[kind]), object.id);
  const parts = (list, name, example) => list.forEach((object) => object[name].forEach((part) => assert.deepEqual(keys(part), keys(example), object.id)));
  parts([...store.pods.values()], 'containers', contract.pod.containers[0]);
  parts([...store.pods.values(), ...store.nodes.values()], 'conditions', contract.pod.conditions[0]);
  parts([...store.services.values()], 'ports', contract.service.ports[0]);

  const now = Date.now(), pods = [...store.pods.values()];
  assert.deepEqual(new Set(pods.map((p) => podState(p, now, store))), new Set(Object.keys(STATES)));
  assert.deepEqual(new Set([...store.workloads.values()].map((w) => w.kind)), new Set(['Deployment', 'StatefulSet', 'DaemonSet', 'Job', 'CronJob']));
  const label = (owner) => stateText(pods.find((p) => p.owner === owner), now, store);
  assert.deepEqual(['quitter', 'proxied', 'migrate', 'import'].map(label), ['Keeps stopping', 'Keeps stopping', 'Ready', 'Ready']);
  assert.ok(pods.some((p) => p.containers.filter((c) => !c.init).length === 2));
});

test('the fixture shows each connection state', (t) => {
  clock(t);
  for (const state of ['live', 'loading', 'namespace', 'partly', 'stale', 'noanswer', 'down', 'login']) {
    const store = filledStore(createFixtureSource(18, { state }));
    pass(1000);
    assert.equal(store.status.phase, state);
  }
  const empty = filledStore(createFixtureSource(18, { state: 'empty' }));
  assert.equal(empty.status.phase, 'live');
  assert.equal(empty.pods.size, 0);
  const one = filledStore(createFixtureSource(18, { state: 'namespace', ns: 'shop' }));
  assert.equal(one.status.phase, 'live');
  assert.deepEqual(new Set([...one.pods.values()].map((p) => p.ns)), new Set(['shop']));
});

test('the fixture answers actions like a cluster', async (t) => {
  clock(t);
  const source = createFixtureSource(18), store = filledStore(source);
  const act = async (action) => { const answer = source.act({ ns: 'shop', ...action }); pass(400); return answer; };
  const web = () => store.workloads.get('Deployment/shop/web');
  assert.equal((await act({ verb: 'restart', kind: 'Deployment', ns: 'zz-answers', name: 'fail-conflict' })).code, 'conflict');
  assert.equal((await act({ verb: 'restart', kind: 'Deployment', name: 'nope' })).code, 'gone');

  const { generation } = await act({ verb: 'restart', kind: 'Deployment', name: 'web' });
  assert.equal(generation, 2);
  pass(1000);
  assert.equal(web().generation, 1); // still the old object
  pass(1500);
  assert.deepEqual([web().generation, web().updated], [2, 1]);
  pass(20_000);
  assert.deepEqual([web().updated, web().available, web().replicas], [3, 3, 3]);

  await act({ verb: 'scale', kind: 'Deployment', name: 'web', replicas: 5 });
  pass(10_000);
  assert.deepEqual([web().desired, web().ready], [5, 5]);
  await act({ verb: 'scale', kind: 'Deployment', name: 'web', replicas: 0 });
  pass(10_000);
  assert.deepEqual([web().desired, web().replicas, podsOf(web().id, store).length], [0, 0, 0]);
  source.close();
  source.change('add');
  pass(1000);
  assert.equal(podsOf(web().id, store).length, 0);
});

test('the fixture gives logs', (t) => {
  clock(t);
  const source = createFixtureSource(18), store = filledStore(source);
  const read = (owner, options) => {
    const pod = [...store.pods.values()].find((p) => p.owner === owner), lines = [];
    const stop = source.logs({ ns: pod.ns, pod: pod.name, container: '*', previous: false, ...options }, (l) => lines.push(l));
    pass(2500);
    stop();
    pass(2500);
    return lines;
  };
  const web = read('web');
  assert.deepEqual(web[0], { reset: true });
  assert.deepEqual(new Set(web.slice(1).map((l) => l.container)), new Set(['app', 'metrics']));
  assert.equal(web.length, 1 + 2 * 122);
  assert.deepEqual(read('crash').at(-1).end, { exitCode: 3 });
  assert.equal(read('db').length, 1);
  assert.equal(read('giant').at(-1).code, 'notstarted');
});

test('only problems are loud, and small boxes have no planks and no sign', () => {
  for (const state of Object.keys(STATES)) assert.equal(figure(state, 42).includes(' quiet'), !isProblem(state), state);
  assert.doesNotMatch(figure('ready', 42) + figure('crash', 42) + figure('done', 32), /class="(gr|badge)"/);
  assert.match(figure('crash', 48), /class="gr".*class="badge"/);
  assert.match(figure('image', 42), /class="badge"/, 'an empty outline alone looks broken');
});

test('the fixture has a history, goes back, and waits while it is paused', async (t) => {
  clock(t);
  const source = createFixtureSource(18), store = filledStore(source), id = { kind: 'Deployment', ns: 'shop', name: 'web' };
  const ask = async (promise) => { pass(400); return promise; };
  const web = () => store.workloads.get('Deployment/shop/web');
  const { history } = await ask(source.history(id));
  assert.deepEqual(history.revisions.map((r) => [r.revision, r.current]), [[3, true], [2, false], [1, false]]);
  assert.deepEqual(Object.keys(history.revisions[0]).sort(), Object.keys(contract.history.revisions[0]).sort());
  assert.equal(history.revisions[0].hash, web().updateHash);
  assert.equal((await ask(source.history({ ...id, name: 'fail-forbidden', ns: 'zz-answers' }))).code, 'forbidden');

  const back = { verb: 'rollback', ...id, revision: 1, uid: web().uid, generation: web().generation };
  assert.equal((await ask(source.act({ ...back, generation: 9 }))).code, 'conflict');
  assert.equal((await ask(source.act(back))).ok, true);
  pass(20_000);
  assert.deepEqual([web().updated, web().available, web().images[0]], [3, 3, 'registry.example/app:1.3.0']);
  assert.ok(podsOf(web().id, store).every((p) => p.image === 'registry.example/app:1.3.0'));
  assert.equal((await ask(source.act({ verb: 'pause', ...id }))).ok, true);
  pass(2500);
  assert.equal(web().paused, true);
  assert.equal((await ask(source.act({ verb: 'restart', ...id }))).code, 'invalid');
  source.close();
});

test('the commands for a node have no namespace, and say what they accept to lose', () => {
  const node = { kind: 'Node', ns: '', name: 'node-a' }, of = (action) => kubectl({ ...node, ...action }, 'c', { kubeconfig: ['/k'], pathSeparator: ':' }).split("--context 'c' ")[1];
  assert.equal(of({ verb: 'cordon' }), 'cordon node-a');
  assert.equal(of({ verb: 'uncordon' }), 'uncordon node-a');
  assert.equal(of({ verb: 'drain' }), 'drain node-a --ignore-daemonsets');
  const all = of({ verb: 'drain', force: true, localData: true });
  for (const flag of ['--ignore-daemonsets', '--delete-emptydir-data', '--force']) assert.ok(all.includes(flag), flag);
});
