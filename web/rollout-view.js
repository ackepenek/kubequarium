// The live picture of a rollout, on top of the Summary tab: the new pods, the old pods, and one sentence. The words alone say everything.
import { choose, keyOf } from './boxes.js';
import { figure } from './figure.js';
import { moveFor, play } from './motion.js';
import { isStuck, rolloutOf } from './rollout.js';
import { podState, stateText } from './state.js';
import { draw, el } from './ui.js';

const MOST = 20; // boxes in one group
const SIZE = 32;
const RECENT_MS = 3000; // an open panel draws more often than this. Else it was closed, and nothing moves
const MOST_MOVES = 24;

// The last picture: a box moves only if its pod was different there. { id, at, states: Map(key -> state), drawn: Set of keys }
let last = null;

const pods = (n) => (n === 1 ? '1 pod' : `${n} pods`);

// What happens now, as { text, tone }.
export function rolloutText(workload, { old, wanted, ready }) {
  const { paused, strategy, partition, desired, kind } = workload;
  if (paused) return { text: 'Paused. No more pods are replaced until somebody resumes it.', tone: 'warn' };
  if (isStuck(workload)) return { text: `Kubernetes gave up waiting for the new pods.${old.length ? ' The old ones that are left stay.' : ''}`, tone: 'bad' };
  if (strategy === 'OnDelete') return { text: 'Kubernetes waits for you: a pod changes only when you delete it.', tone: 'calm' };
  if (partition > 0) {
    const kept = pods(Math.min(partition, desired));
    return { text: `${ready >= wanted ? 'This is as far as it goes' : 'New pods take the place of old ones'}. The partition keeps ${kept} on the old version.`, tone: 'calm' };
  }
  if (kind === 'Deployment' && strategy === 'Recreate') return { text: 'All old pods stop first. Then the new ones start.', tone: 'calm' };
  return { text: 'New pods take the place of the old ones.', tone: 'calm' };
}

// "2 getting ready, 1 image missing": what the boxes show and the number does not say.
function others(list, { store, now }) {
  const counts = new Map();
  for (const pod of list) {
    if (podState(pod, now, store) === 'ready') continue;
    const text = stateText(pod, now, store).toLowerCase();
    counts.set(text, (counts.get(text) || 0) + 1);
  }
  return [...counts].map(([text, n]) => `${n} ${text}`).join(', ');
}

function group(name, words, list, env, picture) {
  const { store, now } = env, stateOf = (pod) => podState(pod, now, store), more = others(list, env);
  const chosen = choose(list, stateOf, picture.before, MOST), left = list.length - chosen.length;
  for (const pod of list) picture.states.set(keyOf(pod), stateOf(pod));
  return el('div', { class: 'rollout-group', 'data-key': name },
    el('p', null, el('strong', { class: 'number' }, `${name}: ${words}${more ? ',' : ''}`), more && el('span', { class: 'muted number' }, ` ${more}`)),
    list.length > 0 && el('div', { class: 'rollout-boxes', 'aria-hidden': 'true' }, chosen.map((pod) => {
      const state = stateOf(pod), key = keyOf(pod);
      picture.drawn.add(key);
      return el('span', { class: 'rollout-pod', 'data-key': key, 'data-state': state, title: `${pod.name}: ${stateText(pod, now, store)}` }, draw(figure(state, SIZE)));
    }), left > 0 && el('span', { class: 'rollout-more muted number', 'data-key': 'more' }, `${left} more`)));
}

// The panel puts the elements into the page right after this call, and keeps old ones. So the moves start a moment later, on what is really there.
function moveBoxes(id, moves) {
  if (!moves.length) return;
  queueMicrotask(() => {
    const box = [...document.querySelectorAll('.rollout')].find((node) => node.dataset.of === id);
    if (!box) return;
    const slots = new Map([...box.querySelectorAll('.rollout-pod')].map((slot) => [slot.dataset.key, slot]));
    for (const [key, name] of moves.slice(0, MOST_MOVES)) play(slots.get(key)?.firstElementChild, name);
  });
}

// The section for the panel, or null if nothing runs. env is that of panel-views.js.
export function rolloutBox(workload, env) {
  const rollout = rolloutOf(workload, env.store);
  if (!rollout) {
    if (last?.id === workload.id) last = null;
    return null;
  }
  const { fresh, old, wanted, ready, leaving, sure } = rollout, { text, tone } = rolloutText(workload, rollout);
  const before = last?.id === workload.id && Date.now() - last.at < RECENT_MS ? last : null;
  const picture = { before: before?.drawn || new Set(), drawn: new Set(), states: new Map() };
  const box = el('section', { class: 'panel-section rollout', 'data-key': 'rollout', 'data-of': workload.id },
    el('h3', null, 'Rollout'),
    el('p', { 'data-key': 'text' }, el('span', { class: `tone-${tone}` }, text)),
    sure ? [
      group('New', wanted ? `${ready} of ${wanted} ready` : 'none wanted', fresh, env, picture),
      group('Old', old.length || !leaving.length ? `${old.length || 'none'} left` : 'the last are leaving', [...old, ...leaving], env, picture),
    ] : el('p', { 'data-key': 'numbers' }, el('strong', { class: 'number' }, `${workload.updated} of ${workload.desired} pods are new.`), workload.updated > 0 && ' Kubernetes does not say clearly which ones.'));
  const moves = before && !env.old
    ? [...picture.drawn].map((key) => ({ key, from: before.states.get(key) || null, to: picture.states.get(key) }))
      .filter(({ from, to }) => from !== to).map(({ key, from, to }) => [key, moveFor(from, to)]).filter(([, name]) => name) : [];
  moveBoxes(workload.id, moves);
  last = sure ? { id: workload.id, at: Date.now(), states: picture.states, drawn: picture.drawn } : null; // after a time without boxes they do not all come down
  return box;
}
