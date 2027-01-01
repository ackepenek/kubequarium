import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bulkVerbs, canPick, emptied, failedText, isLost, noteOf, planOf, sendAll, summary } from '../../web/bulk.js';
import { makePod, makeWorkload } from '../../web/fixtures.js';
import { createStore } from '../../web/store.js';

const workload = (kind, name, changes) => ({ kind, object: makeWorkload(kind, 'shop', name, changes) });
const pod = (name, changes) => makePod('shop', name, { ownerKind: 'Deployment', owner: 'web', ...changes });
const target = (kind, { uid }) => ({ kind, uid });

test('only actions that all of them know are offered, never scale or rollback', () => {
  const web = workload('Deployment', 'web'), old = workload('Deployment', 'old', { paused: true }), db = workload('StatefulSet', 'db'), agent = workload('DaemonSet', 'agent');
  assert.deepEqual(bulkVerbs([web]), ['restart', 'pause']);
  assert.deepEqual(bulkVerbs([web, old]), ['restart', 'pause', 'resume']);
  assert.deepEqual(bulkVerbs([web, db, agent]), ['restart']);
  assert.deepEqual(bulkVerbs([{ kind: 'Pod', object: pod('a') }]), ['delete']);
  assert.deepEqual(bulkVerbs([]), []);
});

test('a job has no action for many, so it cannot be selected', () => {
  for (const kind of ['Job', 'CronJob']) assert.equal(canPick(kind, workload(kind, 'x').object), false);
  for (const kind of ['Deployment', 'StatefulSet', 'DaemonSet']) assert.equal(canPick(kind, workload(kind, 'x').object), true);
  assert.equal(canPick('Pod', pod('a')), true);
});

test('delete carries the uid, the others only the fields that the program accepts', () => {
  const a = pod('a'), { object } = workload('Deployment', 'web');
  assert.deepEqual(planOf('delete', target('Pod', a), a), { reason: '', action: { verb: 'delete', kind: 'Pod', ns: 'shop', name: 'a', uid: a.uid } });
  assert.deepEqual(planOf('restart', target('Deployment', object), object).action, { verb: 'restart', kind: 'Deployment', ns: 'shop', name: 'web' });
});

test('an object is left out with the reason', () => {
  const a = pod('a'), reason = (verb, kind, object, now = object) => planOf(verb, target(kind, object), now).reason;
  assert.match(reason('delete', 'Pod', a, null), /does not exist/);
  assert.match(reason('delete', 'Pod', a, { ...a, uid: 'another' }), /took its place/);
  assert.equal(reason('delete', 'Pod', pod('a', { ownerKind: 'Node' })), 'The node manages this pod.');
  assert.equal(reason('delete', 'Pod', pod('a', { phase: 'Terminating' })), 'It is already leaving.');
  const open = workload('Deployment', 'x').object, paused = workload('Deployment', 'x', { paused: true }).object;
  assert.equal(reason('restart', 'Deployment', paused), 'This deployment is paused.');
  assert.equal(reason('pause', 'Deployment', paused), 'It is paused already.');
  assert.equal(reason('resume', 'Deployment', open), 'It is not paused.');
  for (const plan of [planOf('restart', target('Deployment', paused), paused), planOf('delete', target('Pod', a), null)]) assert.equal(plan.action, undefined);
});

test('the notes warn about what is lost', () => {
  assert.equal(isLost('delete', pod('a', { ownerKind: 'Pod' })), true);
  assert.equal(isLost('restart', pod('a', { ownerKind: 'Pod' })), false);
  assert.deepEqual(noteOf('delete', pod('a', { ownerKind: 'Pod' })), { text: 'Nothing makes this pod again', warn: true });
  assert.deepEqual(noteOf('delete', pod('a')), { text: 'web makes a new pod', warn: false });
  assert.equal(noteOf('restart', makeWorkload('Deployment', 'shop', 'x', { desired: 2, strategy: 'Recreate' })).warn, true);
  assert.match(noteOf('restart', makeWorkload('DaemonSet', 'shop', 'x', { desired: 2, strategy: 'OnDelete' })).text, /only when you delete/);
});

test('a workload that loses all its ready pods is named', () => {
  const store = createStore(), pods = [pod('a'), pod('b'), pod('c', { ready: false })];
  pods.forEach((object) => store.apply({ kind: 'pod', type: 'SET', object }));
  assert.deepEqual(emptied(pods.slice(0, 1), store), []);
  assert.deepEqual(emptied(pods.slice(0, 2), store), ['web']);
  assert.deepEqual(emptied([pods[2]], store), []);
});

const run = (names, { answers = {}, halt = () => '', plan = ({ name }) => ({ reason: '', action: { name } }) } = {}) => {
  const items = names.map((name) => ({ name })), sent = [];
  let open = 0;
  const send = async ({ name }) => {
    assert.equal(++open, 1, 'never two at once');
    sent.push(name);
    await null;
    open--;
    if (answers[name] === 'throws') throw new Error('x');
    return answers[name] ? { ok: false, code: answers[name], message: '' } : { ok: true, generation: 1 };
  };
  return sendAll(items, { halt: () => halt(sent), plan, send, changed() {} }).then(() => ({ sent, items, states: items.map(({ state }) => state) }));
};

test('it goes on after an error, and an answer that never came is no success', async () => {
  const { sent, items, states } = await run(['a', 'b', 'c', 'd'], { answers: { b: 'forbidden', c: 'throws' } });
  assert.deepEqual(sent, ['a', 'b', 'c', 'd']);
  assert.deepEqual(states, ['accepted', 'failed', 'failed', 'accepted']);
  assert.match(items[2].text, /may or may not have happened/);
  assert.equal(summary(items), '2 accepted, 2 failed');
});

test('after a stop nothing is sent, and an object that was replaced is skipped', async () => {
  const stopped = await run(['a', 'b', 'c'], { halt: (sent) => (sent.length === 1 ? 'You stopped it.' : '') });
  assert.deepEqual(stopped.sent, ['a']);
  assert.deepEqual(stopped.states, ['accepted', 'unsent', 'unsent']);
  assert.equal(summary(stopped.items), '1 accepted, 2 not sent');
  const skipped = await run(['a', 'b', 'c'], { plan: ({ name }) => (name === 'b' ? { reason: 'replaced' } : { reason: '', action: { name } }) });
  assert.deepEqual(skipped.sent, ['a', 'c']);
  assert.equal(summary(skipped.items), '2 accepted, 1 skipped');
});

test('each error has words', () => {
  assert.equal(failedText({ code: 'rejected', message: 'quota' }), 'The cluster refused it. quota');
  assert.equal(failedText({ code: 'new', message: 'x' }), 'The change failed: x');
});
