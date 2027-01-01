import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDemoSource } from '../../web/demo-source.js';
import { makeIngress, makePod, makeService, makeWorkload } from '../../web/fixtures.js';
import { tellBreak } from '../../web/guide.js';
import { drawnWays, ingressNote, titleOf } from '../../web/map.js';
import { createStore } from '../../web/store.js';
import { breaksToTell, hasTls, ingressesOf, isBroken, isIngressBroken, linksOf, partsOf, waysOf, wayText } from '../../web/ways.js';

const NOW = Date.parse('2026-01-02T12:00:00Z'), ALL = { ns: '', q: '', filter: '', sel: null };
const ERROR = (code) => ({ code, text: code });

// synced: the kinds that were read. Pods get the label app=NAME.
function filled({ pods = [], services = [], ingresses = [], workloads = [], synced = ['pod', 'service', 'ingress'] }) {
  const store = createStore();
  for (const [kind, list] of Object.entries({ pod: pods, service: services, ingress: ingresses, workload: workloads })) for (const object of list) store.apply({ kind, type: 'SET', object });
  for (const kind of synced) store.apply({ kind, type: 'SYNCED' });
  return store;
}
const pod = (name, changes) => makePod('shop', `${name}-1`, { labels: { app: name }, ...changes });
const ways = (store, route) => waysOf(store, { ...ALL, ...route }, NOW).flatMap((model) => model.ways);
const breaks = (store) => ways(store).flatMap((way) => way.breaks.map(({ code, text }) => `${code}: ${text}`));

test('a good way has no break, and its text promises nothing', () => {
  const store = filled({ pods: [pod('web')], services: [makeService('shop', 'web')], ingresses: [makeIngress('shop', 'web', [['shop.example', '/', 'web']])] });
  const [way] = ways(store);
  assert.deepEqual([way.breaks, way.stops[0].state, way.links[0].state], [[], 'fine', 'fine']);
  assert.equal(wayText(way), 'web: 1 of 1 ready. No break found.');
});

test('each break has its words', () => {
  const web = makeService('shop', 'web'), to = (service, port) => [makeIngress('shop', 'way', [['a.example', '/', service, port]])];
  assert.deepEqual(breaks(filled({ ingresses: to('gone') })), ['noservice: Service gone does not exist']);
  assert.deepEqual(breaks(filled({ pods: [pod('web')], services: [web], ingresses: to('web', '8080') })), ['noport: Service web has no port 8080']);
  assert.deepEqual(breaks(filled({ services: [web], ingresses: to('web') })), ['nopods: No pod matches the selector of web']);
  assert.deepEqual(breaks(filled({ pods: [pod('web', { ready: false })], services: [web], ingresses: to('web') })), ['notready: No pod of web is ready']);
  assert.deepEqual(breaks(filled({ services: [web] })), ['nopods: No pod matches the selector of web'], 'also without an ingress');
});

test('a port is a number or a name', () => {
  const store = filled({ pods: [pod('web')], services: [makeService('shop', 'web')] });
  const state = (port) => linksOf(makeIngress('shop', 'way', [['', '/', 'web', port]]), store)[0].code;
  assert.deepEqual(['80', 'http', '', '81', 'https'].map(state), ['', '', '', 'noport', 'noport']);
});

test('the first break of a path counts', () => {
  const store = filled({ services: [makeService('shop', 'web')], ingresses: [makeIngress('shop', 'way', [['', '/', 'web', '8080']])] });
  const [way] = ways(store);
  assert.equal(way.links[0].code, 'noport');
  assert.equal(way.stops[0].code, 'nopods', 'the service has its own break');
  assert.equal(isIngressBroken(store.ingresses.get('shop/way'), store), true);
});

test('calm: not read, not visible, scaled to 0, and pods that may be not ready', () => {
  const web = makeService('shop', 'web'), way = makeIngress('shop', 'way', [['', '/', 'web'], ['', '/x', 'gone']]);
  const states = (store) => ways(store).flatMap(({ links, stops }) => [...links.map(({ state }) => state), ...stops.map(({ state }) => state)]);
  assert.deepEqual(breaks(filled({ ingresses: [way], synced: ['ingress'] })), [], 'nothing is missing before the services are read');
  assert.deepEqual(states(filled({ services: [web], synced: ['service', 'ingress'] })), ['unknown']);
  const refused = filled({ services: [web], ingresses: [way] });
  for (const kind of ['pod', 'service']) refused.apply({ kind, type: 'ERROR', object: ERROR('forbidden') });
  assert.deepEqual(breaks(refused), []);

  assert.deepEqual(states(filled({ services: [makeService('shop', 'a', { selector: {} }), makeService('shop', 'b', { type: 'ExternalName' })] })), ['hidden', 'hidden']);
  const resource = makeIngress('shop', 'files', []);
  resource.rules = [{ host: '', path: '', pathType: '', service: '', port: '', resource: true, fallback: true }];
  assert.deepEqual(states(filled({ ingresses: [resource] })), ['hidden', 'hidden']);

  const asleep = filled({ services: [web], workloads: [makeWorkload('Deployment', 'shop', 'web', { desired: 0 })] });
  assert.deepEqual([breaks(asleep), ways(asleep)[0].stops[0].text, isBroken(web, asleep)], [[], 'web has 0 pods because web is scaled to 0', false]);
  assert.deepEqual(breaks(filled({ pods: [pod('web', { ready: false })], services: [{ ...web, notReadyToo: true }] })), []);
});

test('finished and leaving pods do not count', () => {
  const store = filled({ pods: [pod('web', { phase: 'Terminating' }), makePod('shop', 'web-2', { labels: { app: 'web' }, phase: 'Succeeded', ready: false })], services: [makeService('shop', 'web')] });
  assert.deepEqual(breaks(store), ['nopods: No pod matches the selector of web']);
});

test('old data after a lost connection keeps its breaks', () => {
  const store = filled({ services: [makeService('shop', 'web')] });
  store.apply({ kind: 'link', type: 'DOWN' });
  store.apply({ kind: 'link', type: 'UP' });
  assert.equal(breaks(store).length, 1);
});

test('what hangs together is one way, and an ingress stays in its namespace', () => {
  const services = ['a', 'b', 'c'].map((name) => makeService('shop', name)), pods = ['a', 'b', 'c'].map((name) => pod(name));
  const store = filled({ pods, services: [...services, makeService('bank', 'a')], ingresses: [makeIngress('shop', 'one', [['', '/a', 'a'], ['', '/b', 'b']]), makeIngress('shop', 'two', [['', '/', 'b']])] });
  const [bank, shop] = waysOf(store, ALL, NOW);
  assert.deepEqual([bank.ns, bank.all[0].ingresses.length, bank.broken], ['bank', 0, 1]);
  assert.deepEqual(shop.all.map((way) => [way.id, way.ingresses.map(({ name }) => name), way.stops.map(({ name }) => name).sort()]), [['ingress/shop/one', ['one', 'two'], ['a', 'b']], ['service/shop/c', [], ['c']]]);
  assert.deepEqual(ingressesOf(services[1], store).map(({ name }) => name), ['one', 'two']);
});

test('broken ways come first, then those with an ingress, then the names', () => {
  const store = filled({ pods: ['a', 'b', 'z'].map((name) => pod(name)), services: ['a', 'b', 'z', 'x'].map((name) => makeService('shop', name)), ingresses: [makeIngress('shop', 'z', [['', '/', 'z']])] });
  assert.deepEqual(ways(store).map(({ name }) => name), ['x', 'z', 'a', 'b']);
});

test('a search finds a way by each of its parts, and changes no count', () => {
  const store = filled({ pods: [pod('web')], services: [makeService('shop', 'web'), makeService('shop', 'gone')], ingresses: [makeIngress('shop', 'door', [['shop.example', '/', 'web']])] });
  for (const q of ['door', 'shop.example', 'web', 'web-1']) assert.deepEqual(ways(store, { q }).map(({ name }) => name), ['door'], q);
  const [model] = waysOf(store, { ...ALL, q: 'door' }, NOW);
  assert.deepEqual([model.all.length, model.broken], [2, 1]);
});

test('the parts of a way that belong to one object', () => {
  const store = filled({ pods: ['a', 'b'].map((name) => pod(name)), services: ['a', 'b'].map((name) => makeService('shop', name)), ingresses: [makeIngress('shop', 'one', [['', '/a', 'a'], ['', '/b', 'b']])] });
  const [way] = ways(store), parts = (kind, name) => { const found = partsOf(way, { kind, ns: 'shop', name }); return found && [...found].sort(); };
  assert.deepEqual(parts('service', 'a'), ['ingress shop/one', 'link shop/one 0', 'stop shop/a']);
  assert.deepEqual(parts('pod', 'b-1'), ['ingress shop/one', 'link shop/one 1', 'stop shop/b']);
  assert.equal(parts('ingress', 'one').length, 5);
  assert.deepEqual([parts('service', 'x'), parts('node', 'a')], [null, null]);
});

test('TLS counts for its hosts, also with a star', () => {
  assert.deepEqual([[['a.example'], 'a.example'], [['*.example'], 'a.example'], [['*.example'], 'a.b.example'], [[], 'x'], [['b.example'], 'a.example']].map(([hosts, host]) => hasTls({ tls: [{ hosts }] }, host)), [true, true, false, true, false]);
});

test('the title, and which ways are drawn', () => {
  const model = (ns, broken, all) => ({ ns, broken, all: Array(all).fill({}) });
  assert.equal(titleOf([model('shop', 2, 5)], { ns: 'shop' }), '2 broken ways in shop');
  assert.equal(titleOf([model('shop', 1, 5), model('bank', 0, 2)], { ns: '' }), '1 broken way in shop');
  assert.equal(titleOf([model('shop', 1, 5), model('bank', 1, 2)], { ns: '' }), '2 broken ways in 2 namespaces');
  assert.equal(titleOf([model('shop', 0, 5)], { ns: 'shop' }), 'No broken way in shop');
  assert.equal(titleOf([model('shop', 0, 5)], { ns: 'shop', canSee: false }), 'The ways in shop, as far as they can be read');
  assert.equal(titleOf([], { ns: 'shop' }), 'No services in shop');

  const names = Array.from({ length: 12 }, (_, i) => `s${i}`), store = filled({ pods: names.slice(1).map((name) => pod(name)), services: names.map((name) => makeService('shop', name)) });
  const [one] = waysOf(store, { ...ALL, ns: 'shop' }, NOW), drawn = (route, isOpen) => { const { ways: list, more } = drawnWays(one, { ...ALL, ...route }, isOpen); return [list.map(({ name }) => name).join(' '), more]; };
  assert.deepEqual(drawn({ ns: 'shop' }), ['s0 s1 s2 s3 s4 s5', 6]);
  assert.deepEqual(drawn({ ns: 'shop', sel: { kind: 'service', ns: 'shop', name: 's11' } }), ['s0 s1 s2 s3 s4 s5 s11', 6]);
  assert.deepEqual(drawn({}), ['s0', 0], 'with all namespaces only the broken ones');
  assert.deepEqual(drawn({ sel: { kind: 'pod', ns: 'shop', name: 's3-1' } }), ['s0 s3', 0], 'and the chosen one');
});

test('a refused ingress list has a reason, and an empty one has none', () => {
  const store = filled({});
  assert.equal(ingressNote(store), '');
  store.apply({ kind: 'ingress', type: 'ERROR', object: ERROR('forbidden') });
  assert.match(ingressNote(store), /^You may not read Ingresses here/);
});

test('the demo has good ways, each break once, and "Fix everything" ties all ropes', () => {
  const timers = [], run = () => timers.splice(0).filter(({ ms }) => ms <= 1000).forEach(({ fn }) => fn()), store = createStore();
  const demo = createDemoSource({ later: (fn, ms) => timers.push({ fn, ms }), now: () => NOW });
  demo.subscribe(store.apply);
  run();
  const codes = () => ways(store).flatMap((way) => way.breaks.map(({ code }) => code)).sort();
  assert.deepEqual(codes(), ['nopods', 'noport', 'noservice', 'notready']);
  demo.tools.find(({ label }) => label === 'Cut a rope').run();
  assert.equal(codes().length, 5);
  demo.tools.find(({ label }) => label === 'Fix everything').run();
  assert.deepEqual(codes(), ['notready'], 'the pods of mailer need a moment');
  demo.close();
  store.clear();
});

test('the gull tells a break only if the pods do not tell it already', () => {
  const store = filled({
    pods: [pod('web'), pod('sick', { ready: false })],
    services: ['web', 'sick', 'empty', 'late', 'free'].map((name) => makeService('shop', name)),
    ingresses: [makeIngress('shop', 'site', [['', '/', 'web'], ['', '/old', 'gone'], ['', '/sick', 'sick']])],
    workloads: [makeWorkload('Deployment', 'shop', 'late', { desired: 1 })],
  });
  const told = (ns = '') => breaksToTell(store, ns, NOW).map(({ code, sel }) => `${code} ${sel.kind} ${sel.name}`).sort();
  assert.deepEqual(told(), ['nopods service empty', 'nopods service free', 'noservice ingress site'], 'not the sick pod, and not the workload that still makes its pods');
  assert.deepEqual(told('bank'), []);
  assert.deepEqual(breaksToTell(store, 'shop', NOW).map((one) => tellBreak(one).title).sort(), ['A way from site leads nowhere', 'Nobody works behind empty', 'Nobody works behind free']);
  assert.deepEqual(breaksToTell(filled({ services: [makeService('shop', 'web')], synced: ['service', 'ingress'] }), '', NOW), [], 'nothing is said about pods that were not read');
});
