import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findConfigMap, fits, listOf, onConfigMaps, readConfigMaps, sizeOf, sizeText } from '../../web/configmaps.js';
import { objectItems } from '../../web/object-menu.js';
import { createStore } from '../../web/store.js';

const item = (ns, name, ...keys) => ({ id: `${ns}/${name}`, ns, name, created: '2026-01-01T00:00:00Z', immutable: false, keys: keys.map((key, i) => ({ name: key, bytes: 1000 * (i + 1) })) });
const fine = (...items) => ({ ok: true, list: { items, more: false } });
// A source whose answers come when the test says so.
function slow() {
  const waiting = [];
  return { waiting, configMaps: ({ ns }) => new Promise((reply) => { waiting.push({ ns, reply }); }) };
}

test('sizes and the filter', () => {
  assert.deepEqual([0, 1023, 1024, 1536, 1048576].map(sizeText), ['0 B', '1023 B', '1 Ki', '1.5 Ki', '1 Mi']);
  const map = item('shop', 'web-settings', 'THEME', 'nginx.conf');
  assert.equal(sizeOf(map), 3000);
  for (const q of ['', 'web', 'WEB shop', 'nginx']) assert.ok(fits(map, { ns: '', q }), q);
  assert.ok(!fits(map, { ns: '', q: 'web bank' }));
  assert.ok(!fits(map, { ns: 'bank', q: '' }));
});

test('a late answer does not replace a newer one', async () => {
  const source = slow(), first = readConfigMaps(source, '', () => 1), second = readConfigMaps(source, '', () => 2);
  source.waiting[1].reply(fine(item('a', 'new')));
  await second;
  source.waiting[0].reply(fine(item('a', 'old')));
  await first;
  assert.deepEqual([[...listOf(source, '').items.keys()], listOf(source, '').at], [['a/new'], 2]);
});

test('an error keeps the last answer, a refused right does not', async () => {
  let answer = fine(item('a', 'x')), told = 0;
  const source = { configMaps: async () => answer }, off = onConfigMaps(source, () => { told++; });
  await readConfigMaps(source, '', () => 5);
  assert.equal(told, 2, 'the start and the end');
  answer = { ok: false, code: 'timeout', message: '' };
  await readConfigMaps(source, '', () => 6);
  assert.deepEqual([listOf(source, '').items.size, listOf(source, '').at, listOf(source, '').error.code], [1, 5, 'timeout']);
  answer = { ok: false, code: 'forbidden', message: '' };
  await readConfigMaps(source, '', () => 7);
  assert.deepEqual([listOf(source, '').items.size, listOf(source, '').at], [0, 0]);
  off();
});

test('one is found in the newest list, and each cluster has its own', async () => {
  let all = fine(item('a', 'x'), item('b', 'y'));
  const source = { configMaps: async () => all };
  await readConfigMaps(source, '', () => 1);
  assert.ok(findConfigMap(source, { ns: 'a', name: 'x' }).object);
  all = fine();
  await readConfigMaps(source, 'a', () => 2);
  assert.equal(findConfigMap(source, { ns: 'a', name: 'x' }).object, null, 'the newer list of its namespace does not have it');
  assert.ok(findConfigMap(source, { ns: 'b', name: 'y' }).object);
  assert.equal(findConfigMap({}, { ns: 'b', name: 'y' }).object, null);
});

test('its menu has the details and the YAML, and no change', async () => {
  const source = { configMaps: async () => fine(item('a', 'x')) }, went = [];
  await readConfigMaps(source, '', () => 1);
  const items = objectItems({ store: createStore(), source: () => source, nav: { key: () => 'k', go: (to) => went.push(to.tab) } }, { kind: 'configmap', ns: 'a', name: 'x' })();
  assert.deepEqual(items.map(({ id }) => id), ['details', 'yaml']);
  items.forEach(({ run }) => run());
  assert.deepEqual(went, ['summary', 'yaml']);
});
