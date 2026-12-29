// The pure parts of the harbour: which card, which box, which place, which words.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeNode, makePod, makeWorkload } from '../../web/fixtures.js';
import { IDLE, LOOP, MOVES, moveFor } from '../../web/motion.js';
import { arrange, choose, keyOf } from '../../web/boxes.js';
import { nodesText, podCount } from '../../web/nodes.js';
import { CALM_MS, countText, goneText, groupsOf, helpText, inWords, isAllReady, settle, shelfItems, titleText } from '../../web/overview.js';
import { isProblem, STATES } from '../../web/state.js';
import { createStore } from '../../web/store.js';

const ROUTE = { ns: '', q: '', filter: '' };
const pods = (states) => states.map((state, i) => ({ id: `p${i}`, uid: `p${i}`, state }));
const stateOf = (pod) => pod.state;
const keys = (list) => list.map(keyOf).join(' ');
const names = (list) => new Set(list.map(keyOf));

function storeOf(...messages) {
  const store = createStore();
  messages.forEach(([kind, object]) => store.apply({ kind, type: 'SET', object }));
  return store;
}




test('too many pods: problems first, then the oldest. What is drawn stays drawn', () => {
  const list = pods(['ready', 'ready', 'ready', 'ready', 'crash']);
  const first = choose(list, stateOf, new Set(), 3);
  assert.equal(keys(first), 'p0 p1 p4');
  list[3].state = 'oom';
  assert.equal(keys(choose(list, stateOf, names(first), 3)), 'p0 p3 p4');
});

test('only the newest 3 finished pods are drawn, but a drawn pod that finishes stays', () => {
  const list = pods(['done', 'done', 'done', 'done', 'done', 'ready']);
  const first = choose(list, stateOf, new Set(), 150, { finished: 3 });
  assert.equal(keys(first), 'p2 p3 p4 p5');
  list[5].state = 'done';
  assert.equal(keys(choose(list, stateOf, names(first), 150, { finished: 3 })), 'p2 p3 p4 p5');
});

test('known boxes keep their place and new ones come last', () => {
  const list = pods(['ready', 'ready', 'ready', 'ready']), [a, b, c, d] = list;
  assert.equal(keys(arrange(['p2', 'p0'], [a, b, c], names(list))), 'p2 p0 p1');
  assert.equal(keys(arrange(['p0', 'p1'], [b, c], new Set(['p1', 'p2']))), 'p1 p2', 'p0 is deleted');
  assert.equal(keys(arrange(['p0', 'p1', 'p2'], [a, c, d], names(list))), 'p0 p3 p2', 'p1 gives its place to p3');
});

test('namespaces: A to Z, system namespaces last, jobs of a CronJob in one card, pods without an owner alone', () => {
  const store = storeOf(
    ['workload', makeWorkload('CronJob', 'shop', 'report')], ['workload', makeWorkload('Job', 'shop', 'report-1', { owner: 'report' })],
    ['workload', makeWorkload('Deployment', 'app', 'idle')],
    ['pod', makePod('shop', 'report-1-x', { owner: 'report-1', ownerKind: 'Job' })], ['pod', makePod('shop', 'shell')],
    ['pod', makePod('kube-system', 'api', { ownerKind: 'Node', owner: 'node-a' })], ['pod', makePod('zoo', 'cat')],
  );
  const groups = groupsOf(store, ROUTE, 0);
  assert.deepEqual(groups.map((group) => group.ns), ['app', 'shop', 'zoo', 'kube-system']);
  assert.deepEqual(groups[1].cards.map(({ kind, name, pods: own }) => `${kind} ${name} ${own.length}`), ['CronJob report 1', 'Pod shell 1']);
  assert.deepEqual(groupsOf(store, { ...ROUTE, ns: 'zoo' }, 0).map((group) => group.ns), ['zoo']);
  assert.deepEqual(groupsOf(store, { ...ROUTE, q: 'shell' }, 0).flatMap((group) => group.cards.map((card) => card.name)), ['shell']);
});

test('the words of a card', () => {
  const card = (kind, states, workload) => countText({ kind, workload: workload ? makeWorkload(kind, 'a', 'b', workload) : null, pods: pods(states) }, stateOf);
  assert.equal(card('Deployment', ['ready', 'starting'], { desired: 2 }), '1 of 2 ready, 1 starting');
  assert.equal(card('Deployment', ['ready', 'leaving'], { desired: 1 }), '1 of 1 ready');
  assert.equal(card('Deployment', [], { desired: 0 }), 'Scaled to 0');
  assert.equal(card('Deployment', [], { desired: 2 }), '0 of 2 ready');
  assert.equal(card('CronJob', [], {}), 'No jobs yet');
  assert.equal(card('CronJob', [], { suspended: true }), 'Suspended');
  assert.equal(card('Job', ['done'], {}), 'Finished');
  assert.equal(card('Job', ['done', 'ready'], {}), 'Running');
  assert.equal(card('Job', ['failed'], {}), 'Failed');
  assert.equal(card('Rollout', ['ready', 'ready']), '2 of 2 ready');
  assert.equal(card('Pod', ['ready']), 'Ready');
  assert.deepEqual([titleText(18, 6), titleText(18, 1), titleText(18, 0), titleText(1, 0), titleText(1, 1), titleText(0, 0), titleText(18, 0, 1), titleText(18, 2, 1)],
    ['6 of 18 pods need help', '1 of 18 pods needs help', 'All 18 pods are fine', 'The pod is fine', 'The pod needs help', 'No pods', '1 node needs help', '2 of 18 pods need help']);
});

test('a workload is all ready only with all its pods', () => {
  const ready = (states, desired) => isAllReady({ workload: { desired }, pods: pods(states) }, stateOf);
  assert.deepEqual([ready(['ready', 'ready'], 2), ready(['ready'], 2), ready(['ready', 'leaving'], 1), ready([], 0)], [true, false, true, false]);
});


test('the words of the nodes', () => {
  const [good, closed, lost] = [makeNode('a'), makeNode('b', { unschedulable: true }), makeNode('c', { ready: false })];
  assert.equal(nodesText([good]), 'all ready');
  assert.equal(nodesText([good, closed, lost]), '1 not ready, 1 with a warning');
  assert.deepEqual([podCount(6, good, ''), podCount(6, good, 'shop'), podCount(1, { maxPods: 0 }, '')], ['6 of 110 pods', '6 pods in shop', '1 pod']);
});

test('every change of a state has its move, and shows its state again now and then', () => {
  assert.deepEqual([moveFor(null, 'starting'), moveFor('starting', 'warming'), moveFor('warming', 'ready'), moveFor('ready', null)], ['lower', 'land', 'wake', 'lift']);
  for (const state of Object.keys(STATES)) {
    assert.ok(LOOP[state] || MOVES[moveFor('ready', state)], state);
    if (isProblem(state)) assert.deepEqual(IDLE[state], [moveFor('ready', state)], state);
  }
});

test('healthy boxes make only small moves', () => {
  for (const name of [...IDLE.ready, ...IDLE.done, ...IDLE.warming]) for (const { m } of MOVES[name][2]) assert.ok(Math.abs(m[0]) <= 4 && Math.abs(m[1]) <= 4 && !m[2], name);
});


test('a workload goes to the help list at once, and back only after one minute without a problem', () => {
  const troubled = new Map(), card = (state) => [{ id: 'a', pods: pods([state, 'ready']) }];
  assert.equal(settle(troubled, card('ready'), stateOf, 0), null);
  assert.equal(troubled.size, 0);
  settle(troubled, card('crash'), stateOf, 1000);
  assert.deepEqual(troubled.get('a'), { tone: 'bad', since: null });
  assert.equal(settle(troubled, card('ready'), stateOf, 5000), 5000 + CALM_MS, 'it tells when to look again');
  settle(troubled, card('crash'), stateOf, 40_000);
  assert.equal(settle(troubled, card('ready'), stateOf, 50_000), 50_000 + CALM_MS, 'a new problem starts the minute again');
  assert.ok(troubled.has('a'));
  assert.equal(settle(troubled, card('ready'), stateOf, 50_000 + CALM_MS), null);
  assert.equal(troubled.size, 0);
});

test('one line for a workload: the worst state, the fact, and what else is wrong', () => {
  const say = (states, desired) => helpText({ kind: 'Deployment', workload: { desired }, pods: pods(states) }, stateOf, (pod) => STATES[pod.state].label, (pod) => `fact of ${pod.id}`);
  assert.deepEqual({ ...say(['ready', 'notready', 'crash', 'crash', 'oom'], 5), pod: null }, { state: 'crash', text: 'Keeps crashing', why: 'fact of p2, and 1 more: not ready, and 1 more: out of memory', number: '1 of 5 ready', pod: null });
  assert.equal(say(['crash'], 1).number, '', '"0 of 1 ready" says nothing new');
  assert.equal(say(['ready', 'ready'], 2).why, 'Fine again');
  assert.equal(say(['ready', 'starting'], 2).why, 'On its way');
  assert.equal(say([], 2).text, '0 of 2 ready');
});

test('the words of the single lines', () => {
  assert.deepEqual([goneText(6, 6), goneText(1, 1), goneText(3, 2)], ['All 6 workloads need help, see above', 'Its workload needs help, see above', 'All 3 workloads are in the list above']);
  assert.deepEqual([inWords(['a']), inWords(['a', 'b']), inWords(['a', 'b', 'c'])], ['a', 'a and b', 'a, b and c']);
});

test('the menu of a shelf: details, history, and the actions of the panel', () => {
  const gone = [], ctx = { store: createStore(), nav: { key: () => 'k', go: (patch) => gone.push(patch) }, source: () => ({ writable: true }) }, sel = { kind: 'deployment', ns: 'a', name: 'b' };
  const items = (kind, options) => shelfItems(ctx, sel, () => makeWorkload(kind, 'a', 'b', options)), ids = (...args) => items(...args).map(({ id }) => id).join(' ');
  assert.equal(ids('Deployment'), 'details history scale restart pause');
  assert.equal(ids('Deployment', { paused: true }), 'details history scale restart resume');
  assert.deepEqual([ids('StatefulSet'), ids('DaemonSet'), ids('CronJob')], ['details history scale restart', 'details history restart', 'details']);
  assert.equal(shelfItems(ctx, sel, () => null), null, 'the workload is gone');
  items('Deployment').slice(0, 2).forEach(({ run }) => run());
  assert.deepEqual(gone, [{ sel, tab: 'summary' }, { sel, tab: 'history' }]);
});
