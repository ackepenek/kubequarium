// Everything that moves. Offsets are units of the 48 grid; play() scales them for the small drawing.
import { figure, hangs, PIVOTS } from './figure.js';
import { HUB } from './kind-icons.js';
import { JIB } from './scene-art.js';
import { isProblem } from './state.js';
import { draw } from './ui.js';

const EASE = { out: 'cubic-bezier(.2,.8,.2,1)', in: 'cubic-bezier(.5,0,.9,.4)', move: 'cubic-bezier(.6,0,.3,1)' };
const AT = { ...PIVOTS, hub: HUB, jib: JIB };
const t = (x, y, r = 0, sx = 1, sy = sx) => ({ m: [x, y, r, sx, sy] });
const rest = t(0, 0), smooth = 'ease-in-out';
const swing = { direction: 'alternate', iterations: Infinity, easing: smooth };

// name: [part, pivot, keyframes, options]
export const MOVES = {
  // the state changes
  lower:   ['all', 'base', [{ ...t(0, -40), opacity: 0 }, { ...t(0, -30), opacity: 1, offset: .1 }, { ...rest, offset: .8 }, { ...t(0, 0, 0, 1.06, .92), offset: .9 }, rest], { duration: 900, easing: EASE.move }],
  land:    ['mv', 'base', [t(0, -4), { ...t(0, 0, 0, 1.08, .9), offset: .6 }, rest], { duration: 280, easing: EASE.out }],
  wake:    ['mv', 'base', [t(0, 0, 0, 1.05, .93), { ...t(0, -7, 0, .97, 1.04), offset: .45 }, { ...t(0, 0, 0, 1.04, .95), offset: .8 }, rest], { duration: 480, easing: EASE.out }],
  cheer:   ['mv', 'base', [rest, { ...t(0, 0, 0, 1.06, .9), offset: .2 }, { ...t(0, -9, -6, .97, 1.05), offset: .5 }, { ...t(0, 0, 0, 1.05, .93), offset: .8 }, rest], { duration: 560, easing: EASE.out }],
  topple:  ['mv', 'base', [t(0, 0, 20), { ...t(0, 0, -5), offset: .75 }, rest], { duration: 500, easing: EASE.in }],
  lift:    ['all', 'base', [{ ...rest, opacity: 1 }, { ...t(0, -40), opacity: 0 }], { duration: 600, easing: EASE.in }],
  hoist:   ['all', 'base', [t(0, 0, 0, 1.05, .93), { ...t(0, -5, 0, .98, 1.03), offset: .55 }, rest], { duration: 420, easing: EASE.out }],
  // problems: big and slow, one time
  sway:    ['mv', 'hook', [t(0, 0, -3), t(0, 0, 3)], { duration: 1600, ...swing }],
  hang:    ['mv', 'hook', [rest, { ...t(0, 0, -6), offset: .25 }, { ...t(0, 0, 5), offset: .55 }, { ...t(0, 0, -2), offset: .8 }, rest], { duration: 2200, easing: smooth }],
  wobble:  ['mv', 'base', [rest, t(0, 0, 9), t(0, 0, -6), t(0, 0, 4), rest], { duration: 1100, easing: smooth }],
  retry:   ['mv', 'base', [rest, { ...t(0, -3, 20), offset: .25 }, { ...t(1, 0, 20), offset: .4 }, { ...t(-1, 0, 20), offset: .5 }, { ...t(1, 0, 20), offset: .6 }, { ...t(0, 0, -4), offset: .82 }, rest], { duration: 1200, easing: smooth }],
  swell:   ['mv', 'base', [t(0, 0, 0, .9), { ...t(0, 0, 0, 1.14), offset: .7 }, { ...t(0, 0, 0, .97), offset: .85 }, rest], { duration: 800, easing: EASE.move }],
  seek:    ['mv', 'eyes', [{ opacity: 1 }, { opacity: .35 }, { opacity: 1 }], { duration: 1200, easing: smooth }],
  look:    ['ey', 'eyes', [rest, { ...t(-2.5, 0), offset: .25 }, { ...t(-2.5, 0), offset: .45 }, { ...t(2.5, 0), offset: .65 }, { ...t(2.5, 0), offset: .85 }, rest], { duration: 1400, easing: EASE.move }],
  fade:    ['mv', 'base', [{ opacity: 1 }, { opacity: .5 }, { opacity: 1 }], { duration: 1600, easing: smooth }],
  // healthy life: small and quick
  blink:   ['ey', 'eyes', [rest, { ...t(0, 0, 0, 1, .1), offset: .5 }, rest], { duration: 180 }],
  blink2:  ['ey', 'eyes', [rest, { ...t(0, 0, 0, 1, .1), offset: .2 }, { ...rest, offset: .4 }, { ...rest, offset: .55 }, { ...t(0, 0, 0, 1, .1), offset: .78 }, rest], { duration: 460 }],
  peek:    ['ey', 'eyes', [rest, { ...t(2, 0), offset: .2 }, { ...t(2, 0), offset: .5 }, { ...t(-2, 0), offset: .7 }, { ...t(-2, 0), offset: .85 }, rest], { duration: 1500, easing: EASE.move }],
  hop:     ['mv', 'base', [rest, { ...t(0, 0, 0, 1.04, .94), offset: .2 }, { ...t(0, -4, 0, .98, 1.03), offset: .5 }, { ...t(0, 0, 0, 1.03, .96), offset: .8 }, rest], { duration: 460, easing: EASE.out }],
  nod:     ['mv', 'base', [rest, t(0, 0, 0, 1.02, .95), rest, t(0, 0, 0, 1.02, .95), rest], { duration: 700, easing: smooth }],
  sweat:   ['sw', 'base', [{ ...t(0, -3), opacity: 0 }, { ...rest, opacity: 1, offset: .3 }, { ...t(0, 9), opacity: 0, offset: .85 }, { ...rest, opacity: 0, offset: .86 }, { ...rest, opacity: 1 }], { duration: 1300, easing: EASE.in }],
  // the wheel
  turn:    ['turn', 'hub', [t(0, 0, 0), t(0, 0, 360)], { duration: 4000, iterations: Infinity }],
  settle:  ['turn', 'hub', [t(0, 0, -45), { ...t(0, 0, 6), offset: .7 }, rest], { duration: 600, easing: EASE.out }],
  slip:    ['turn', 'hub', [t(0, 0, -30), { ...t(0, 0, 10), offset: .5 }, { ...t(0, 0, -5), offset: .75 }, rest], { duration: 900, easing: smooth }],
  // the crane
  dangle:  ['load', 'jib', [t(0, 0, -5), t(0, 0, 5)], { duration: 2200, ...swing }],
};

// What a box does while its state does not change: one of the list, by chance.
// A box with a problem shows its problem again.
export const IDLE = {
  ready: ['blink', 'blink2', 'peek', 'hop'], warming: ['blink'], done: ['blink', 'nod'],
  notready: ['wobble'], crash: ['retry'], oom: ['swell'], image: ['seek'], config: ['look'], failed: ['topple'], unknown: ['fade'], noroom: ['hang'],
  near: ['sweat'], // not a state: a box that is ready, but close to its memory limit
};
// What a box does when it gets into a state.
const ARRIVE = {
  ready: 'wake', done: 'nod', leaving: 'hoist', notready: 'wobble', crash: 'retry', oom: 'swell',
  image: 'seek', config: 'look', failed: 'topple', unknown: 'fade', noroom: 'hang',
};
export const LOOP = { starting: 'sway' }; // it waits for something, and you see that
// What a box does under the pointer.
export const GREET = { ...ARRIVE, ready: 'hop', leaving: null };

const system = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
const listeners = new Set();
let on = true, less = Boolean(system?.matches); // kept: if somebody reads system.matches just before the change event, Chrome may not send it

// 'system': the user asked the system for less motion. That wins over the switch.
export const motionState = () => (less ? 'system' : on ? 'on' : 'off');

function changed() {
  const state = motionState();
  document.documentElement.dataset.motion = state === 'on' && !document.hidden ? 'on' : 'off'; // for story.css
  if (state !== 'on' || document.hidden) document.getAnimations().forEach((animation) => animation.cancel());
  listeners.forEach((fn) => fn(state));
}
system?.addEventListener('change', () => { less = system.matches; changed(); });
globalThis.document?.addEventListener('visibilitychange', changed);

export function setMotion(value) {
  on = value;
  try { localStorage.setItem('motion', on ? 'on' : 'off'); } catch { /* no storage: the choice lasts for this page */ }
  changed();
}

// Loops do not start again by themselves when motion comes back: listen here. It also tells when the tab is seen again.
export function onMotion(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const canMove = () => motionState() === 'on' && !document.hidden;

// svg is a drawing of figure() or wheel(). Returns the animation, or null.
export function play(svg, name, options) {
  if (!svg || !canMove()) return null;
  const [part, at, frames, base] = MOVES[name], small = svg.classList.contains('mini'), scale = small ? 20 / 48 : 1;
  const node = svg.querySelector(`.${part}`) || (part === 'ey' && svg.querySelector('.si')); // a small box without eyes moves its sign
  if (!node) return null;
  const [x, y] = AT[at][small ? 1 : 0];
  node.style.transformOrigin = `${x}px ${y}px`;
  const keyframes = frames.map(({ m, ...other }) => (m
    ? { ...other, transform: `translate(${m[0] * scale}px,${m[1] * scale}px) rotate(${m[2]}deg) scale(${m[3]},${m[4]})` }
    : other));
  return node.animate(keyframes, { ...base, ...options });
}

// The move of section 6.2. null as a state means: the pod is not there.
export function moveFor(oldState, newState) {
  if (!newState) return 'lift';
  if (!oldState) return 'lower';
  if (newState === 'warming') return hangs(oldState) ? 'land' : 'nod';
  return ARRIVE[newState] || null; // a starting box only begins to swing
}

const FADE_MS = 150;
const fade = (element, from, to) => (element && canMove() ? element.animate([{ opacity: from }, { opacity: to }], FADE_MS) : null);
// Something new comes in softly.
export const appear = (element) => fade(element, 0, 1);
const stopAll = (element) => element.getAnimations({ subtree: true }).forEach((animation) => animation.cancel());

// Puts the drawing of the next state into the slot at once and plays its move. Returns the animation, or null.
// how: 'move', 'fade' for a short fade, or 'still'. The size is needed only for an empty slot.
export function transition(slot, oldState, newState, { how = 'move', size } = {}) {
  stopAll(slot);
  if (newState && (newState !== oldState || !slot.firstElementChild)) {
    slot.replaceChildren(draw(figure(newState, size ?? Number(slot.firstElementChild.getAttribute('width')))));
  }
  if (how === 'still') return null;
  const svg = slot.firstElementChild, name = moveFor(oldState, newState);
  if (how === 'move' && name) return play(svg, name);
  return newState ? fade(svg, .3, 1) : fade(svg, 1, 0);
}

// Changes a drawing that is not a pod, like the hull of a ship.
export function swap(element, drawing) {
  element.replaceChildren(drawing);
  fade(drawing, .3, 1);
}

// Runs change(). Elements that got another place because of it glide there.
export function glide(elements, change) {
  if (!canMove()) return change();
  const before = elements.map((element) => [element, element.offsetLeft, element.offsetTop]);
  change();
  const moved = before.map(([element, x, y]) => [element, x - element.offsetLeft, y - element.offsetTop]).filter(([, x, y]) => x || y);
  if (moved.length > MOST_CHANGES) return;
  for (const [element, x, y] of moved) {
    element.animate([{ transform: `translate(${x}px,${y}px)` }, { transform: 'none' }], { duration: 200, easing: EASE.out });
  }
}

// The slow swing of the load on a crane, only while the first data is read.
export const dangle = (crane) => play(crane, 'dangle');

// One timer for all resting boxes. boxes() returns [{ svg, state }], only those on the screen.
// Each tick one box moves, so the picture is alive and never wild.
export function createDirector(boxes, { tick = 900 } = {}) {
  function step() {
    if (!canMove()) return;
    const free = boxes().filter((box) => IDLE[box.state]);
    if (!free.length) return;
    const { svg, state } = free[Math.floor(Math.random() * free.length)], names = IDLE[state];
    play(svg, names[Math.floor(Math.random() * names.length)]);
  }
  const timer = setInterval(step, tick);
  return { stop: () => clearInterval(timer) };
}

const MOST_CHANGES = 24, MOST_LOOPS = 24;
const CROWD = 12; // more new or deleted pods in one card only fade
const CHEER_AFTER = 500; // the last box has to wake up first

function onScreen(element) {
  const { top, bottom } = element.getBoundingClientRect();
  return bottom > 0 && top < innerHeight;
}

// All moves of one view. A box is { slot, state, size, still }, its drawing is the first child of the slot.
// The stage adds: visible, move (a change that runs now) and loop.
export function createStage() {
  const boxes = new Map(); // slot -> box
  let running = true, planned = false;

  const rests = (box) => running && box.visible && !box.still && !box.move;
  const observer = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      const box = boxes.get(target);
      if (box) box.visible = isIntersecting;
    }
    plan();
  });
  const director = createDirector(() => [...boxes.values()].filter(rests).map(({ slot, state, near }) => ({ svg: slot.firstElementChild, state: near && state === 'ready' ? 'near' : state })));

  function plan() {
    if (planned) return;
    planned = true;
    queueMicrotask(() => { planned = false; loop(); });
  }

  // Boxes that start swing on their hook.
  function loop() {
    const hanging = [...boxes.values()].filter((box) => LOOP[box.state] && rests(box));
    const chosen = new Set(hanging.slice(0, MOST_LOOPS));
    for (const box of boxes.values()) {
      if (!chosen.has(box)) stopLoop(box);
      else if (!box.loop) {
        const { duration } = MOVES[LOOP[box.state]][3];
        box.loop = play(box.slot.firstElementChild, LOOP[box.state], { delay: -duration * (box.arrived ? .5 : Math.random() * 2) }); // .5: from the middle, where the last move ended
      }
    }
  }
  function stopLoop(box) {
    box.loop?.cancel();
    box.loop = null;
  }

  function hold(box, move, done) {
    const end = () => {
      if (box.move === move) box.move = null;
      box.arrived = true;
      done?.();
      plan();
    };
    box.move = move;
    if (move) move.finished.then(end, end); else end();
  }

  // changes: [{ box, from, to, group, quiet, done }] of one update. The slot gets its new drawing at once, done() comes after the move.
  function change(changes) {
    const crowd = new Map();
    for (const { from, to, group } of changes) if (!from || !to) crowd.set(group, (crowd.get(group) || 0) + 1);
    const urgent = ({ to }) => Number(Boolean(to) && isProblem(to));
    const seen = new Map(changes.map((c) => [c, running && !c.quiet && !c.box.still && onScreen(c.box.slot)])); // before the drawing: it would cost a layout each time
    let free = MOST_CHANGES - [...boxes.values()].filter((box) => box.move).length;
    for (const c of [...changes].sort((a, b) => urgent(b) - urgent(a))) {
      const { box, from, to, group, done } = c, crowded = (!from || !to) && crowd.get(group) > CROWD;
      const how = !seen.get(c) ? 'still' : crowded || free <= 0 ? 'fade' : 'move';
      if (how === 'move') free--;
      stopLoop(box);
      hold(box, transition(box.slot, from, to, { how, size: box.size }), done);
    }
    plan();
  }

  // A wave of jumps along the shelf.
  function cheer(list) {
    list.filter((box) => running && onScreen(box.slot)).slice(0, MOST_CHANGES)
      .forEach((box, i) => hold(box, play(box.slot.firstElementChild, 'cheer', { delay: CHEER_AFTER + i * 70 })));
  }

  function refresh() {
    for (const box of boxes.values()) stopLoop(box);
    plan();
  }
  const off = onMotion(refresh);

  return {
    change, cheer,
    add(box) { boxes.set(box.slot, box); observer.observe(box.slot); },
    remove(box) { boxes.delete(box.slot); observer.unobserve(box.slot); stopLoop(box); },
    // A box under the pointer moves at once.
    greet(box) { if (GREET[box.state] && rests(box)) play(box.slot.firstElementChild, GREET[box.state]); },
    // Old data stands still.
    run(value) {
      if (running === value) return;
      running = value;
      if (!running) for (const { slot } of boxes.values()) stopAll(slot);
      refresh();
    },
    destroy() {
      off();
      director.stop();
      observer.disconnect();
      for (const box of boxes.values()) stopLoop(box);
    },
  };
}
