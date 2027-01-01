// The steps of a drain, on a pretend clock and a pretend cluster.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { budgetWords, closedText, doneText, hasLocalData, isLonely, nodeUid, pauseOf, runDrain, staysAs } from '../../web/drain.js';

const FINE = { ok: true }, BUDGET = { ok: false, code: 'budget', message: 'needs 2 healthy pods and has 2' };

// answers: name of the item -> its answers one after the other, the last one stays. on(name, world) runs when a pod is asked to leave.
async function drain(names, { answers = {}, close = FINE, seen = {}, on = () => {} } = {}) {
  const items = names.map((name) => ({ name, state: '', text: '' })), world = { time: 0, stop: '', sent: [], items };
  const end = await runDrain(items, {
    halt: () => world.stop,
    close: async () => { world.sent.push('close'); return close; },
    look: ({ name }) => seen[name] || '',
    evict: async ({ name }) => {
      world.sent.push(`${name}@${world.time}`);
      on(name, world);
      const own = answers[name] || [FINE];
      return own.length > 1 ? own.shift() : own[0];
    },
    sleep: async (ms) => { world.time += ms; world.tick?.(); },
    now: () => world.time,
    changed: () => {},
  });
  return { ...world, ...end, states: items.map(({ state }) => state).join(' ') };
}

test('which pods stay', () => {
  const of = (ownerKind, phase = 'Running') => staysAs({ ownerKind, phase });
  assert.deepEqual([of('Node'), of('DaemonSet'), of('Job', 'Succeeded'), of('Job', 'Failed'), of('Deployment', 'Terminating')], ['static', 'daemon', 'finished', 'finished', 'leaving']);
  assert.deepEqual([of('Deployment'), of('StatefulSet', 'Pending'), of('Job'), of('Pod')], ['', '', '', '']);
  assert.deepEqual([isLonely({ ownerKind: 'Pod' }), isLonely({ ownerKind: 'Job' })], [true, false]);
});

test('the node is closed first, and then one pod after the other goes', async () => {
  const { sent, states, closed, reason } = await drain(['a', 'b']);
  assert.deepEqual(sent, ['close', 'a@0', 'b@300']);
  assert.deepEqual([states, closed, reason], ['leaving leaving', true, '']);
});

test('no pod is asked to leave if the node could not be closed', async () => {
  const { sent, states, closed, reason } = await drain(['a'], { close: { ok: false, code: 'forbidden', message: 'no' } });
  assert.deepEqual([sent, states, closed], [['close'], 'unsent', false]);
  assert.ok(reason);
});

test('a budget that says no: this pod waits longer each time, and the others go on', async () => {
  const { sent, states } = await drain(['db', 'web'], { answers: { db: [BUDGET, BUDGET, BUDGET, FINE] } });
  assert.deepEqual(sent, ['close', 'db@0', 'web@300', 'db@5000', 'db@15000', 'db@35000']);
  assert.equal(states, 'leaving leaving');
  assert.deepEqual([1, 2, 3, 4, 5, 6, 60].map(pauseOf), [5000, 10_000, 20_000, 40_000, 60_000, 60_000, 60_000]);
});

test('nothing is sent after Stop, also not in the middle of a pause', async () => {
  const early = await drain(['a', 'b'], { on: (name, world) => { world.stop = 'You stopped it.'; } });
  assert.deepEqual([early.sent, early.states, early.closed, early.reason], [['close', 'a@0'], 'leaving unsent', true, 'You stopped it.']);

  const items = [{ name: 'db', state: '', text: '' }];
  let time = 0, sent = 0;
  const end = await runDrain(items, {
    halt: () => (time >= 1000 ? 'The connection to the cluster was lost.' : ''), close: async () => FINE, look: () => '', evict: async () => { sent++; return BUDGET; },
    sleep: async (ms) => { time += ms; }, now: () => time, changed() {},
  });
  assert.deepEqual([sent, end.reason], [1, 'The connection to the cluster was lost.']);
  assert.ok(time < 1300, 'a pause of 5 s ends early');
  assert.deepEqual([items[0].state, items[0].text], ['unsent', 'Not moved. Its budget said no']);
});

test('answers for one pod do not end the drain, answers for all do', async () => {
  const one = await drain(['a', 'b', 'c', 'd'], { answers: { a: [{ ok: false, code: 'forbidden', message: '' }], b: [{ ok: false, code: 'conflict', message: '' }], c: [{ ok: false, code: 'gone', message: '' }] } });
  assert.deepEqual([one.states, one.reason], ['failed skipped left leaving', '']);
  for (const code of ['readonly', 'outside', 'badkey', 'unauthorized', 'unreachable', 'timeout']) {
    const all = await drain(['a', 'b'], { answers: { a: [{ ok: false, code, message: '' }] } });
    assert.deepEqual([all.states, all.sent.length], ['failed unsent', 2], code);
    assert.ok(all.reason, code);
  }
});

test('a pod that is gone or leaves already is not asked', async () => {
  const { sent, states } = await drain(['a', 'b', 'c'], { seen: { a: 'gone', b: 'leaving' } });
  assert.deepEqual([sent, states], [['close', 'c@0'], 'left leaving leaving']);
});

test('the words at the end', () => {
  const items = (...states) => states.map((state) => ({ state }));
  assert.equal(doneText(items('left', 'left')), '2 of 2 pods left the node.');
  assert.equal(doneText(items('left', 'leaving', 'unsent')), '1 of 3 pods left the node, 1 is leaving now. 1 was not moved.');
  assert.equal(closedText('node-a'), 'node-a stays closed for new pods, until somebody opens it again.');
  assert.equal(budgetWords("Cannot evict pod as it would violate the pod's disruption budget. The disruption budget db needs 2."), 'The disruption budget db needs 2.');
});

test('the uid of a node comes from its own YAML, and only of the node on the screen', async () => {
  const yaml = 'apiVersion: v1\nkind: Node\nmetadata:\n  annotations:\n    uid: wrong\n  creationTimestamp: "2026-01-01T00:00:00Z"\n  name: a\n  uid: 1-2-3\nspec:\n  uid: wrong\n';
  const source = { object: async () => ({ ok: true, object: { yaml } }) };
  assert.deepEqual(await nodeUid(source, { name: 'a', created: '2026-01-01T00:00:00Z' }), { ok: true, uid: '1-2-3' });
  assert.equal((await nodeUid(source, { name: 'a', created: '2026-02-01T00:00:00Z' })).code, 'conflict');
  const no = { ok: false, code: 'forbidden', message: '' };
  assert.equal(await nodeUid({ object: async () => no }, { name: 'a' }), no);
});

test('local data is known, or it is said that it is not known', async () => {
  const of = (yaml) => hasLocalData({ object: async () => (yaml ? { ok: true, object: { yaml } } : { ok: false, code: 'forbidden' }) }, { ns: 'a', name: 'b' });
  assert.equal(await of('spec:\n  volumes:\n  - emptyDir: {}\n    name: cache\n'), true);
  assert.equal(await of('spec:\n  volumes:\n  - name: cache\n    emptyDir:\n      medium: Memory\n'), true);
  assert.equal(await of('spec:\n  volumes:\n  - configMap:\n      name: x\n'), false);
  assert.equal(await of(''), null);
});
