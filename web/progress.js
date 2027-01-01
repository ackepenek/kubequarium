// When is an accepted change done? See 7.5 of docs/design.md. No other module may say "Done".
// Right after the answer the browser still holds the old object, and its numbers look finished.

import { APP_NAME } from './name.js';

const DONE_MS = 5000;
const UNCLEAR_MS = 60_000; // long enough to read, also for a change that has no "Done"
const LONG_MS = 5 * 60_000;

const accepted = new Map(); // id of the object -> { action, result, since, end }
const idOf = ({ kind, ns, name }) => (kind === 'Node' ? name : kind === 'Pod' ? `${ns}/${name}` : `${kind}/${ns}/${name}`);

const isFinished = {
  Deployment: (w) => w.updated === w.desired && w.replicas === w.updated && w.available === w.desired,
  StatefulSet: (w) => w.updated >= w.desired - w.partition && w.replicas === w.desired && w.available === w.desired,
  DaemonSet: (w) => w.updated === w.desired && w.available === w.desired,
};

function isScaled(w, replicas) {
  if (w.desired !== replicas) return false;
  // A partition can keep old pods on purpose, so "updated" says nothing here.
  return w.kind === 'StatefulSet' ? w.replicas === replicas && w.available === replicas : isFinished.Deployment(w);
}

// Nothing has to run for this. The workload shows it, or it does not.
function judgePause(paused, { generation }, object) {
  if (!object) return 'unclear';
  if (object.generation < generation) return 'waiting';
  if (object.paused === paused) return 'done';
  return generation === null || object.generation > generation ? 'unclear' : 'waiting';
}

// object is the workload, the node, or the pod of a "delete" or "evict", as the browser knows it now. null: it is gone.
// Returns 'waiting', 'running', 'done', 'stuck', 'unclear' or 'ondelete'.
export function judge(action, result, object) {
  if (action.verb === 'cordon' || action.verb === 'uncordon') return !object ? 'unclear' : object.unschedulable === (action.verb === 'cordon') ? 'done' : 'waiting';
  if (action.verb === 'delete' || action.verb === 'evict') return object && (!action.uid || object.uid === action.uid) ? 'running' : 'done';
  if (action.verb === 'pause' || action.verb === 'resume') return judgePause(action.verb === 'pause', result, object);
  if (!object || result.generation === null || object.generation > result.generation) return 'unclear';
  if (object.generation < result.generation || object.observedGeneration < object.generation) return 'waiting';
  if (object.conditions.some((c) => c.type === 'Progressing' && c.status === 'False')) return 'stuck';
  if (action.verb === 'scale') return isScaled(object, action.replicas) ? 'done' : 'running';
  if (object.strategy === 'OnDelete') return 'ondelete';
  return isFinished[object.kind](object) ? 'done' : 'running';
}

// Remembers an accepted action. action and result are those of source.act().
// With the uid of the object in the action, a new object with the same name is not mixed up with it.
export function track(action, result, now = Date.now()) {
  accepted.set(idOf(action), { action, result, since: now, end: Infinity });
}

// For another cluster or another read namespace: a pod that is not in the list there is not "gone".
export const forget = () => accepted.clear();

function objectOf({ kind, uid, ...rest }, store) {
  const object = ({ Pod: store.pods, Node: store.nodes }[kind] || store.workloads).get(idOf({ kind, ...rest })) || null;
  return object?.uid && uid && object.uid !== uid ? null : object; // a node comes without a uid
}

const isRead = ({ kind }, store) => store.status.kinds[{ Pod: 'pod', Node: 'node' }[kind] || `workload/${kind}`].synced;

// The state of an entry now, or null if there is nothing more to say. "Done" stays "Done".
function look(id, store, now) {
  const entry = accepted.get(id);
  if (!entry) return null;
  const object = objectOf(entry.action, store);
  if (!entry.verdict || entry.end === Infinity) {
    if (!object && !isRead(entry.action, store)) return { entry, object, verdict: 'waiting' };
    if (!object && entry.action.kind !== 'Pod') entry.end = now;
    entry.verdict = judge(entry.action, entry.result, object);
    if (entry.verdict === 'done') entry.end = now + DONE_MS;
    const allNew = entry.verdict === 'ondelete' && object.updated >= object.desired;
    if (entry.verdict === 'unclear' || allNew) entry.end = Math.min(entry.end, now + UNCLEAR_MS);
  }
  if (now >= entry.end) {
    accepted.delete(id);
    return null;
  }
  return { entry, object, verdict: entry.verdict };
}

// To call with every change of the store. So "Done" is seen when it happens, not when somebody opens the panel.
export function follow(store, now = Date.now()) {
  for (const id of [...accepted.keys()]) look(id, store, now);
}

function scaling(w, replicas) {
  return w.replicas > replicas ? `Scaling: ${w.replicas} pods now, ${replicas} wanted` : `Scaling: ${w.ready} of ${replicas} ready`;
}

function replacing(w, what) {
  const wanted = Math.max(0, w.desired - w.partition);
  // Kubernetes does not count new pods that are ready. Old ones may be ready, so this is the number that is sure.
  const ready = Math.max(0, w.available - Math.max(0, w.replicas - w.updated));
  return `${what}: ${Math.min(ready, wanted)} of ${wanted} new pods ready`;
}

// id of a workload or a pod. Returns { text, tone, done } or null if nothing runs.
export function progress(id, store, now = Date.now()) {
  const found = look(id, store, now);
  if (!found) return null;
  const { entry: { action, since }, object, verdict } = found;
  const say = (text, tone, done = false) => ({ text, tone, done });
  if (verdict === 'done') return say('Done', 'fine', true);
  if (verdict === 'unclear') return say(`Accepted. ${APP_NAME} cannot follow this change exactly.`, 'calm');
  if (verdict === 'stuck') return say('Kubernetes gave up waiting. See the pods.', 'bad');
  if (verdict === 'ondelete') return say(`Saved. A pod changes only when you delete it: ${object.updated} of ${object.desired} are new.`, 'calm');
  if (now - since >= LONG_MS) return say('This takes long. See the pods.', 'warn');
  if (verdict === 'waiting') return say('Waiting for Kubernetes', 'wait');
  if (action.verb === 'delete' || action.verb === 'evict') return say(object.phase === 'Terminating' ? 'The pod is leaving' : 'Waiting for Kubernetes', 'wait');
  return say(action.verb === 'scale' ? scaling(object, action.replicas) : replacing(object, action.verb === 'rollback' ? 'Going back' : 'Restarting'), 'wait');
}
