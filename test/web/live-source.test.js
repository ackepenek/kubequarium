import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLiveSource } from '../../web/live-source.js';
import { createStore } from '../../web/store.js';

const ACTION = { verb: 'restart', kind: 'Deployment', ns: 'shop', name: 'web' };
const answer = (status, body) => ({ ok: status < 300, status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });

function live({ options, fetch } = {}) {
  const streams = [], timers = [], calls = [];
  const source = createLiveSource('my cluster', {
    open: (url) => { const s = { url, close() { s.closed = true; } }; streams.push(s); return s; },
    later: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    fetch: (url, request) => { calls.push({ url, ...request }); return fetch(request); },
    ...options,
  });
  const run = (ms) => timers.filter((t) => t.ms === ms).forEach((t) => { t.ms = null; t.fn(); });
  const say = (stream, message) => stream.onmessage({ data: JSON.stringify(message) });
  return { source, streams, calls, run, say };
}

test('one stream for the chosen cluster and namespace, and nothing before subscribe', () => {
  const { source, streams } = live({ options: { ns: 'shop' } });
  assert.equal(streams.length, 0);
  source.subscribe(() => assert.fail('too early'));
  assert.deepEqual(streams.map((s) => s.url), ['/api/watch?context=my+cluster&ns=shop']);
});

test('writable comes from the info of this cluster', () => {
  const info = { contexts: [{ name: 'my cluster', writable: true }, { name: 'b', writable: false }] };
  assert.equal(live({ options: { info } }).source.writable, true);
  assert.equal(createLiveSource('b', { info }).writable, false);
  assert.equal(createLiveSource('c', {}).writable, false);
});

test('messages are passed on, and a lost connection is tried again every 3 s', () => {
  const { source, streams, run, say } = live(), sent = [];
  source.subscribe((m) => sent.push(m));
  streams[0].onopen();
  say(streams[0], { kind: 'pod', type: 'SYNCED' });
  streams[0].onerror();
  assert.equal(streams[0].closed, true);
  run(3000);
  streams[1].onerror();
  run(3000);
  streams[2].onopen();
  assert.deepEqual(sent.map((m) => m.type), ['UP', 'SYNCED', 'DOWN', 'DOWN', 'UP']);
});

test('a program that does not answer in 8 s is an error, and the stream may still come', () => {
  const { source, streams, run } = live(), store = createStore();
  source.subscribe(store.apply);
  run(8000);
  assert.equal(store.status.phase, 'noanswer');
  assert.match(store.status.kinds.pod.error.text, /Too many .* tabs are open/);
  streams[0].onopen();
  assert.equal(store.status.phase, 'loading');
  store.clear();
});

test('after close() a source is silent, also with late messages', () => {
  const { source, streams, run, say } = live(), sent = [];
  source.subscribe((m) => sent.push(m));
  source.logs({ ns: 'shop', pod: 'a', container: '*' }, (m) => sent.push(m));
  source.close();
  assert.ok(streams.every((s) => s.closed));
  for (const s of streams) { s.onopen(); say(s, { kind: 'pod', type: 'SET', object: { id: 'old' } }); s.onerror(); }
  run(3000); run(8000);
  assert.deepEqual(sent, []);
  assert.equal(streams.length, 2);
});

test('logs connect again and say so, the last run is read one time', () => {
  const { source, streams, run, say } = live(), lines = [];
  source.logs({ ns: 'shop', pod: 'a', container: 'app' }, (m) => lines.push(m));
  streams[0].onopen(); say(streams[0], { container: 'app', line: 'x' }); streams[0].onerror(); run(3000); streams[1].onopen();
  assert.deepEqual(lines, [{ reset: true }, { container: 'app', line: 'x' }, { container: '', code: 'lost' }, { reset: true }]);
  const stop = source.logs({ ns: 'shop', pod: 'a', container: 'app', previous: true }, () => {});
  assert.equal(streams[2].url, '/api/log?context=my+cluster&ns=shop&pod=a&container=app&previous=1');
  streams[2].onopen(); streams[2].onerror(); run(3000);
  assert.equal(streams.length, 3);
  stop();
});

test('a change is sent one time, with the key of this moment', async () => {
  let key = 'old';
  const { source, calls } = live({ options: { key: () => key }, fetch: async () => answer(200, { ok: true, generation: 4 }) });
  key = 'new';
  assert.deepEqual(await source.act(ACTION), { ok: true, generation: 4 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/api/action?context=my+cluster');
  assert.equal(calls[0].method, 'POST');
  assert.deepEqual(calls[0].headers, { 'Content-Type': 'application/json', 'X-Kubequarium-Key': 'new' });
  assert.deepEqual(JSON.parse(calls[0].body), ACTION);
});

test('answers that say no, and answers that nobody understands', async () => {
  const ask = (fetch) => live({ fetch }).source.act(ACTION);
  assert.deepEqual(await ask(async () => answer(200, { ok: true, generation: null })), { ok: true, generation: null });
  assert.deepEqual(await ask(async () => answer(409, { code: 'conflict', message: 'm' })), { ok: false, code: 'conflict', message: 'm' });
  assert.deepEqual(await ask(async () => answer(403, 'only for this computer\n')), { ok: false, code: 'invalid', message: 'only for this computer' });
  // Here the change can have happened.
  for (const lost of [async () => answer(200, 'half a'), async () => answer(500, ''), async () => { throw new TypeError('Failed to fetch'); }]) {
    assert.equal((await ask(lost)).code, 'timeout');
  }
});

test('no answer in 15 s is "timeout", without a second try', async () => {
  const { source, calls, run } = live({ fetch: () => new Promise(() => {}) });
  const asked = source.act(ACTION);
  run(15_000);
  assert.equal((await asked).code, 'timeout');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].signal.aborted, true);
});

test('close() does not stop a change that is on its way', async () => {
  let reply;
  const { source, calls } = live({ fetch: () => new Promise((resolve) => { reply = resolve; }) });
  const asked = source.act(ACTION);
  source.close();
  assert.equal(calls[0].signal.aborted, false);
  reply(answer(200, { ok: true, generation: 2 }));
  assert.deepEqual(await asked, { ok: true, generation: 2 });
});

const HISTORY = { uid: 'u', generation: 4, more: false, revisions: [] }, DB = { kind: 'StatefulSet', ns: 'shop', name: 'db' };

test('the history is read with one GET', async () => {
  const { source, calls } = live({ fetch: async () => answer(200, HISTORY) });
  assert.deepEqual(await source.history(DB), { ok: true, history: HISTORY });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/api/history?context=my+cluster&kind=StatefulSet&ns=shop&name=db');
  assert.equal(calls[0].method, undefined);
});

test('the history never throws, and does not wait for ever', async () => {
  const ask = (fetch) => live({ fetch }).source.history(DB);
  assert.deepEqual(await ask(async () => answer(403, { code: 'forbidden', message: 'm' })), { ok: false, code: 'forbidden', message: 'm' });
  for (const lost of [async () => answer(200, 'half a'), async () => answer(200, { ok: true }), async () => { throw new TypeError('Failed to fetch'); }]) assert.equal((await ask(lost)).code, 'timeout');
  const { source, calls, run } = live({ fetch: () => new Promise(() => {}) }), asked = source.history(DB);
  run(15_000);
  assert.deepEqual(await asked, { ok: false, code: 'timeout', message: '' });
  assert.equal(calls[0].signal.aborted, true);
});

test('the values are asked with the key, and only when somebody wants them', async () => {
  const { source, calls } = live({ fetch: async () => answer(200, { yaml: 'a: 1\n', hidden: 0, resourceVersion: '1' }) }), CONFIG = { kind: 'ConfigMap', ns: 'shop', name: 'web' };
  assert.equal((await source.object(CONFIG)).object.yaml, 'a: 1\n');
  assert.equal(calls[0].url, '/api/object?context=my+cluster&kind=ConfigMap&ns=shop&name=web');
  assert.equal(calls[0].headers?.['X-Kubequarium-Key'], undefined);
  await source.object(CONFIG, true);
  assert.match(calls[1].url, /&values=1$/);
  assert.ok('X-Kubequarium-Key' in calls[1].headers);
  await source.object({ kind: 'Node', ns: '', name: 'n' });
  assert.equal(calls[2].url, '/api/object?context=my+cluster&kind=Node&name=n');
});

test('the ConfigMaps are read with one GET, and a refusal is an answer', async () => {
  const list = { items: [], more: true }, { source, calls } = live({ fetch: async () => answer(200, list) });
  assert.deepEqual(await source.configMaps({ ns: '' }), { ok: true, list });
  await source.configMaps({ ns: 'shop' });
  assert.deepEqual(calls.map(({ url }) => url), ['/api/configmaps?context=my+cluster', '/api/configmaps?context=my+cluster&ns=shop']);
  assert.deepEqual(await live({ fetch: async () => answer(403, { code: 'forbidden', message: 'm' }) }).source.configMaps({}), { ok: false, code: 'forbidden', message: 'm' });
});
