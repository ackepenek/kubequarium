import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makePod, makeWorkload } from '../../web/fixtures.js';
import { podHash, rolloutOf } from '../../web/rollout.js';
import { rolloutBox, rolloutText } from '../../web/rollout-view.js';
import { createStore } from '../../web/store.js';

const NOW = Date.parse('2026-01-02T12:00:00Z');
const LABEL = { Deployment: 'pod-template-hash', StatefulSet: 'controller-revision-hash', DaemonSet: 'controller-revision-hash' };

// spec: a word for each pod, "hash", "hash!" for not ready, "hash-" for one that leaves. A later pod is younger.
function cluster(kind, changes, spec) {
  const store = createStore();
  const show = (workloadChanges, words) => {
    store.pods.clear();
    const live = words.split(' ').filter((word) => word && !word.endsWith('-'));
    const workload = makeWorkload(kind, 'shop', 'web', {
      strategy: 'RollingUpdate', desired: 3, replicas: live.length, ready: live.filter((w) => !w.endsWith('!')).length, available: live.filter((w) => !w.endsWith('!')).length, ...changes, ...workloadChanges,
    });
    words.split(' ').filter(Boolean).forEach((word, i) => store.apply({ kind: 'pod', type: 'SET', object: makePod('shop', `web-${i}`, {
      owner: 'web', ownerKind: kind, labels: { [LABEL[kind]]: word.replace(/[!-]$/, '') }, ready: !/[!-]$/.test(word),
      phase: word.endsWith('-') ? 'Terminating' : word.endsWith('!') ? 'Pending' : 'Running', created: new Date(NOW - 60_000 + i * 1000).toISOString(),
    }) }));
    store.apply({ kind: 'workload', type: 'SET', object: workload });
    return workload;
  };
  const workload = show({}, spec);
  return { store, workload, show, get rollout() { return rolloutOf([...store.workloads.values()][0], store); } };
}
// "fresh/old/leaving ready/wanted", or "not sure", or null.
function short(rollout) {
  if (!rollout) return null;
  const { fresh, old, leaving, ready, wanted, sure } = rollout;
  if (!sure) { assert.deepEqual([fresh, old], [[], []]); return `not sure ${ready}/${wanted}`; }
  return `${fresh.length}/${old.length}/${leaving.length} ${ready}/${wanted}`;
}
const look = (kind, changes, spec) => short(cluster(kind, changes, spec).rollout);

test('podHash reads both labels', () => {
  assert.equal(podHash(makePod('a', 'b', { labels: { 'pod-template-hash': 'x' } })), 'x');
  assert.equal(podHash(makePod('a', 'b', { labels: { 'controller-revision-hash': 'web-y' } })), 'web-y');
  assert.equal(podHash(makePod('a', 'b')), '');
});

test('new and old pods of each kind', () => {
  assert.equal(look('Deployment', { updateHash: 'b', updated: 2 }, 'a a a- b b!'), '2/2/1 1/3');
  assert.equal(look('StatefulSet', { updateHash: 'web-b', updated: 1 }, 'web-a web-a web-b!'), '1/2/0 0/3');
  assert.equal(look('DaemonSet', { updated: 1 }, 'a a b'), '1/2/0 1/3', 'a DaemonSet does not name its new version');
  assert.equal(look('StatefulSet', { updateHash: 'web-b', updated: 2 }, 'web-a- web-b web-b'), '2/0/1 2/3', 'the last old one leaves');
});

test('nothing runs: all new, another scale, scaled to 0, a finished pod, another kind', () => {
  assert.equal(look('Deployment', { updateHash: 'a', updated: 3 }, 'a a a'), null);
  assert.equal(look('Deployment', { updateHash: 'a', updated: 3, desired: 6 }, 'a a! a!'), null);
  assert.equal(look('Deployment', { updateHash: 'a', updated: 3 }, 'a a a a- a-'), null);
  assert.equal(look('Deployment', { updateHash: 'b', updated: 3 }, 'a- b b b'), null, 'as "Done" in progress.js');
  assert.equal(look('Deployment', { updateHash: 'b', updated: 0, desired: 0 }, 'a-'), null);
  assert.equal(look('DaemonSet', { updated: 3 }, 'a a a'), null);
  const { store, workload } = cluster('Deployment', { updateHash: 'b', updated: 1, desired: 1 }, 'b');
  store.apply({ kind: 'pod', type: 'SET', object: makePod('shop', 'evicted', { owner: 'web', ownerKind: 'Deployment', phase: 'Failed', labels: { 'pod-template-hash': 'a' } }) });
  assert.equal(rolloutOf(workload, store), null);
  assert.equal(rolloutOf(makeWorkload('Job', 'shop', 'x', { desired: 1 }), store), null);
});

test('it never guesses which pods are new', () => {
  assert.equal(look('DaemonSet', { updated: 2, desired: 4 }, 'a a b b'), 'not sure 2/4', 'two groups have this number');
  assert.equal(look('DaemonSet', { updated: 0 }, 'a a a'), 'not sure 0/3', 'no group has this number');
  assert.equal(look('DaemonSet', { updated: 1 }, 'a b b'), 'not sure 1/3', 'the number is older than the pods: "a" is not new');
  const { store, workload } = cluster('Deployment', { updateHash: 'b', updated: 1 }, 'a a b');
  store.apply({ kind: 'pod', type: 'SET', object: makePod('shop', 'x', { owner: 'web', ownerKind: 'Deployment' }) });
  assert.equal(rolloutOf(workload, store).sure, false, 'a pod without a hash');
  assert.equal(look('Deployment', { updateHash: 'b', updated: 1, replicas: 3 }, ''), 'not sure 0/3', 'the pods cannot be read');
});

test('a Deployment that names the wrong ReplicaSet for a moment is not trusted', () => {
  // A rollback to "a" while "b" was on its way: "updated" counts "a", the name is still "b".
  assert.equal(look('Deployment', { updateHash: 'b', updated: 3 }, 'b a a a'), '3/1/0 3/3', 'the count is clear');
  assert.equal(look('Deployment', { updateHash: 'b', updated: 2 }, 'a a b'), 'not sure 2/3', 'the youngest pod says something else');
  const one = cluster('Deployment', { updateHash: 'b', updated: 1, desired: 1, generation: 2, observedGeneration: 2 }, 'a b!');
  assert.equal(short(one.rollout), '1/1/0 0/1', 'equal numbers are normal with one pod');
  one.show({ generation: 3, observedGeneration: 3 }, 'a b!');
  assert.equal(short(one.rollout), 'not sure 0/1', 'the same name for the next version, and equal numbers');
  one.show({ generation: 3, observedGeneration: 3, updateHash: 'a' }, 'a b!');
  assert.equal(short(one.rollout), '1/1/0 1/1');
});

test('a pod that comes before its number does not hide the groups', () => {
  const c = cluster('Deployment', { updateHash: 'b', updated: 1 }, 'a a a b!');
  assert.equal(short(c.rollout), '1/3/0 0/3');
  c.show({ updated: 1 }, 'a a a- b b!');
  assert.equal(short(c.rollout), '2/2/1 1/3');
  const daemon = cluster('DaemonSet', { updated: 1, desired: 4 }, 'a a a b');
  assert.equal(short(daemon.rollout), '1/3/0 1/4');
  daemon.show({ updated: 2 }, 'a a b b');
  assert.equal(short(daemon.rollout), '2/2/0 2/4', 'the same generation has the same new version');
  daemon.show({ updated: 2, generation: 2, observedGeneration: 2 }, 'a a b b');
  assert.equal(short(daemon.rollout), 'not sure 2/4');
});

test('until Kubernetes has seen the change, its hash is the old one', () => {
  const c = cluster('StatefulSet', { updateHash: 'web-b', updated: 1, generation: 2, observedGeneration: 2 }, 'web-a web-a web-b');
  assert.equal(short(c.rollout), '1/2/0 1/3');
  c.show({ generation: 3, observedGeneration: 2 }, 'web-a web-a web-b');
  assert.equal(c.rollout.sure, false);
  c.show({ generation: 3, observedGeneration: 3, updateHash: 'web-c', updated: 0 }, 'web-a web-a web-b');
  assert.equal(short(c.rollout), '0/3/0 0/3');
  assert.equal(look('StatefulSet', { updateHash: 'web-a', updated: 3, generation: 2, observedGeneration: 1 }, 'web-a web-a web-a'), null);
});

test('stuck, paused, partition, OnDelete and Recreate have their own sentence', () => {
  const say = (kind, changes, spec) => { const { workload, rollout } = cluster(kind, changes, spec); return `${short(rollout)} ${rolloutText(workload, rollout).text}`; };
  const progressing = (status, reason) => [{ type: 'Progressing', status, reason, message: '', since: null }];
  assert.match(say('Deployment', { updateHash: 'b', updated: 1, conditions: progressing('False', 'ProgressDeadlineExceeded') }, 'a a a b!'), /^1\/3\/0 0\/3 Kubernetes gave up waiting.* old ones/);
  assert.match(say('Deployment', { updated: 1, paused: true }, 'a a a b'), /^1\/3\/0 1\/3 Paused\./);
  assert.match(say('StatefulSet', { updateHash: 'web-b', updated: 1, partition: 2 }, 'web-a web-a web-b'), /^1\/2\/0 1\/1 This is as far as it goes\. The partition keeps 2 pods/);
  assert.match(say('DaemonSet', { updated: 1, strategy: 'OnDelete' }, 'a a b'), /^1\/2\/0 1\/3 .*only when you delete it/);
  // Between the last old and the first new pod only the Deployment says that something runs.
  assert.match(say('Deployment', { updateHash: 'b', updated: 0, strategy: 'Recreate', conditions: progressing('True', 'ReplicaSetUpdated') }, ''), /^0\/0\/0 0\/3 All old pods stop first/);
  assert.equal(look('Deployment', { updateHash: 'b', updated: 2, conditions: progressing('True', 'NewReplicaSetAvailable') }, 'b b!'), null, 'a crash later is no rollout');
});

// ---- the box ----

// As much of a page as rolloutBox needs. A drawing is only its text.
function fakePage(t) {
  class Element {
    constructor(tag) { this.tag = tag; this.attributes = {}; this.children = []; }
    setAttribute(name, value) { this.attributes[name] = String(value); }
    append(...children) { this.children.push(...children); }
    set innerHTML(svg) { this.content = { firstElementChild: { svg, children: [] } }; }
    get text() { return this.children.map((c) => (typeof c === 'string' ? c : c.text || '')).join(''); }
    all(name) { return this.children.flatMap((c) => (c instanceof Element ? [...(c.attributes.class?.split(' ').includes(name) ? [c] : []), ...c.all(name)] : [])); }
  }
  const asked = [], before = globalThis.document;
  globalThis.document = { hidden: false, createElement: (tag) => new Element(tag), querySelectorAll: (selector) => { asked.push(selector); return []; } };
  t.after(() => { globalThis.document = before; });
  return asked;
}
const envOf = (store) => ({ store, now: NOW, old: false });

test('the words say the same as the boxes', (t) => {
  fakePage(t);
  const { store, workload } = cluster('Deployment', { updateHash: 'b', updated: 2 }, 'a a- b b!'), box = rolloutBox(workload, envOf(store));
  assert.equal(box.attributes['data-key'], 'rollout');
  const [fresh, old] = box.all('rollout-group');
  assert.match(fresh.text, /^New: 1 of 3 ready, 1 starting$/);
  assert.match(old.text, /^Old: 1 left, 1 leaving$/);
  assert.deepEqual([fresh, old].map((g) => g.all('rollout-pod').map((p) => p.attributes['data-state']).join()), ['ready,starting', 'ready,leaving']);
  const quiet = cluster('Deployment', { updateHash: 'a', updated: 3 }, 'a a a');
  assert.equal(rolloutBox(quiet.workload, envOf(quiet.store)), null);
});

test('at most 20 boxes in a group, and numbers only if it is not sure', (t) => {
  fakePage(t);
  const many = cluster('Deployment', { updateHash: 'b', updated: 1, desired: 30 }, `${'a '.repeat(30)}b`), [, old] = rolloutBox(many.workload, envOf(many.store)).all('rollout-group');
  assert.equal(old.all('rollout-pod').length, 20);
  assert.match(old.text, /^Old: 30 left.*10 more$/);
  const unclear = cluster('DaemonSet', { updated: 2, desired: 4 }, 'a a b b'), box = rolloutBox(unclear.workload, envOf(unclear.store));
  assert.equal(box.all('rollout-pod').length, 0);
  assert.match(box.text, /2 of 4 pods are new\. Kubernetes does not say clearly which ones\./);
});

test('a box moves only when its pod changed, and never with old data', async (t) => {
  const asked = fakePage(t), c = cluster('Deployment', { updateHash: 'b', updated: 1 }, 'a a a b!');
  const moved = async (workload, env) => { asked.length = 0; rolloutBox(workload, { ...envOf(c.store), ...env }); await null; return asked.length > 0; };
  assert.equal(await moved(c.workload), false, 'the first picture stands still');
  assert.equal(await moved(c.workload), false);
  assert.equal(await moved(c.show({}, 'a a a b')), true);
  assert.equal(await moved(c.show({}, 'a a a b')), false);
  assert.equal(await moved(c.show({}, 'a a a- b'), { old: true }), false);
});

test('a Recreate that goes back never shows the new pods as old', () => {
  const c = cluster('Deployment', { strategy: 'Recreate', desired: 1, updated: 0, updateHash: 'b' }, 'b-');
  short(c.rollout);
  c.show({ updated: 1 }, 'a!');
  assert.equal(short(c.rollout), null, 'Kubernetes still names b, so nothing is said');
  c.show({ updated: 1, updateHash: '', conditions: [{ type: 'Progressing', status: 'True', reason: 'ReplicaSetUpdated', message: '', since: null }] }, 'a!');
  assert.equal(short(c.rollout), '1/0/0 0/1');
});

test('a DaemonSet with a late pod does not mix up old and new', () => {
  const c = cluster('DaemonSet', { desired: 2, updated: 1 }, 'a a-');
  short(c.rollout);
  c.show({}, 'a b');
  assert.ok(!c.rollout.sure || podHash(c.rollout.fresh[0]) === 'b');
});

test('the rollout stays until the last new pod works, and a later crash is no rollout', () => {
  const c = cluster('StatefulSet', { desired: 1, updated: 0, updateHash: 'web-b' }, 'web-a-');
  c.rollout;
  c.show({ updated: 1 }, 'web-b!');
  assert.equal(short(c.rollout), '1/0/0 0/1');
  c.show({ updated: 1 }, 'web-b');
  assert.equal(short(c.rollout), null);
  c.show({ updated: 1 }, 'web-b!');
  assert.equal(short(c.rollout), null);
});
