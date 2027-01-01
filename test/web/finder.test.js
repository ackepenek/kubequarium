import assert from 'node:assert/strict';
import { test } from 'node:test';
import { elsewhere, rankOf, search, stateOf, verbsOf, wordsOf } from '../../web/finder.js';
import { makeNode, makePod, makeService, makeWorkload } from '../../web/fixtures.js';
import { createStore } from '../../web/store.js';

const T0 = Date.parse('2026-01-02T12:00:00Z');
const BAD = { phase: 'Pending', ready: false, reason: 'ImagePullBackOff' };

function filled(...objects) {
  const store = createStore();
  for (const [kind, object] of objects) store.apply({ kind, type: 'SET', object });
  return store;
}
const pod = (ns, name, owner, changes) => ['pod', makePod(ns, name, { owner, ownerKind: 'Deployment', labels: { app: owner }, ...changes })];
const deployment = (ns, name) => ['workload', makeWorkload('Deployment', ns, name)];
// The menu of an object: a workload can restart, a pod can only go.
const itemsOf = (sel) => () => (sel.kind === 'pod' ? [{ id: 'logs', text: 'Logs' }, { id: 'history', text: 'History of web' }, { id: 'delete', text: 'Delete pod' }]
  : sel.kind === 'deployment' ? [{ id: 'details', text: 'Details' }, { id: 'history', text: 'History' }, { id: 'restart', text: 'Restart' }] : [{ id: 'details', text: 'Details' }]);
const found = (store, text) => search(store, text, T0, itemsOf).rows.map((row) => [row.verb, row.kind, row.ns, row.name].filter(Boolean).join(' '));

test('words, and the actions that they mean', () => {
  assert.deepEqual(wordsOf('  Shop/Web  restart '), ['shop', 'web', 'restart']);
  assert.deepEqual(verbsOf('restart'), ['restart']);
  assert.deepEqual(verbsOf('res'), ['restart', 'resume']);
  assert.deepEqual(verbsOf('undo'), ['history']);
  assert.deepEqual(['re', 'web', 'restarts'].map(verbsOf), [[], [], []]);
});

test('exact, then start, then middle, then the other texts', () => {
  assert.deepEqual(['web', 'web-api', 'my-web', 'db'].map((name) => rankOf(name, ['web'], () => 'shop')), [0, 1, 2, -1]);
  assert.equal(rankOf('db', ['shop'], () => 'Shop'), 3);
  assert.equal(rankOf('web', ['web', 'shop'], () => 'shop'), 0);
  assert.equal(rankOf('web', ['web', 'bank'], () => 'shop'), -1);
  assert.equal(rankOf('log-agent', ['log', 'agent']), 1);
});

test('the order of the rows, and problems win a tie', () => {
  const store = filled(deployment('shop', 'my-web'), deployment('shop', 'web'), deployment('bank', 'web-a'), deployment('shop', 'web-b'), pod('shop', 'web-b-1', 'web-b', BAD), ['node', makeNode('web')]);
  assert.deepEqual(found(store, 'web'), ['Deployment shop web', 'Node web', 'Deployment shop web-b', 'Pod shop web-b-1', 'Deployment bank web-a', 'Deployment shop my-web']);
  assert.deepEqual(found(store, 'bank/web'), ['Deployment bank web-a']);
  assert.deepEqual(found(store, 'image missing'), ['Deployment shop web-b', 'Pod shop web-b-1']);
  assert.deepEqual(found(store, 'zzz'), []);
});

test('"restart web" puts the action first, in any order of the words', () => {
  const store = filled(deployment('shop', 'web'), deployment('shop', 'web-b'), pod('shop', 'web-1', 'web'));
  assert.deepEqual(found(store, 'restart web'), ['restart Deployment shop web', 'restart Deployment shop web-b', 'Deployment shop web', 'Deployment shop web-b', 'Pod shop web-1']);
  assert.deepEqual(found(store, 'web res').slice(0, 2), ['restart Deployment shop web', 'restart Deployment shop web-b']);
  assert.equal(found(store, 'delete web')[0], 'delete Pod shop web-1');
  assert.deepEqual(found(store, 'rollback web').slice(0, 2), ['history Deployment shop web', 'history Deployment shop web-b'], 'a pod sends to its workload');
  assert.deepEqual(found(store, 'restart nope'), []);
});

test('a name that starts with the word of an action is not hidden behind actions', () => {
  const store = filled(deployment('shop', 'log-agent'), pod('shop', 'agent-1', 'log-agent'));
  assert.equal(found(store, 'log')[0], 'Deployment shop log-agent');
  assert.equal(found(store, 'log agent')[0], 'Deployment shop log-agent');
  assert.equal(found(store, 'log agent')[1], 'logs Pod shop agent-1');
});

test('at most 50 rows, and the number of all', () => {
  const store = filled(...Array.from({ length: 300 }, (_, i) => pod('shop', `web-${i}`, 'web')));
  const { rows, total } = search(store, 'web', T0, itemsOf);
  assert.deepEqual([rows.length, total], [50, 300]);
  assert.equal(search(store, 'delete web', T0, itemsOf).rows.length, 50);
});

test('views and namespaces are found, and without a text the problems come first', () => {
  const store = filled(deployment('shop', 'web'), pod('shop', 'web-1', 'web', BAD), pod('shop', 'alone', 'gone', BAD), deployment('shop', 'fine'), deployment('shop', 'lost'), pod('shop', 'lost-1', 'lost', { node: 'n1' }), ['namespace', { id: 'shop', name: 'shop' }], ['node', makeNode('n1', { ready: false })]);
  assert.equal(found(store, 'pods')[0], 'View Pods');
  assert.equal(found(store, 'shop')[0], 'Namespace shop');
  const { rows } = search(store, ' ', T0, itemsOf);
  assert.deepEqual(rows.map(({ name }) => name), ['n1', 'web', 'alone', 'Overview', 'Map', 'Workloads', 'Pods', 'Services', 'ConfigMaps', 'Nodes', 'Events']);
  assert.deepEqual(rows.filter(({ head }) => head).map(({ head, name }) => [head, name]), [['Needs help', 'n1'], ['Go to', 'Overview']]);
});

test('the state in words', () => {
  const store = filled(deployment('shop', 'web'), pod('shop', 'web-1', 'web', BAD), ['service', makeService('shop', 'empty', { selector: { app: 'none' } })]);
  const text = (type, object) => { const { text: words, tone } = stateOf({ type, object }, store, T0); return `${words} ${tone}`; };
  assert.equal(text('workload', store.workloads.get('Deployment/shop/web')), 'Image missing bad');
  assert.equal(text('pod', store.pods.get('shop/web-1')), 'Image missing bad');
  assert.equal(text('service', store.services.get('shop/empty')), 'No pods warn');
  assert.equal(text('node', makeNode('n')), 'Ready fine');
});

test('an empty view knows where else the text is', () => {
  const store = filled(deployment('shop', 'web'), pod('shop', 'web-1', 'web'), pod('shop', 'web-2', 'web'), pod('bank', 'web-3', 'web'));
  assert.deepEqual(elsewhere(store, { ns: 'shop' }, 'services', 'web', T0), [{ view: 'workloads', count: 1 }, { view: 'pods', count: 2 }]);
  assert.deepEqual(elsewhere(store, { ns: '' }, 'workloads', 'web', T0), [{ view: 'pods', count: 3 }]);
  assert.deepEqual(elsewhere(store, { ns: '' }, 'workloads', ' ', T0), []);
});

test('events count in groups, as in their list', () => {
  const event = (id) => ['event', { id, kind: 'Pod', ns: 'shop', name: 'web-1', reason: 'BackOff', message: 'back-off', warning: true, count: 2, time: '2026-01-02T11:00:00Z' }];
  const store = filled(event('a'), event('b'));
  assert.deepEqual(elsewhere(store, { ns: '' }, 'pods', 'web', T0), [{ view: 'events', count: 1 }]);
  assert.deepEqual(found(store, 'web'), ['Event 1 event']);
});
