import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pretendAnswer, pretendConfigMaps } from '../../web/pretend-objects.js';
import { blocksOf, readProblem } from '../../web/yaml-view.js';

test('a long YAML comes in blocks, and nothing is lost', () => {
  const yaml = Array.from({ length: 450 }, (_, i) => `line ${i}\n`).join(''), { blocks, widest } = blocksOf(yaml);
  assert.deepEqual(blocks.map(({ lines }) => lines), [200, 200, 50]);
  assert.equal(`${blocks.map(({ text }) => text).join('\n')}\n`, yaml);
  assert.equal(widest, 8);
});

test('a very long line is cut on the screen, and this is told', () => {
  const [{ text }] = blocksOf(`a: ${'x'.repeat(5000)}\nb: 1\n`).blocks, [first, second] = text.split('\n');
  assert.ok(first.length < 2100);
  assert.match(first, /3003 more letters/);
  assert.equal(second, 'b: 1');
});

test('each answer has plain words', () => {
  for (const code of ['forbidden', 'outside', 'unauthorized', 'gone', 'badkey', 'unreachable', 'timeout']) assert.doesNotMatch(readProblem({ code, message: 'raw' }, 'this Pod'), /raw|undefined/, code);
  assert.equal(readProblem({ code: 'forbidden' }, 'ConfigMaps'), 'Your user may not read ConfigMaps.');
  assert.match(readProblem({ code: 'rejected', message: 'too big' }, 'this Pod'), /too big/);
});

test('the pretend clusters hide values as the real one does', () => {
  const settings = pretendConfigMaps('2026-01-01T00:00:00Z').find('shop', 'web-settings'), closed = pretendAnswer(settings, false), open = pretendAnswer(settings, true);
  assert.equal(closed.hidden, 3);
  assert.doesNotMatch(closed.yaml, /pretend-password/);
  assert.match(closed.yaml, /PAYMENT_PASSWORD: <hidden>/);
  assert.equal(open.hidden, 0);
  assert.match(open.yaml, /PAYMENT_PASSWORD: pretend-password/);
});
