import assert from 'node:assert/strict';
import { test } from 'node:test';
import { explain } from '../../web/explain.js';
import { createFixtureSource, makeContainer, makePod } from '../../web/fixtures.js';
import { isProblem, podState, rawReason, STATES } from '../../web/state.js';
import { createStore } from '../../web/store.js';

const NOW = Date.now();

async function fixture(t) {
  const store = createStore(), source = createFixtureSource(18, { later: (fn) => { queueMicrotask(fn); return 0; } });
  await new Promise((done) => { source.subscribe((m) => { store.apply(m); if (m.kind === 'pod' && m.type === 'SYNCED') done(); }); });
  source.close();
  t.after(store.clear); // stops its timer
  const say = (owner) => { const pod = [...store.pods.values()].find((p) => p.owner === owner); return explain(pod, podState(pod, NOW, store), store, NOW); };
  return { store, say };
}
const alone = (changes) => { const store = createStore(), pod = makePod('shop', 'a', changes); return explain(pod, podState(pod, NOW, store), store, NOW); };

test('each problem has a title, a text, a proof with the raw reason, and something to try', async (t) => {
  const { store } = await fixture(t), seen = new Set();
  for (const pod of store.pods.values()) {
    const state = podState(pod, NOW, store), result = explain(pod, state, store, NOW);
    if (!isProblem(state)) { assert.equal(result, null); continue; }
    seen.add(state);
    assert.ok(result.title && result.text && result.proof.length && result.tries.length, pod.name);
    assert.match([result.text, ...result.proof, ...result.tries].join(' '), /^(?!.*(undefined|null|NaN)).*$/);
    const raw = rawReason(pod, NOW);
    if (raw) assert.ok(result.proof.includes(`Reason: ${raw}`), pod.name);
  }
  assert.deepEqual([...seen].sort(), Object.keys(STATES).filter(isProblem).sort());
});

test('a crash, with an error and without', async (t) => {
  const { say } = await fixture(t);
  assert.equal(say('crash').text, 'The program starts, stops with exit code 3, and Kubernetes starts it again. It has restarted 6 times.');
  assert.ok(say('crash').proof.includes('Exit code: 3'));
  assert.ok(say('crash').tries.includes('Check the last change of crash.'));
  assert.equal(say('quitter').title, 'Keeps stopping');
  assert.match(say('quitter').text, /^The program ends without an error/);
  assert.match(say('quitter').tries.join(' '), /A Deployment needs a program that keeps running\. For work that ends, use a Job\..*Liveness probe failed/);
  assert.match(say('proxied').tries[0], /^A sidecar/); // its owner is a Job already
  assert.ok(say('proxied').proof.includes('Container: proxy'));
});

test('the numbers and names of the pod are in the text', async (t) => {
  const { say } = await fixture(t);
  assert.match(say('hungry').text, /its limit of 256 Mi, so it was stopped/);
  assert.match(say('typo').text, /registry\.example\/app:no-such-version\.$/);
  assert.match(say('forgetful').text, /does not exist: configmap "app-config" not found\.$/);
  assert.match(say('giant').text, /3 Insufficient memory\.$/);
  assert.match(say('broken').text, /stopped with exit code 2\.$/);
  assert.match(say('far-away').text, /^The node node-c does not answer/);
  assert.ok(say('far-away').proof.includes('Message: Kubelet stopped posting node status.'));
});

test('no limit, no code, an unknown reason, and wrong settings that are no missing ConfigMap', () => {
  const stopped = (changes) => ({ containers: [makeContainer({ ready: false, ...changes })], ready: false });
  assert.match(alone({ reason: 'OOMKilled', memLimitMi: 0, ...stopped({ memLimitMi: 0, state: 'waiting', reason: 'CrashLoopBackOff', restarts: 1, lastExitCode: 137 }) }).text, /more memory than it could get/);
  assert.equal(alone({ phase: 'Failed', reason: 'Evicted', message: 'The node was low on resource: memory', ...stopped({ state: 'waiting' }) }).text, 'The pod failed: The node was low on resource: memory.');
  const strange = alone({ phase: 'Pending', reason: 'CreateContainerError', message: 'no command', ...stopped({ state: 'waiting', reason: 'CreateContainerError', restarts: 1, lastExitCode: 1 }) });
  assert.equal(strange.title, 'Failed');
  assert.equal(strange.text, 'The pod failed: no command.');
  assert.ok(strange.proof.includes('Reason: CreateContainerError') && !strange.proof.join().includes('Exit code'));
  assert.match(alone({ phase: 'Pending', reason: 'CreateContainerConfigError', message: 'container has runAsNonRoot and image will run as root', ...stopped({ state: 'waiting' }) }).text, /^The settings of the container are not valid/);
  assert.match(alone({ reason: 'CrashLoopBackOff', ...stopped({ state: 'waiting', reason: 'CrashLoopBackOff', restarts: 1, lastExitCode: 1 }) }).text, /restarted 1 time\.$/);
});

test('each problem has a short fact for one line', async (t) => {
  const { store, say } = await fixture(t);
  for (const pod of store.pods.values()) {
    const result = explain(pod, podState(pod, NOW, store), store, NOW);
    if (result) assert.match(result.short, /^(?!.*(undefined|null|NaN)).{3,}[^.]$/, pod.name);
  }
  assert.match(say('crash').short, /^Exit code 3, restarted \d+ times$/);
  assert.match(say('quitter').short, /^Ends without an error/);
  assert.equal(say('giant').short, 'Not enough memory on 3 nodes');
});
