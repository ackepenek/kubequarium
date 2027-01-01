// The one menu of an object: which items it has, where they go, and whom they belong to.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeNode, makePod, makeService, makeWorkload } from '../../web/fixtures.js';
import { objectItems } from '../../web/object-menu.js';
import { createStore } from '../../web/store.js';

function world(...messages) {
  const store = createStore(), went = [], opened = [];
  const set = (kind, object, type = 'SET') => store.apply({ kind, type, object });
  messages.forEach(([kind, object]) => set(kind, object));
  const ctx = { store, nav: { key: () => 'k', go: (patch) => went.push(patch) }, source: () => ({ writable: true }), openAction: (action) => opened.push(action) };
  const ids = (kind, ns, name) => objectItems(ctx, { kind, ns, name })()?.map(({ id }) => id).join(' ') ?? null;
  return { ctx, set, went, opened, ids };
}

test('a workload has details, history, and the actions of the panel', () => {
  const of = (kind, options) => world(['workload', makeWorkload(kind, 'a', 'b', options)]).ids(kind.toLowerCase(), 'a', 'b');
  assert.equal(of('Deployment'), 'details history scale restart pause');
  assert.equal(of('Deployment', { paused: true }), 'details history scale restart resume');
  assert.deepEqual([of('StatefulSet'), of('DaemonSet'), of('CronJob'), of('Job')], ['details history scale restart', 'details history restart', 'details', 'details']);
});

test('a pod has details, logs, the history of its workload, and delete', () => {
  const pod = makePod('shop', 'web-1', { owner: 'web', ownerKind: 'Deployment' });
  const { ctx, went, opened } = world(['pod', pod], ['workload', makeWorkload('Deployment', 'shop', 'web')]), items = objectItems(ctx, { kind: 'pod', ns: 'shop', name: 'web-1' })();
  assert.deepEqual(items.map(({ text }) => text), ['Details', 'Logs', 'History of web', 'Delete pod']);
  items.forEach(({ run }) => run());
  assert.deepEqual(went.map(({ sel, tab }) => `${sel.kind}/${sel.ns}/${sel.name} ${tab}`), ['pod/shop/web-1 summary', 'pod/shop/web-1 logs', 'deployment/shop/web history']);
  assert.deepEqual(opened, [{ verb: 'delete', kind: 'Pod', ns: 'shop', name: 'web-1', uid: pod.uid }]);
});

test('no history without a workload that has one', () => {
  for (const owner of [{}, { ownerKind: 'Rollout', owner: 'r' }, { ownerKind: 'Job', owner: 'j' }, { ownerKind: 'Deployment', owner: 'not-read' }]) {
    assert.equal(world(['pod', makePod('a', 'p', owner)]).ids('pod', 'a', 'p'), 'details logs delete');
  }
});

test('a node and a service have their details at least', () => {
  const { ids } = world(['node', makeNode('n')], ['service', makeService('a', 's')]);
  assert.match(ids('node', '', 'n'), /^details/);
  assert.match(ids('service', 'a', 's'), /^details/);
});

test('the items are asked again: new data comes in, and an object that is gone or another one ends the menu', () => {
  const web = makeWorkload('Deployment', 'a', 'web', { uid: 'one' }), { ctx, set } = world(['workload', web]);
  const items = objectItems(ctx, { kind: 'deployment', ns: 'a', name: 'web' });
  set('workload', { ...web, paused: true });
  assert.ok(items().some(({ id }) => id === 'resume'));
  set('workload', { ...web, uid: 'two' });
  assert.equal(items(), null, 'the same name, but another object');
  set('workload', web);
  set('workload', web, 'DELETED');
  assert.equal(items(), null);
  assert.equal(objectItems(ctx, { kind: 'pod', ns: 'a', name: 'nobody' })(), null);
});

test('a node can be closed, opened again and emptied, but not from a program that has only one namespace', () => {
  const texts = (node, info) => { const { ctx } = world(['node', node]); return objectItems({ ...ctx, info }, { kind: 'node', ns: '', name: 'n' })().map(({ text, reason }) => `${text}${reason ? ' off' : ''}`); };
  assert.deepEqual(texts(makeNode('n')), ['Details', 'Cordon', 'Drain']);
  assert.deepEqual(texts(makeNode('n', { unschedulable: true })), ['Details', 'Uncordon', 'Drain']);
  assert.deepEqual(texts(makeNode('n'), () => ({ namespace: 'shop' })), ['Details', 'Cordon off', 'Drain off']);
});
