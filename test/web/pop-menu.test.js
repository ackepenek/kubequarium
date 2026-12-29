import assert from 'node:assert/strict';
import test from 'node:test';
import { boxItems, choose } from '../../web/boxes.js';
import { actionItems, nextItem, placeOf } from '../../web/pop-menu.js';

const VIEW = { width: 320, height: 600 }, SIZE = { width: 240, height: 200 };
const at = (left, top) => ({ left, top, right: left + 42, bottom: top + 42 });

test('the menu stands under its anchor, or above it, and inside the window', () => {
  assert.deepEqual(placeOf(at(20, 100), SIZE, VIEW), { left: 20, top: 148, bottom: null, room: 444, from: 21 });
  const low = placeOf(at(290, 500), SIZE, VIEW);
  assert.deepEqual([low.left, low.top, low.bottom], [72, null, 106]);
  assert.equal(placeOf(at(-30, 100), SIZE, VIEW).left, 8);
  assert.equal(placeOf(at(20, 60), SIZE, { width: 320, height: 200 }).room, 84, 'too little room on both sides: it scrolls inside');
});

test('the keys go around', () => {
  assert.deepEqual(['ArrowDown', 'ArrowUp', 'Home', 'End', 'x'].map((key) => nextItem(key, 0, 4)), [1, 3, 0, 3, -1]);
  assert.equal(nextItem('ArrowDown', 3, 4), 0);
  assert.deepEqual([nextItem('ArrowDown', -1, 4), nextItem('ArrowUp', -1, 4)], [0, 3]);
});

function world({ phase = 'live', writable = true, key = 'k' } = {}) {
  const opened = [], went = [];
  const web = { id: 'Deployment/shop/web', kind: 'Deployment', ns: 'shop', name: 'web', desired: 2, paused: false };
  const pod = { id: 'shop/web-1', uid: 'u1', ns: 'shop', name: 'web-1', ownerKind: 'Deployment', owner: 'web', phase: 'Running' };
  const store = { status: { phase }, pods: new Map([[pod.id, pod]]), workloads: new Map([[web.id, web]]) };
  const ctx = { store, nav: { key: () => key, go: (patch) => went.push(patch) }, source: () => ({ writable }), openAction: (action) => opened.push(action) };
  return { ctx, web, pod, opened, went };
}
const ids = (items) => items.map(({ id }) => id);

test('a box has details, logs, history and delete', () => {
  const { ctx, pod, opened, went } = world(), items = boxItems(ctx, () => pod);
  assert.deepEqual(items.map(({ text }) => text), ['Details', 'Logs', 'History of web', 'Delete pod']);
  items.forEach(({ run }) => run());
  assert.deepEqual(went.map(({ sel, tab }) => `${sel.kind}/${sel.ns}/${sel.name} ${tab}`), ['pod/shop/web-1 summary', 'pod/shop/web-1 logs', 'deployment/shop/web history']);
  assert.deepEqual(opened, [{ verb: 'delete', kind: 'Pod', ns: 'shop', name: 'web-1', uid: 'u1' }]);
});

test('the pod with the open menu stays when new pods take the places, within the limit', () => {
  const pods = ['a', 'b', 'new1', 'new2'].map((uid) => ({ uid })), first = ({ uid }) => uid.startsWith('new');
  const chosen = (keep) => choose(pods, () => 'ready', new Set(['a', 'b']), 2, { first, keep }).map(({ uid }) => uid);
  assert.deepEqual(chosen(null), ['new1', 'new2']);
  assert.deepEqual(chosen('b'), ['b', 'new1']);
});

test('no history without a workload that has one', () => {
  const { ctx, pod } = world();
  for (const other of [{ ownerKind: 'Pod', owner: '' }, { ownerKind: 'Rollout' }, { ownerKind: 'Job', owner: 'j' }, { owner: 'not-read' }]) {
    assert.deepEqual(ids(boxItems(ctx, () => ({ ...pod, ...other }))), ['details', 'logs', 'delete']);
  }
  assert.equal(boxItems(ctx, () => null), null);
});

test('reasons and locks are those of the panel', () => {
  const { ctx, pod } = world();
  const remove = (own, change) => actionItems(own, 'Pod', () => ({ ...pod, ...change }))[0];
  assert.deepEqual([remove(ctx).reason, remove(ctx).locked, remove(ctx).danger], ['', false, true]);
  assert.equal(remove(ctx, { ownerKind: 'Node' }).reason, 'The node manages this pod.');
  assert.equal(remove(world({ phase: 'stale' }).ctx).reason, 'This is old data. Changes are off.');
  assert.equal(remove(world({ writable: false }).ctx).locked, true);
  assert.equal(remove(world({ key: '' }).ctx).locked, true);
});

test('an action reads the data of the moment of the click', () => {
  const { ctx, web, opened } = world();
  let now = web;
  const items = actionItems(ctx, 'Deployment', () => now);
  assert.deepEqual(ids(items), ['scale', 'restart', 'pause']);
  now = { ...web, desired: 5 };
  items[0].run();
  assert.equal(opened[0].replicas, 5);
});
