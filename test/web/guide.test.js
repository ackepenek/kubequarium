import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFixtureSource, makeNode, makePod, makeService, makeWorkload } from '../../web/fixtures.js';
import { didStep, messageText, nearlyMatching, nodeMessage, nodeSteps, serviceMessage, stepNow, stepsOf, tell, tellNode, touchedBy } from '../../web/guide.js';
import { tellService } from '../../web/ways.js';
import { isProblem, nodeState, podState, STATES, workloadOf } from '../../web/state.js';
import { createStore } from '../../web/store.js';
import { scene } from '../../web/story-art.js';

const NOW = Date.now(), WORDS = /exit code|configmap|probe|\bOOM|backoff|undefined|null|NaN/i;

async function fixture(t) {
  const store = createStore(), source = createFixtureSource(18, { later: (fn) => { queueMicrotask(fn); return 0; } });
  await new Promise((done) => { source.subscribe((m) => { store.apply(m); if (m.kind === 'pod' && m.type === 'SYNCED') done(); }); });
  source.close();
  t.after(store.clear);
  return store;
}

test('each problem has a plain story, its own cartoon, and a way with one end', async (t) => {
  const store = await fixture(t), seen = new Set();
  for (const pod of store.pods.values()) {
    const state = podState(pod, NOW, store), story = tell(workloadOf(pod, store).name, pod, state, store, NOW), steps = stepsOf(pod, state, store, NOW);
    assert.equal(Boolean(story), isProblem(state), pod.name);
    if (!story) { assert.equal(steps.length, 0); continue; }
    seen.add(state);
    assert.doesNotMatch(`${story.title} ${story.text} ${JSON.stringify(steps)}`, WORDS, pod.name);
    assert.ok(steps.some(({ id }) => id === 'message') && new Set(steps.map(({ id }) => id)).size === steps.length, pod.name);
    assert.ok(steps.every(({ id, button }) => Boolean(button) === (id !== 'watch')), pod.name);
    assert.match(messageText(pod, state, store, NOW), new RegExp(`${pod.name}[^]*What to try:\n- `));
  }
  assert.deepEqual([...seen].sort(), Object.keys(STATES).filter(isProblem).sort());
  const scenes = [...Object.keys(STATES).filter(isProblem), 'stops', 'ship', 'closed', 'way', 'ready'].map(scene);
  assert.equal(new Set(scenes).size, scenes.length);
});

test('a program that ends without an error has its own story', async (t) => {
  const store = await fixture(t), pod = [...store.pods.values()].find((p) => p.owner === 'quitter');
  assert.equal(tell('quitter', pod, 'crash', store, NOW).scene, 'stops');
  assert.deepEqual([tellNode({ name: 'a' }, { tone: 'bad', text: 'Not ready' }).scene, tellNode({ name: 'a' }, { tone: 'warn', text: 'No new pods' }).scene], ['unknown', 'closed']);
});

test('one step after the other, and a new problem starts again', () => {
  const store = createStore(), pod = makePod('shop', 'a', {}), steps = [{ id: 'log' }, { id: 'message' }, { id: 'watch' }];
  assert.equal(stepNow(pod, 'crash', steps), 0);
  didStep(pod, 'crash', 'log');
  assert.equal(stepNow(pod, 'crash', steps), 1);
  didStep(pod, 'crash', 'message');
  assert.equal(stepNow(pod, 'crash', steps), 2);
  assert.equal(stepNow(pod, 'oom', steps), 0);
  store.clear();
});

test('an older version is the first step, and never a promise', () => {
  const store = createStore(), pod = makePod('lab', 'typo-1', { ready: false, reason: 'ImagePullBackOff' });
  const plain = stepsOf(pod, 'image', store, NOW), [back, ...rest] = stepsOf(pod, 'image', store, NOW, { button: 'Go back to revision 2 (typo:1.4.0)', differs: 'Revision 2 uses another image.', action: {} });
  assert.deepEqual(rest, plain);
  assert.equal(back.button, 'Go back to revision 2 (typo:1.4.0)');
  assert.match(back.text, /does not always help/);
  assert.deepEqual(stepsOf(pod, 'image', store, NOW, { why: 'paused' }), plain);
  assert.equal(stepsOf(pod, 'image', store, NOW, { reading: true })[0].button, '');
  store.clear();
});

const put = (store, kind, ...objects) => objects.forEach((object) => store.apply({ kind, type: 'SET', object }));

test('a node says what its state means, and who is touched', () => {
  const store = createStore(), lost = { ready: false, conditions: [{ type: 'Ready', status: 'Unknown', reason: 'NodeStatusUnknown', message: 'no news' }] };
  const node = makeNode('a', lost), on = (name, owner, ownerKind, at, ready) => makePod('shop', name, { owner, ownerKind, node: at, ready });
  put(store, 'node', node, makeNode('b'));
  put(store, 'pod', on('w1', 'web', 'Deployment', 'a', false), on('w2', 'web', 'Deployment', 'b', true), on('c1', 'zoo', 'Deployment', 'a', false), on('d1', 'agent', 'DaemonSet', 'a', false), on('api', 'api', 'Node', 'a', false), on('x', 'other', 'Deployment', 'b', true));
  assert.deepEqual(touchedBy(node, store).map(({ own, here, all, alone }) => [own.name, here, all, alone]), [['zoo', 1, 1, true], ['agent', 1, 1, false], ['web', 1, 2, false]]);
  assert.match(nodeMessage(node, store), /The node a needs a look: Not ready\.\n\n- Ready is Unknown, NodeStatusUnknown, no news\n- Workloads.*shop\/zoo \(no ready pod on another node\)/);
  const says = (changes) => { const one = makeNode('a', changes); return tellNode(one, nodeState(one)); };
  assert.match(says({ unschedulable: true }).text, /Somebody closed it for new pods \(cordon\)/);
  assert.match(says({ unschedulable: true, conditions: [{ type: 'DiskPressure', status: 'True' }] }).text, /cordon.*disk is almost full/);
  assert.match(says(lost).title, /does not answer/);
  assert.match(says({ ready: false, conditions: [{ type: 'Ready', status: 'False' }] }).title, /is not ready/);
  assert.deepEqual(nodeSteps(nodeState(makeNode('a'))), []);
  for (const changes of [lost, { unschedulable: true }, { conditions: [{ type: 'MemoryPressure', status: 'True' }] }]) assert.equal(nodeSteps(nodeState(makeNode('a', changes)))[0].id, 'message');
  store.clear();
});

test('a service names the break on the way to its pods', () => {
  const store = createStore(), pod = (name, labels, changes) => makePod('shop', name, { owner: name, ownerKind: 'Deployment', labels, ...changes });
  put(store, 'pod', pod('cart', { app: 'cart' }), pod('slow', { app: 'slow' }, { ready: false }), pod('old', { app: 'old' }, { phase: 'Terminating' }), pod('other', { 'app.kubernetes.io/name': 'shopfront' }));
  put(store, 'workload', makeWorkload('Deployment', 'shop', 'sleepy', { desired: 0 }));
  const says = (app, changes) => { const { gap, text, title } = tellService(makeService('shop', 's', { selector: { app }, ...changes }), store); return `${gap}|${title || text}`; };
  assert.equal(says('cart'), '|Requests go to 1 ready pod.');
  assert.equal(says('slow'), 'ready|No pod behind it is ready');
  assert.equal(says('slow', { notReadyToo: true }), '|Requests go to its pod, also if they are not ready.');
  assert.equal(says('card'), 'match|No pod matches this selector');
  assert.equal(says('old'), 'match|No pod matches this selector', 'a pod that leaves does not count');
  assert.equal(says('sleepy'), 'asleep|Its workload is scaled to 0');
  assert.equal(tellService(makeService('shop', 's', { selector: {} }), store), null);

  const near = (selector) => nearlyMatching(makeService('shop', 's', { selector }), store).map(({ own, instead }) => `${own.name}: ${instead}`);
  assert.deepEqual(near({ app: 'card' }), ['cart: app=cart']);
  assert.deepEqual(near({ app: 'shopfront' }), ['other: app.kubernetes.io/name=shopfront']);
  assert.deepEqual(near({ app: 'cart', tier: 'front' }), ['cart: no label tier']);
  assert.deepEqual(near({ app: 'nobody' }), []);
  assert.match(serviceMessage(makeService('shop', 's', { selector: { app: 'card' } }), store, NOW), /looks for pods with: app=card\n- cart has nearly the same: app=cart/);
  store.clear();
});
