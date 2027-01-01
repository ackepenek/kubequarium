import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { makeContainer, makePod, makeWorkload } from '../../web/fixtures.js';
import { changeText, createReader, noChangesText, problemText, shortImage, shownOf, wayBack, whyNoWayBack } from '../../web/history.js';
import { actionsOf } from '../../web/panel-views.js';
import { kubectl } from '../../web/ui.js';

const contract = JSON.parse(readFileSync(new URL('contract.json', import.meta.url), 'utf8'));
const change = (what, op, changes = {}) => ({ what, op, container: 'app', name: '', from: '', to: '', ...changes });
const WHAT = ['image', 'env', 'command', 'args', 'resources', 'ports', 'probe', 'volume', 'label', 'annotation', 'restart', 'container', 'other'];

test('a change in words', () => {
  for (const [wanted, ...given] of [
    ['Image of app: from web:1 to web:2', 'image', 'changed', { from: 'web:1', to: 'web:2' }],
    ['Image of app: added, web:2', 'image', 'added', { to: 'web:2' }],
    ['Memory limit of app: from 64Mi to 128Mi', 'resources', 'changed', { name: 'memory limit', from: '64Mi', to: '128Mi' }],
    ['Memory limit of app: removed, it was 64Mi', 'resources', 'removed', { name: 'memory limit', from: '64Mi' }],
    ['Variable LOG_LEVEL of app: added', 'env', 'added', { name: 'LOG_LEVEL' }],
    ['Command of app: changed', 'command', 'changed'],
    ['Port http of app: removed', 'ports', 'removed', { name: 'http' }],
    ['Readiness check of app: changed', 'probe', 'changed', { name: 'readiness' }],
    ['Readiness check of app: changed', 'probe', 'changed', { name: 'readinessProbe' }],
    ['Volume config: added', 'volume', 'added', { container: '', name: 'config' }],
    ['Label tier: changed', 'label', 'changed', { container: '', name: 'tier' }],
    ['Time of the last restart: changed', 'restart', 'changed', { container: '' }],
    ['Container sidecar: added', 'container', 'added', { container: 'sidecar', name: '' }],
    ['Container sidecar: added', 'container', 'added', { container: 'sidecar', name: 'sidecar' }],
    ['Another setting: changed', 'other', 'changed', { container: '' }],
    ['Other setting later: changed', 'later', 'changed', { container: '' }],
  ]) assert.equal(changeText(change(...given)), wanted);
});

test('each kind of change has words, with and without names', () => {
  for (const what of WHAT) for (const op of ['added', 'removed', 'changed']) for (const container of ['', 'app']) for (const name of ['', 'x']) {
    const text = changeText(change(what, op, { container, name }));
    assert.match(text, /^[A-Z][^:]*: (added|removed|changed)$/, `${what} ${op}`);
    assert.doesNotMatch(text, /undefined|null| {2}/);
  }
  for (const { changes } of contract.history.revisions) changes.forEach((c) => assert.ok(changeText(c)));
});

test('words for a revision without a list, and for problems', () => {
  const none = { changes: [] };
  assert.match(noChangesText({ changes: [change('restart', 'changed')] }, false, false), /Only a restart/);
  assert.equal(noChangesText({ changes: [change('restart', 'changed'), change('image', 'changed')] }, false, false), '');
  assert.match(noChangesText(none, false, false), /No difference/);
  assert.match(noChangesText(none, true, false), /oldest/);
  assert.match(noChangesText(none, true, true), /not in this list/);
  assert.equal(problemText({ code: 'forbidden', message: 'x' }), 'You may not read the history in this cluster.');
  assert.match(problemText({ code: 'rejected', message: 'why' }), /could not be read\. why/);
  assert.deepEqual([1, 5, 6, 20].map(shownOf), [1, 5, 4, 4]);
});

const web = (changes = {}) => makeWorkload('Deployment', 'shop', 'web', { uid: 'u1', generation: 4, observedGeneration: 4, ...changes });
const answer = (generation = 4, changes = {}) => ({ ok: true, history: { uid: 'u1', generation, more: false, revisions: [{ revision: 2, name: 'web-b', current: true }], ...changes } });

test('why nobody can go back', () => {
  const { history } = answer(), here = { gone: false, old: false };
  assert.equal(whyNoWayBack(web(), history, here), '');
  assert.match(whyNoWayBack(web({ paused: true }), history, here), /deployment is paused/);
  assert.match(whyNoWayBack(web({ generation: 5 }), history, here), /changed/);
  assert.match(whyNoWayBack(web(), history, { gone: false, old: true }), /old data/);
  assert.match(whyNoWayBack(web(), history, { gone: true, old: false }), /gone/);
});

test('the way back of a broken version: the newest older one that is different, and never for another version', () => {
  const bad = 'registry.example/web:nope', labels = { 'pod-template-hash': 'c' };
  const pod = (changes = {}) => makePod('shop', 'web-c-1', { ownerKind: 'Deployment', owner: 'web', labels, containers: [makeContainer({ image: bad, ready: false, state: 'waiting', reason: 'ImagePullBackOff' })], ...changes });
  const to = (image) => ({ what: 'image', op: 'changed', container: 'app', name: '', from: bad, to: image }), restart = { what: 'restart', op: 'removed', container: '', name: '', from: '', to: '' };
  const env = { what: 'env', op: 'removed', container: 'app', name: 'COLOR', from: '', to: '' };
  const revisions = [
    { revision: 9, hash: 'c', current: true, images: [bad], undo: [] }, { revision: 8, hash: 'r', images: [bad], undo: [restart] }, { revision: 7, hash: 'e', images: [bad], undo: [env] },
    { revision: 5, hash: 'b', images: ['registry.example/web:1'], undo: [to('registry.example/web:1'), env] }, { revision: 2, hash: 'a', images: ['registry.example/web:0'], undo: [to('registry.example/web:0')] },
  ];
  const known = (changes = {}) => () => ({ history: { uid: 'u1', generation: 4, revisions }, error: null, loading: false, ...changes });
  const image = wayBack(pod(), 'image', web(), known());
  assert.equal(image.button, 'Go back to revision 5 (web:1)', 'an older one with the same bad image does not help');
  assert.deepEqual(image.action, { verb: 'rollback', kind: 'Deployment', ns: 'shop', name: 'web', revision: 5, uid: 'u1', generation: 4, undo: revisions[3].undo });
  assert.equal(wayBack(pod(), 'config', web(), known()).action.revision, 7, 'only a restart is no difference');
  assert.match(wayBack(pod(), 'config', web(), known()).differs, /Variable COLOR of app: removed/);
  assert.equal(wayBack(pod({ labels: { 'pod-template-hash': 'old' } }), 'image', web(), known()), null, 'after a rollback the old pod is still there');
  assert.equal(wayBack(pod(), 'image', web(), known({ history: { uid: 'u1', generation: 4, revisions: revisions.slice(0, 1) } })), null);

  const never = () => assert.fail('it is not read');
  assert.equal(wayBack(pod(), 'notready', web(), never), null);
  assert.equal(wayBack(pod(), 'crash', makeWorkload('Job', 'shop', 'x'), never), null);
  assert.equal(wayBack(pod(), 'crash', null, never), null);
  assert.match(wayBack(pod(), 'crash', web({ paused: true }), never).why, /paused. Resume it/);
  assert.deepEqual(wayBack(pod(), 'image', web(), known({ history: null, loading: true })), { reading: true });
  assert.match(wayBack(pod(), 'image', web(), known({ history: null, error: { code: 'forbidden' } })).why, /may not read the history/);
  assert.equal(shortImage(`a.b/c/web@sha256:${'0123456789abcdef'.repeat(4)}`), 'web@0123456789ab');
});

// A source that answers when the test says so, and a clock that the test turns.
function setup() {
  const asked = [], timers = [];
  let changes = 0;
  const source = { history: (query) => new Promise((resolve) => { asked.push({ query, answer: async (a) => { resolve(a); await new Promise(setImmediate); } }); }) };
  const reader = createReader(() => { changes++; }, (fn, ms) => { timers.push({ fn, ms }); return timers.length; });
  return { asked, timers, source, reader, changes: () => changes };
}

test('the history is read one time, and again for a new generation', async () => {
  const { asked, timers, source, reader, changes } = setup();
  assert.equal(reader.look(source, web()).loading, true);
  reader.look(source, web());
  assert.deepEqual(asked.map((a) => a.query), [{ kind: 'Deployment', ns: 'shop', name: 'web' }]);
  await asked[0].answer(answer());
  assert.equal(changes(), 1);
  assert.equal(reader.look(source, web()).history.generation, 4);
  assert.equal(asked.length, 1);

  const next = reader.look(source, web({ generation: 5 }));
  assert.equal(next.history.generation, 4, 'the old list stays while it reads');
  assert.equal(asked.length, 2);
  await asked[1].answer(answer(5));
  reader.look(source, web({ generation: 5 }));
  assert.equal(asked.length, 2);
  reader.look(source, web({ generation: 5, observedGeneration: 5 }));
  assert.equal(asked.length, 3, 'Kubernetes has seen it: the number of the revision can be new');
  await asked[2].answer(answer(5));
  reader.look(source, web({ generation: 5, observedGeneration: 5 }));
  assert.equal(asked.length, 3);
  assert.equal(timers.length, 0);
});

test('an answer that is behind is read again, but not without end', async () => {
  for (const late of [answer(3), answer(4, { revisions: [{ revision: 1, name: 'web-a', current: false }] }), answer(4, { uid: 'u0' })]) {
    const { asked, timers, source, reader } = setup(), own = late.history.uid === 'u1';
    reader.look(source, web());
    for (let i = 0; i < asked.length; i++) {
      await asked[i].answer(late);
      reader.look(source, web());
      timers[i]?.fn();
    }
    assert.equal(asked.length, 5);
    const { history, error, loading } = reader.look(source, web());
    assert.equal(loading, false);
    assert.equal(Boolean(history), own, 'the history of another object is never shown');
    assert.equal(error?.code, own ? undefined : 'conflict');
  }
});

test('late answers of another object, cluster or tab are dropped', async () => {
  for (const move of [
    ({ reader, source }) => reader.look(source, makeWorkload('Deployment', 'shop', 'cart', { uid: 'u2' })),
    ({ reader, source }) => reader.look(source, makeWorkload('Deployment', 'bank', 'web', { uid: 'u3' })),
    ({ reader, source }) => reader.look(source, web({ uid: 'u9' })), // made again with the old name
    ({ reader }) => reader.look({ history: () => new Promise(() => {}) }, web()), // another cluster
  ]) {
    const all = setup();
    all.reader.look(all.source, web());
    const { history } = move(all);
    await all.asked[0].answer(answer());
    assert.equal(all.changes(), 0);
    assert.equal(history, null);
  }
  const { asked, source, reader, changes } = setup();
  reader.look(source, web());
  reader.stop();
  await asked[0].answer(answer());
  assert.equal(changes(), 0);
  assert.equal(reader.look(source, web()).loading, true, 'an opened tab reads again');
  assert.equal(asked.length, 2);
});

test('problems: no loop, "Try again" reads, and only a silent cluster keeps the old list', async () => {
  const { asked, timers, source, reader } = setup();
  const now = () => reader.look(source, web({ generation: 5, observedGeneration: 5 }));
  reader.look(source, web());
  await asked[0].answer(answer());
  now();
  await asked[1].answer({ ok: false, code: 'unreachable', message: '' });
  assert.equal(now().error.code, 'unreachable');
  assert.ok(now().history);
  reader.again();
  reader.again();
  assert.equal(asked.length, 3);
  await asked[2].answer({ ok: false, code: 'forbidden', message: '' });
  assert.equal(now().history, null);
  assert.equal(asked.length, 3);
  assert.equal(timers.length, 0);
});

test('a workload that is gone is not read', async () => {
  const { asked, source, reader } = setup();
  assert.equal(reader.look(source, web(), false).loading, false);
  assert.equal(asked.length, 0);
  reader.look(source, web());
  await asked[0].answer(answer());
  assert.ok(reader.look(source, web(), false).history, 'its last history stays');
  assert.equal(asked.length, 1);
});

test('the commands', () => {
  const command = (action) => kubectl({ kind: 'Deployment', ns: 'shop', name: 'web', ...action }, 'a', { kubeconfig: [], pathSeparator: ':' });
  assert.equal(command({ verb: 'rollback', kind: 'StatefulSet', name: 'db', revision: 3 }), "kubectl --context 'a' -n shop rollout undo statefulset/db --to-revision=3");
  assert.equal(command({ verb: 'pause' }), "kubectl --context 'a' -n shop rollout pause deployment/web");
  assert.equal(command({ verb: 'resume' }), "kubectl --context 'a' -n shop rollout resume deployment/web");
});

test('a Deployment has Pause or Resume, without extra fields', () => {
  const last = (kind, paused) => actionsOf(kind, { ...web(), kind, paused }).at(-1);
  assert.deepEqual(last('Deployment', false), { text: 'Pause', reason: '', action: { verb: 'pause', kind: 'Deployment', ns: 'shop', name: 'web' } });
  assert.deepEqual(last('Deployment', true), { text: 'Resume', reason: '', action: { verb: 'resume', kind: 'Deployment', ns: 'shop', name: 'web' } });
  for (const kind of ['StatefulSet', 'DaemonSet']) assert.equal(last(kind, false).action.verb, 'restart');
});
