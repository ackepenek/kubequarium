import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { scene } from '../../web/story-art.js';
import { STEPS } from '../../web/story.js';

const css = readFileSync('web/story.css', 'utf8');

test('each trouble has its own drawing and three short steps', () => {
  const calm = scene('ready');
  for (const [name, steps] of Object.entries(STEPS)) {
    assert.notEqual(scene(name), calm, name);
    assert.doesNotMatch(scene(name), /undefined|NaN/, name);
    assert.equal(steps.length, 3, name);
    for (const step of steps) assert.ok(step.length <= 34, `${step}: too long to read while it plays`);
  }
});

test('everything in a drawing has a look or a move', () => {
  for (const name of [...Object.keys(STEPS), 'ready', 'wait']) {
    for (const [, one] of scene(name).matchAll(/class="(st-[a-z0-9]+)/g)) assert.match(css, new RegExp(`\\.${one}\\b`), `${name}: ${one}`);
  }
});

test('a move that is named exists, so nothing stands still by mistake', () => {
  for (const [, one] of css.matchAll(/animation-name: (st-[a-z0-9]+)/g)) assert.ok(css.includes(`@keyframes ${one} `), one);
});
