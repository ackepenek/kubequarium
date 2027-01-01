import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { makePod, makeWorkload } from '../../web/fixtures.js';
import { follow, forget, judge, progress, track } from '../../web/progress.js';
import { createStore } from '../../web/store.js';

const RESTART = { verb: 'restart' }, RESULT = { ok: true, generation: 2 };
const scaleTo = (replicas) => ({ verb: 'scale', replicas });
// Three pods, all new, after the gate.
const make = (kind, changes) => makeWorkload(kind, 'shop', 'web', { strategy: 'RollingUpdate', desired: 3, replicas: 3, updated: 3, ready: 3, available: 3, generation: 2, observedGeneration: 2, ...changes });

beforeEach(forget);

test('the old object is never "done": the gate is closed', () => {
  for (const kind of ['Deployment', 'StatefulSet', 'DaemonSet']) for (const action of kind === 'DaemonSet' ? [RESTART] : [RESTART, scaleTo(3)]) {
    assert.equal(judge(action, RESULT, make(kind, { generation: 1, observedGeneration: 1 })), 'waiting');
    assert.equal(judge(action, RESULT, make(kind, { observedGeneration: 1 })), 'waiting');
    assert.equal(judge(action, RESULT, make(kind)), 'done');
  }
  const gaveUp = [{ type: 'Progressing', status: 'False' }];
  assert.equal(judge(RESTART, RESULT, make('Deployment', { generation: 1, observedGeneration: 1, conditions: gaveUp })), 'waiting');
  assert.equal(judge(RESTART, RESULT, make('Deployment', { conditions: gaveUp })), 'stuck');
});

test('a restart is done when no old pod is left and all are available', () => {
  const running = { Deployment: [{ updated: 2 }, { replicas: 4 }, { available: 2 }], StatefulSet: [{ updated: 2 }, { replicas: 2 }, { available: 2 }], DaemonSet: [{ updated: 2 }, { available: 2 }] };
  for (const [kind, list] of Object.entries(running)) for (const changes of list) assert.equal(judge(RESTART, RESULT, make(kind, changes)), 'running', `${kind} ${JSON.stringify(changes)}`);
});

test('a partition keeps old pods on purpose', () => {
  assert.equal(judge(RESTART, RESULT, make('StatefulSet', { partition: 2, updated: 1 })), 'done');
  assert.equal(judge(RESTART, RESULT, make('StatefulSet', { partition: 2, updated: 0 })), 'running');
  assert.equal(judge(scaleTo(3), RESULT, make('StatefulSet', { partition: 2, updated: 0 })), 'done');
});

test('scale waits for the wanted number', () => {
  for (const kind of ['Deployment', 'StatefulSet']) {
    assert.equal(judge(scaleTo(5), RESULT, make(kind)), 'running');
    assert.equal(judge(scaleTo(5), RESULT, make(kind, { desired: 5, replicas: 5, updated: 5, available: 4 })), 'running');
    assert.equal(judge(scaleTo(1), RESULT, make(kind, { desired: 1 })), 'running');
    assert.equal(judge(scaleTo(0), RESULT, make(kind, { desired: 0, replicas: 0, updated: 0, available: 0 })), 'done');
  }
});

test('OnDelete, an unknown generation and a newer change are never "done"', () => {
  for (const kind of ['StatefulSet', 'DaemonSet']) assert.equal(judge(RESTART, RESULT, make(kind, { strategy: 'OnDelete' })), 'ondelete');
  assert.equal(judge(scaleTo(3), RESULT, make('StatefulSet', { strategy: 'OnDelete' })), 'done');
  assert.equal(judge(RESTART, { ok: true, generation: null }, make('Deployment')), 'unclear');
  assert.equal(judge(RESTART, RESULT, make('Deployment', { generation: 3, observedGeneration: 3 })), 'unclear');
});

function storeWith(kind, object, source) {
  const store = createStore();
  const set = (o) => store.apply({ kind, type: 'SET', object: o });
  set(object);
  store.apply({ kind, type: 'SYNCED', source });
  return { store, set };
}

test('the line of the panel, from the answer to "Done"', () => {
  const old = make('Deployment', { generation: 1, observedGeneration: 1 }), { store, set } = storeWith('workload', old, 'Deployment');
  const at = (ms) => progress(old.id, store, ms);
  assert.equal(at(0), null);
  track({ ...RESTART, kind: 'Deployment', ns: 'shop', name: 'web', uid: old.uid }, RESULT, 0);
  assert.deepEqual(at(0), { text: 'Waiting for Kubernetes', tone: 'wait', done: false });
  // One new pod is there and not ready. The three old ones are, so "available" alone would lie.
  set(make('Deployment', { replicas: 4, updated: 1, available: 3 }));
  assert.equal(at(1).text, 'Restarting: 0 of 3 new pods ready');
  set(make('Deployment', { replicas: 4, updated: 3, available: 3 }));
  assert.equal(at(2).text, 'Restarting: 2 of 3 new pods ready');
  assert.equal(at(5 * 60_000).text, 'This takes long. See the pods.');
  set(make('Deployment'));
  follow(store, 10_000);
  set(make('Deployment', { available: 2 })); // a later crash is no news about this change
  assert.deepEqual(at(14_999), { text: 'Done', tone: 'fine', done: true });
  assert.equal(at(15_000), null);
  store.clear();
});

test('a deleted pod is done when it is gone, not when the list is empty', () => {
  const pod = makePod('shop', 'web-1'), { store, set } = storeWith('pod', pod);
  track({ verb: 'delete', kind: 'Pod', ns: 'shop', name: 'web-1', uid: pod.uid }, { ok: true, generation: null }, 0);
  assert.equal(progress(pod.id, store, 0).text, 'Waiting for Kubernetes');
  set({ ...pod, phase: 'Terminating' });
  assert.equal(progress(pod.id, store, 0).text, 'The pod is leaving');
  store.clear(); // connects again
  assert.equal(progress(pod.id, store, 0).done, false);
  set({ ...pod, uid: 'new' }); // a StatefulSet uses the name again
  store.apply({ kind: 'pod', type: 'SYNCED' });
  assert.equal(progress(pod.id, store, 0).text, 'Done');
  store.clear();
});

test('another workload with the same name, and another cluster, know nothing about the change', () => {
  const old = make('Deployment'), { store, set } = storeWith('workload', old, 'Deployment');
  const action = { ...RESTART, kind: 'Deployment', ns: 'shop', name: 'web', uid: old.uid };
  track(action, RESULT, 0);
  set({ ...old, uid: 'new' });
  assert.equal(progress(old.id, store, 0), null);
  set(old);
  track(action, RESULT, 0);
  forget();
  assert.equal(progress(old.id, store, 0), null);
  store.clear();
});

test('texts without an end: OnDelete and a change that cannot be followed', () => {
  const daemon = make('DaemonSet', { strategy: 'OnDelete', updated: 1 }), { store, set } = storeWith('workload', daemon, 'DaemonSet');
  const action = { ...RESTART, kind: 'DaemonSet', ns: 'shop', name: 'web', uid: daemon.uid };
  track(action, RESULT, 0);
  assert.equal(progress(daemon.id, store, 3600_000).text, 'Saved. A pod changes only when you delete it: 1 of 3 are new.');
  set({ ...daemon, generation: 3, observedGeneration: 3 });
  assert.match(progress(daemon.id, store, 0).text, /^Accepted\. .* cannot follow this change exactly\.$/);
  assert.equal(progress(daemon.id, store, 60_000), null);
  store.clear();
});

test('going back is followed like a restart, with its own words', () => {
  const old = make('Deployment', { generation: 1, observedGeneration: 1 }), { store, set } = storeWith('workload', old, 'Deployment');
  const action = { verb: 'rollback', kind: 'Deployment', ns: 'shop', name: 'web', revision: 1, uid: old.uid, generation: 1 };
  track(action, RESULT, 0);
  assert.equal(progress(old.id, store, 0).text, 'Waiting for Kubernetes');
  set(make('Deployment', { replicas: 4, updated: 2, available: 3 }));
  assert.deepEqual(progress(old.id, store, 1), { text: 'Going back: 1 of 3 new pods ready', tone: 'wait', done: false });
  set(make('Deployment'));
  assert.equal(progress(old.id, store, 2).text, 'Done');
  assert.equal(judge(action, RESULT, make('DaemonSet', { strategy: 'OnDelete' })), 'ondelete');
  assert.equal(judge(action, RESULT, make('Deployment', { conditions: [{ type: 'Progressing', status: 'False' }] })), 'stuck');
  store.clear();
});

test('pause and resume are done when the workload shows it, also in the middle of a rollout', () => {
  const half = (changes) => make('Deployment', { updated: 1, replicas: 4, ...changes });
  for (const [verb, paused] of [['pause', true], ['resume', false]]) {
    assert.equal(judge({ verb }, RESULT, half({ paused: !paused, generation: 1 })), 'waiting');
    assert.equal(judge({ verb }, RESULT, half({ paused })), 'done');
    assert.equal(judge({ verb }, RESULT, half({ paused: !paused, generation: 3 })), 'unclear', 'somebody else changed it back');
    assert.equal(judge({ verb }, RESULT, null), 'unclear');
  }
});

test('a node is closed or open when the list says so, and an evicted pod is done when it is gone', () => {
  const answer = { ok: true, generation: null };
  assert.equal(judge({ verb: 'cordon' }, answer, { unschedulable: false }), 'waiting');
  assert.equal(judge({ verb: 'cordon' }, answer, { unschedulable: true }), 'done');
  assert.equal(judge({ verb: 'uncordon' }, answer, { unschedulable: true }), 'waiting');
  assert.equal(judge({ verb: 'uncordon' }, answer, { unschedulable: false }), 'done');
  assert.equal(judge({ verb: 'cordon' }, answer, null), 'unclear');
  assert.equal(judge({ verb: 'evict', uid: 'a' }, answer, { uid: 'a' }), 'running');
  assert.equal(judge({ verb: 'evict', uid: 'a' }, answer, { uid: 'b' }), 'done');
  assert.equal(judge({ verb: 'evict', uid: 'a' }, answer, null), 'done');
});
