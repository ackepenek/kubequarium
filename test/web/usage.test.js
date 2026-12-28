import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { createDemoSource } from '../../web/demo-source.js';
import { figure } from '../../web/figure.js';
import { makeContainer, makeNode, makePod } from '../../web/fixtures.js';
import { nearMessage, tellNear } from '../../web/guide.js';
import { LISTS, sortObjects } from '../../web/lists-columns.js';
import { STATES } from '../../web/state.js';
import { createStore } from '../../web/store.js';
import { containersOf, cpuOfLimit, cpuText, fullest, isNear, loadOf, memOfLimit, memText, totalOf, usageProblem } from '../../web/usage.js';

const use = (cpuM, memMi) => ({ cpuM, memMi });
const storeOf = (pods, nodes = {}, error = null) => ({ usage: { pods, nodes, error } });

test('the fullest container counts, not the sum', () => {
  const pod = makePod('shop', 'web', { containers: [makeContainer({ memLimitMi: 1000 }), makeContainer({ name: 'proxy', memLimitMi: 100 })] });
  const store = storeOf({ 'shop/web': { app: use(100, 200), proxy: use(20, 95) } });
  assert.equal(fullest(pod, store).name, 'proxy');
  assert.equal(isNear(pod, store), true);
  assert.deepEqual(totalOf(pod, store), { cpuM: 120, memMi: 295 });
  assert.equal(memOfLimit(fullest(pod, store)), '95 Mi of 100 Mi (95 %)');
});

test('no measurement, no limit and a stopped container are no warning', () => {
  const pod = makePod('shop', 'web');
  for (const store of [{ usage: null }, storeOf({}), storeOf({ 'shop/web': {} })]) {
    assert.deepEqual([fullest(pod, store), totalOf(pod, store), isNear(pod, store)], [null, null, false]);
  }
  const free = makePod('shop', 'web', { containers: [makeContainer({ memLimitMi: 0, cpuLimitM: 0 })] }), store = storeOf({ 'shop/web': { app: use(1500, 5000) } });
  assert.equal(isNear(free, store), false);
  const [one] = containersOf(free, store);
  assert.deepEqual([memOfLimit(one), cpuOfLimit(one)], ['4.9 Gi, no limit', '1.5 CPU, no limit']);
  const stopped = makePod('shop', 'web', { containers: [makeContainer({ state: 'waiting' })] });
  assert.equal(totalOf(stopped, store), null, 'the numbers of the last run are old');
});

test('small numbers have words', () => {
  assert.deepEqual([cpuText(0), cpuText(3), cpuText(250), memText(0)], ['0 CPU', 'under 0.01 CPU', '0.25 CPU', 'under 1 Mi']);
});

test('a ship is as deep as its larger load', () => {
  const node = makeNode('a', { cpu: 4, memoryMi: 1000 });
  assert.deepEqual(loadOf(node, storeOf({}, { a: use(1000, 800) })), { cpu: .25, mem: .8, load: .8 });
  assert.equal(loadOf(node, storeOf({}, { a: use(9000, 1) })).load, 1);
  assert.equal(loadOf({ ...node, ready: false }, storeOf({}, { a: use(1, 1) })), null);
  assert.equal(loadOf(node, storeOf({})), null);
  assert.equal(loadOf(node, { usage: null }), null);
});

test('each reason has its own words', () => {
  assert.equal(usageProblem({ usage: null }), '');
  assert.equal(usageProblem(storeOf({})), '');
  assert.match(usageProblem(storeOf({}, {}, { code: 'missing', text: '' })), /no Metrics Server/);
  assert.match(usageProblem(storeOf({}, {}, { code: 'forbidden', text: '' })), /may not read/);
  assert.match(usageProblem(storeOf({}, {}, { code: 'unreachable', text: '' })), /could not be read/);
});

test('usage is extra: it changes no status, and another cluster starts without it', (t) => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  t.after(() => mock.timers.reset());
  const store = createStore(), { phase } = store.status, seen = [];
  store.on((changed) => seen.push(...changed));
  store.apply({ kind: 'usage', type: 'SET', object: { pods: {}, nodes: {}, error: { code: 'missing', text: '' } } });
  mock.timers.tick(200);
  assert.deepEqual([seen, store.status.phase], [['usage'], phase]);
  store.clear();
  assert.equal(store.usage, null);
});

test('only a box whose program runs can fill up', () => {
  for (const size of [20, 42]) {
    const fills = Object.keys(STATES).filter((state) => figure(state, size).includes('class="lv"'));
    assert.deepEqual(fills.sort(), ['notready', 'ready', 'warming']);
  }
});

test('the list sorts by memory, and pods without a number are the smallest', () => {
  const pods = ['a', 'b', 'c'].map((name) => makePod('shop', name)), store = storeOf({ 'shop/a': { app: use(1, 9) }, 'shop/b': { app: use(1, 80) } });
  assert.deepEqual(sortObjects(pods, LISTS.pods, { key: 'memory', down: true }, { store }).map((pod) => pod.name), ['b', 'a', 'c']);
});

test('the demo has one box that is almost full, and the gull can tell it', (t) => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  t.after(() => mock.timers.reset());
  const store = createStore(), source = createDemoSource({ random: () => .5 });
  source.subscribe(store.apply);
  mock.timers.tick(200);
  const near = [...store.pods.values()].filter((pod) => isNear(pod, store));
  assert.deepEqual(near.map((pod) => pod.owner), ['cart']);
  const most = fullest(near[0], store);
  assert.match(tellNear('cart', most).text, /238 Mi of 256 Mi \(93 %\)/);
  assert.match(nearMessage(near[0], most), /Container app: 238 Mi/);
  source.close();
});
