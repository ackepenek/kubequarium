import assert from 'node:assert/strict';
import test from 'node:test';
import { createStore } from '../../web/store.js';

const NEEDED = ['namespace', 'node', 'service', 'event', 'pod'], WORKLOADS = ['Deployment', 'StatefulSet', 'DaemonSet', 'Job', 'CronJob'];
const loaded = () => {
  const store = createStore();
  NEEDED.forEach((kind) => store.apply({ kind, type: 'SYNCED' }));
  WORKLOADS.forEach((source) => store.apply({ kind: 'workload', type: 'SYNCED', source }));
  return store;
};

test('ingresses never make the page wait, and a refused list does not make it partly', () => {
  const store = loaded();
  assert.equal(store.status.phase, 'live');
  store.apply({ kind: 'ingress', type: 'ERROR', object: { code: 'forbidden', text: 'no' } });
  assert.equal(store.status.phase, 'live');
  assert.equal(store.status.kinds.ingress.error.code, 'forbidden');
  store.apply({ kind: 'service', type: 'ERROR', object: { code: 'forbidden', text: 'no' } });
  assert.equal(store.status.phase, 'partly');
  store.clear();
});

test('ingresses are kept, and what did not come again is gone', () => {
  const store = loaded();
  store.apply({ kind: 'ingress', type: 'SET', object: { id: 'shop/web', ns: 'shop', name: 'web' } });
  store.apply({ kind: 'ingress', type: 'SYNCED' });
  assert.equal(store.ingresses.size, 1);
  store.apply({ kind: 'ingress', type: 'DELETED', object: { id: 'shop/web' } });
  assert.equal(store.ingresses.size, 0);
  store.clear();
});
