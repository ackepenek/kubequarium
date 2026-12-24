import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFixtureSource, makePod } from '../../web/fixtures.js';
import { didStep, messageText, stepNow, stepsOf, tell, tellNode } from '../../web/guide.js';
import { isProblem, podState, STATES, workloadOf } from '../../web/state.js';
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
  const scenes = [...Object.keys(STATES).filter(isProblem), 'stops', 'ship', 'ready'].map(scene);
  assert.equal(new Set(scenes).size, scenes.length);
});

test('a program that ends without an error has its own story', async (t) => {
  const store = await fixture(t), pod = [...store.pods.values()].find((p) => p.owner === 'quitter');
  assert.equal(tell('quitter', pod, 'crash', store, NOW).scene, 'stops');
  assert.deepEqual([tellNode({ name: 'a' }, { tone: 'bad', text: 'Not ready' }).scene, tellNode({ name: 'a' }, { tone: 'warn', text: 'No new pods' }).scene], ['unknown', 'ship']);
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
