import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFixtureSource, makePod, makeService, makeWorkload } from '../../web/fixtures.js';
import { eventGroups, eventWords, LISTS, podsText, servicePods, sortObjects } from '../../web/lists-columns.js';
import { clean, clockTime, endText, finder, isAfter, split } from '../../web/log-text.js';
import { actionsOf } from '../../web/panel-views.js';
import { isProblem, matches, podState } from '../../web/state.js';
import { createStore } from '../../web/store.js';

const NOW = Date.parse('2026-01-02T12:00:00Z');
const at = (seconds) => new Date(NOW + seconds * 1000).toISOString();
const set = (kind, object) => ({ kind, type: 'SET', object });

function fixtureStore() {
  const store = createStore(), tasks = [];
  createFixtureSource(18, { now: () => NOW, later: (fn) => tasks.push(fn) }).subscribe(store.apply);
  tasks.shift()();
  return store;
}

// ---- lists ----

test('workloads lists all five kinds, with words for each', () => {
  const store = fixtureStore(), env = { store, now: NOW };
  assert.deepEqual([...new Set([...store.workloads.values()].map((w) => w.kind))].sort(), ['CronJob', 'DaemonSet', 'Deployment', 'Job', 'StatefulSet']);
  const text = (id) => podsText(store.workloads.get(id), env).text;
  assert.equal(text('Deployment/shop/web'), '2 of 3 ready');
  assert.equal(text('Job/shop/nightly-report-29381760'), 'Finished');
  assert.equal(text('Job/trouble/broken'), 'Failed');
  assert.equal(text('Job/shop/import'), '1 running');
  assert.equal(text('CronJob/shop/nightly-report'), 'Ran 11 min ago');
  assert.equal(text('Deployment/zz-answers/fail-gone'), 'Scaled to 0');
});

test('a job can fail a pod and still finish', () => {
  const env = { store: createStore(), now: NOW };
  assert.equal(podsText(makeWorkload('Job', 'shop', 'x', { failed: 2, succeeded: 1 }), env).text, 'Finished');
  assert.equal(podsText(makeWorkload('Job', 'shop', 'x', { failed: 2, active: 1 }), env).text, '1 running');
  assert.equal(podsText(makeWorkload('CronJob', 'shop', 'x', { suspended: true }), env).text, 'Suspended');
  assert.equal(podsText(makeWorkload('CronJob', 'shop', 'x'), env).text, 'No jobs yet');
});

test('a workload without any pod is a warning, but not when it is scaled to 0', () => {
  const env = { store: createStore(), now: NOW };
  assert.equal(podsText(makeWorkload('Deployment', 'shop', 'x', { desired: 2 }), env).tone, 'warn');
  assert.equal(podsText(makeWorkload('Deployment', 'shop', 'x'), env).tone, '');
});

test('services count the ready pods that match', () => {
  const store = createStore();
  store.apply(set('pod', makePod('shop', 'a', { labels: { app: 'web' } })));
  store.apply(set('pod', makePod('shop', 'b', { labels: { app: 'web' }, ready: false })));
  store.apply(set('pod', makePod('shop', 'c', { labels: { app: 'slow' }, ready: false })));
  const words = (name, changes) => { const { text, tone } = servicePods(makeService('shop', name, changes), store); return [text, tone]; };
  assert.deepEqual(words('web'), ['1 ready', '']);
  assert.deepEqual(words('slow'), ['0 of 1 ready', 'warn']);
  assert.deepEqual(words('nobody'), ['None', 'warn']);
  assert.deepEqual(words('mail', { selector: {} }), ['No selector', 'calm']);
});

test('the first order is problems, then the name', () => {
  const store = fixtureStore(), env = { store, now: NOW };
  const pods = sortObjects([...store.pods.values()], LISTS.pods, null, env);
  const bad = pods.map((pod) => isProblem(podState(pod, NOW, store)));
  assert.equal(bad.lastIndexOf(true) + 1, bad.indexOf(false));
  const names = pods.slice(0, bad.indexOf(false)).map((pod) => pod.name);
  assert.deepEqual(names, [...names].sort());
});

test('a click on a header sorts by the value and not by the words', () => {
  const env = { store: createStore(), now: NOW };
  const pods = [makePod('a', 'web-10', { restarts: 10, created: at(-60) }), makePod('a', 'web-9', { restarts: 9, created: at(-7200) }), makePod('a', 'web-2', { restarts: 100, created: at(-5) })];
  const names = (key, down) => sortObjects(pods, LISTS.pods, { key, down }, env).map((pod) => pod.name).join(' ');
  assert.equal(names('name', false), 'web-2 web-9 web-10');
  assert.equal(names('restarts', true), 'web-2 web-10 web-9');
  assert.equal(names('age', false), 'web-2 web-10 web-9');
});

test('events start with the newest', () => {
  const event = (id, time) => ({ id, time, name: 'x', ns: 'a', kind: 'Pod', reason: '', message: '', count: 1, warning: false });
  const events = [event('old', at(-60)), event('none', null), event('new', at(-1))];
  assert.deepEqual(sortObjects(events, LISTS.events, null, {}).map((e) => e.id), ['new', 'old', 'none']);
});

test('events are one row for each object and reason, with the count of all and the last time', () => {
  const store = createStore();
  const add = (id, reason, time, count, message, warning = false) => store.apply(set('event', { id, time, name: 'x', ns: 'a', kind: 'Pod', reason, message, count, warning }));
  add('1', 'BackOff', at(-9), 4, 'new', true);
  add('2', 'BackOff', at(-60), 3, 'old', true);
  add('3', 'Pulled', at(-5), 1, 'ok');
  const groups = [...eventGroups(store).values()];
  assert.deepEqual(groups.map(({ reason, count, message, time }) => [reason, count, message, time]), [['BackOff', 7, 'new', at(-9)], ['Pulled', 1, 'ok', at(-5)]]);
  add('4', 'BackOff', at(-1), 1, 'newest', true);
  assert.equal([...eventGroups(store).values()][0].count, 8);
});

test('events speak plain words, and an unknown reason stands for itself', () => {
  assert.equal(eventWords({ kind: 'Pod', reason: 'Failed', message: 'Failed to pull image: not found' }), 'Cannot get its image');
  assert.equal(eventWords({ kind: 'Pod', reason: 'Failed', message: 'Error: configmap not found' }), 'Could not start a container');
  assert.notEqual(eventWords({ kind: 'Pod', reason: 'NodeNotReady', message: '' }), eventWords({ kind: 'Node', reason: 'NodeNotReady', message: '' }));
  assert.equal(eventWords({ kind: 'Pod', reason: 'Strange', message: '' }), '');
});

test('the filter "Problems" of services finds those that nobody answers for', () => {
  const store = createStore();
  store.apply(set('pod', makePod('shop', 'a', { labels: { app: 'web' } })));
  store.apply(set('pod', makePod('shop', 'b', { labels: { app: 'slow' }, ready: false })));
  const isFound = (name, changes) => matches('service', makeService('shop', name, changes), { ns: '', q: '', filter: 'problems' }, store, NOW);
  assert.equal(isFound('slow'), false, 'the pods are not read yet, so nobody knows');
  store.apply({ kind: 'pod', type: 'SYNCED' });
  assert.deepEqual([isFound('web'), isFound('slow'), isFound('nobody'), isFound('mail', { selector: {} })], [false, true, true, false]);
});

// ---- actions ----

test('the panel gives complete actions, and the reason when one is not possible', () => {
  const pod = makePod('shop', 'web-1', { ownerKind: 'Deployment', owner: 'web' });
  assert.deepEqual(actionsOf('Pod', pod), [{ text: 'Delete pod', reason: '', action: { verb: 'delete', kind: 'Pod', ns: 'shop', name: 'web-1', uid: pod.uid } }]);
  assert.equal(actionsOf('Pod', { ...pod, ownerKind: 'Node' })[0].reason, 'The node manages this pod.');
  assert.equal(actionsOf('Pod', { ...pod, phase: 'Terminating' })[0].reason, 'It is already leaving.');
  const verbs = (kind, changes) => actionsOf(kind, makeWorkload(kind, 'shop', 'x', changes)).map(({ action, reason }) => action.verb + reason);
  assert.deepEqual(verbs('Deployment', { paused: true }), ['scale', 'restartThis deployment is paused.', 'resume']);
  assert.deepEqual(verbs('Deployment'), ['scale', 'restart', 'pause']);
  assert.deepEqual(verbs('StatefulSet'), ['scale', 'restart']);
  assert.deepEqual(verbs('DaemonSet'), ['restart']);
  assert.deepEqual(verbs('Job'), []);
});

// ---- log text ----

test('a log line loses the commands for a terminal, and nothing else', () => {
  assert.equal(clean('\u001b[1;33mslow\u001b[0m <b>1</b>\r'), 'slow <b>1</b>');
  assert.equal(clean('\u001b]8;;http://x\u0007link\u001b]8;;\u0007'), 'link');
  assert.equal(clean('a\tb [33m'), 'a\tb [33m');
});

test('times are compared to the nanosecond', () => {
  assert.equal(isAfter('2026-01-02T03:04:05.000000002Z', '2026-01-02T03:04:05.000000001Z'), true);
  assert.equal(isAfter('2026-01-02T03:04:05.1Z', '2026-01-02T03:04:05.100000000Z'), false);
  assert.equal(isAfter('2026-01-02T03:04:06Z', '2026-01-02T03:04:05.9Z'), true);
  assert.match(clockTime('2026-01-02T03:04:05.123456789Z'), /^\d\d:\d\d:05\.123$/);
  assert.equal(clockTime('nonsense'), '');
});

test('find takes the text as it is, and keeps the positions right', () => {
  const hits = (text, query) => split(text, finder(query)).filter((p) => p.hit).map((p) => p.text);
  assert.deepEqual(hits('Error, error', 'error'), ['Error', 'error']);
  assert.deepEqual(hits('GET /a.b?x=[1]-2 (c)', '/a.b?x=[1]-2 ('), ['/a.b?x=[1]-2 (']);
  assert.deepEqual(hits('İstanbul error', 'error'), ['error']); // lower case of the first letter is longer
  assert.equal(split('İstanbul error', finder('error')).map((p) => p.text).join(''), 'İstanbul error');
  assert.deepEqual(split('', finder('x')), []);
  assert.equal(finder(''), null);
});

test('the end of a run is said in words', () => {
  assert.equal(endText(3, { previous: false }), 'This is the last run. It stopped with exit code 3.');
  assert.equal(endText(3, { previous: true }), 'End of the previous run. Exit code 3.');
  assert.equal(endText(0, { previous: false, empty: true }), 'This run wrote nothing. It stopped with exit code 0.');
  assert.equal(endText(null, { previous: true }), 'End of the previous run. The exit code is not known.');
});
