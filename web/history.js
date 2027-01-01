// The History tab of a workload: its words, when it is read, and its list. See docs/design-rollout.md.
// The words for a change are only here. The dialog for a rollback uses them too.
import { icon } from './icons.js';
import { culprit } from './state.js';
import { age, count, draw, el } from './ui.js';

export const HISTORY_KINDS = ['Deployment', 'StatefulSet', 'DaemonSet'];
const SHOWN = 4; // changes of one revision, the rest opens
const RETRY_MS = [1000, 2000, 4000, 8000]; // Kubernetes needs a moment to make a new revision

// ---- words ----

const upper = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const named = (word, without) => (name) => (name ? `${word} ${name}` : without);
const THINGS = {
  image: () => 'Image',
  env: named('Variable', 'Variables'),
  command: () => 'Command',
  args: () => 'Arguments',
  resources: (name) => upper(name || 'CPU and memory'),
  ports: named('Port', 'Ports'),
  probe: (name) => (name ? `${upper(name.replace(/ ?probe$/i, ''))} check` : 'Health check'),
  volume: named('Volume', 'Volumes'),
  label: named('Label', 'Labels'),
  annotation: named('Annotation', 'Annotations'),
  restart: () => 'Time of the last restart',
  container: named('Container', 'Container'),
  other: named('Other setting', 'Another setting'),
};

// One change in words. They fit to what happened and to what would happen.
export function changeText({ what, op, container, name, from, to }) {
  const thing = THINGS[what] ? THINGS[what](what === 'container' ? name || container : name) : THINGS.other(name || what);
  const where = container && what !== 'container' ? ` of ${container}` : '';
  const how = op === 'added' ? `added${to ? `, ${to}` : ''}` : op === 'removed' ? `removed${from ? `, it was ${from}` : ''}`
    : from && to ? `from ${from} to ${to}` : to ? `now ${to}` : from ? `it was ${from}` : 'changed';
  return `${thing}${where}: ${how}`;
}

// How many changes stand in the list. The rest opens, but one more line is not worth a click.
export const shownOf = (length) => (length > SHOWN + 1 ? SHOWN : length);

export function changeList(changes) {
  const list = (some) => el('ul', { class: 'panel-changes' }, some.map((change) => el('li', null, changeText(change))));
  const cut = shownOf(changes.length);
  return [list(changes.slice(0, cut)), cut < changes.length
    && el('details', { class: 'panel-more', 'data-key': 'more' }, el('summary', null, `and ${changes.length - cut} more`), list(changes.slice(cut)))].filter(Boolean);
}

// What stands instead of a list of changes, or ''.
export function noChangesText({ changes }, isLast, more) {
  if (changes.length === 1 && changes[0].what === 'restart') return 'Only a restart. Nothing else changed.';
  if (changes.length) return '';
  if (!isLast) return 'No difference to the one before.';
  return more ? 'The one before it is not in this list.' : 'This is the oldest one.';
}

const PROBLEMS = {
  forbidden: 'You may not read the history in this cluster.',
  unauthorized: 'Your login for this cluster does not work. Log in again in your terminal, then try again.',
  gone: 'It does not exist any more.',
  conflict: 'It changed while the history was read.',
  unreachable: 'The cluster did not answer.',
  timeout: 'The cluster did not answer.',
};
export const problemText = ({ code, message }) => PROBLEMS[code] || `The history could not be read. ${message || code}`;

// Why nobody can go back now, or ''. gone and old are about the data of the page.
export function whyNoWayBack(workload, history, { gone, old }) {
  if (gone) return 'It is gone.';
  if (old) return 'This is old data. Changes are off.';
  if (workload.paused) return `This ${workload.kind.toLowerCase()} is paused. Resume it before you go back.`;
  return history.generation === workload.generation ? '' : 'It changed after this history was read.';
}

// ---- the way back, for the first step of a problem ----

const MAY_BE_THE_VERSION = ['image', 'crash', 'config']; // problems that can come with a new version
const HASH_LABELS = ['pod-template-hash', 'controller-revision-hash'];
export const shortImage = (image) => image.split('/').at(-1).replace(/@sha256:([0-9a-f]{12})[0-9a-f]+$/, '@$1');

function isMadeFrom(pod, { hash }) {
  const label = HASH_LABELS.map((name) => pod.labels[name]).find(Boolean);
  return !label || !hash || label === hash;
}

// What the older one has instead, in words. For an image its name stands on the button.
function differs(state, { revision, undo }) {
  const all = undo.filter((c) => c.what !== 'restart'), some = all.slice(0, 2).map(changeText).join('. ');
  return state === 'image' ? `Revision ${revision} uses another image.` : `What would change: ${some}.${all.length > 2 ? ` And ${all.length - 2} more.` : ''}`;
}

// null: nothing to offer. { why }: it is not possible now. { reading: true }: not known yet. Else { button, differs, action } for the newest older revision
// that can make a difference. historyOf(workload) gives { history, error, loading } of a reader.
export function wayBack(pod, state, workload, historyOf) {
  if (!workload || !MAY_BE_THE_VERSION.includes(state) || !HISTORY_KINDS.includes(workload.kind)) return null;
  if (workload.paused) return { why: whyNoWayBack(workload, null, {}) };
  const { history, error, loading } = historyOf(workload);
  if (error && !loading) return { why: problemText(error) };
  if (loading && history?.generation !== workload.generation) return { reading: true };
  const current = history?.generation === workload.generation && history.revisions.find((r) => r.current);
  if (!current || !isMadeFrom(pod, current)) return null; // a pod of another version: the change is on its way already
  const broken = culprit(pod), image = broken?.image || pod.image;
  const older = history.revisions.find((r) => r.revision < current.revision && (state === 'image' ? !r.images.includes(image) : r.undo.some((c) => c.what !== 'restart')));
  if (!older) return null;
  const { kind, ns, name } = workload, { revision, undo } = older, images = undo.filter((c) => c.what === 'image'), to = (images.find((c) => c.container === broken?.name) || images[0])?.to;
  return {
    button: `Go back to revision ${revision}${to ? ` (${shortImage(to)})` : ''}`, differs: differs(state, older),
    action: { verb: 'rollback', kind, ns, name, revision, uid: history.uid, generation: history.generation, undo },
  };
}

// ---- reading ----

const NOTHING = { history: null, error: null, loading: false };
const isSeen = (w) => w.observedGeneration >= w.generation;

// Reads only while somebody looks: at the start, when the generation changes, when Kubernetes has seen this generation,
// and a few times more if the answer is behind. A late answer for something else is dropped.
export function createReader(changed, later = setTimeout) {
  let target = null; // { source, id, uid }: state belongs to it
  let asked = null; // { generation, seen } of the last request, null while nobody looks
  let workload = null, state = NOTHING, serial = 0, tries = 0, timer = null;

  async function read() {
    clearTimeout(timer);
    const mine = ++serial, { kind, ns, name } = workload;
    asked = { generation: workload.generation, seen: isSeen(workload) };
    state = { ...state, loading: true };
    const answer = await target.source.history({ kind, ns, name });
    if (mine !== serial) return;
    take(answer);
    changed();
  }

  function take({ ok, history, code, message }) {
    if (!ok) {
      const keep = code === 'unreachable' || code === 'timeout';
      state = { history: keep ? state.history : null, error: { code, message }, loading: false };
      return;
    }
    const own = history.uid === target.uid;
    const complete = own && history.generation >= workload.generation && history.revisions.some((r) => r.current);
    const again = !complete && tries < RETRY_MS.length;
    if (again) timer = later(read, RETRY_MS[tries++]);
    if (own) state = { history, error: null, loading: again };
    else state = { history: null, error: again ? null : { code: 'conflict', message: '' }, loading: again };
  }

  function stop() {
    serial++;
    clearTimeout(timer);
    asked = null;
    state = { ...state, loading: false };
  }

  return {
    // Gives { history, error, loading } for this workload. live: it still exists, so it can be read.
    look(source, next, live = true) {
      if (target?.source !== source || target.id !== next.id || target.uid !== next.uid) {
        stop();
        target = { source, id: next.id, uid: next.uid };
        state = NOTHING;
      }
      if (!live) {
        if (asked) stop();
        return state;
      }
      workload = next;
      if (!asked || asked.generation !== next.generation || (!asked.seen && isSeen(next))) {
        tries = 0;
        read();
      }
      return state;
    },
    again() {
      if (state.loading || !asked) return;
      tries = 0;
      read();
      changed();
    },
    stop, // nobody looks any more
  };
}

// ---- the tab ----

const readButton = (text, { readAgain }) => el('button', { class: 'button', type: 'button', 'data-key': 'again', onclick: readAgain }, text);

function revisionRow(item, i, workload, history, why, { now, locked, openAction }) {
  const { uid, generation, revisions, more } = history, { revision } = item, { kind, ns, name } = workload;
  const instead = noChangesText(item, i === revisions.length - 1, more);
  const goBack = () => openAction({ verb: 'rollback', kind, ns, name, revision, uid, generation, undo: item.undo });
  return el('li', { class: 'panel-revision', 'data-key': `${uid} ${item.name}`, 'aria-current': item.current && 'true' },
    el('div', { class: 'panel-line' }, el('h3', null, `Revision ${revision}`), item.current && el('span', { class: 'panel-tag panel-is-now' }, 'Now'),
      item.created && el('span', { class: 'panel-when muted number', title: new Date(item.created).toLocaleString('en-GB') }, `${age(item.created, now)} ago`)),
    item.cause && el('p', { 'data-key': 'cause' }, item.cause),
    item.images.map((image) => el('code', { class: 'panel-image' }, image)),
    el('div', { 'data-key': 'changed' }, el('p', { class: 'muted small' }, 'What changed'), instead ? el('p', null, instead) : changeList(item.changes)),
    // The key has all that the listener uses, because a kept button keeps its listener.
    !item.current && el('button', {
      class: 'button', type: 'button', 'data-key': `back ${uid} ${generation} ${revision}`, disabled: Boolean(why), 'aria-label': `Go back to this: revision ${revision}`,
      'aria-describedby': why && 'panel-no-way-back', title: locked && 'You cannot change things here, but you can see the command', onclick: goBack,
    }, locked && draw(icon('lock')), 'Go back to this'));
}

// env is the one of panel-views.js, with gone, locked and readAgain().
export function historyTab(workload, { history, error, loading }, env) {
  const status = (text) => el('p', { class: 'muted', role: 'status', 'data-key': 'status' }, text), reading = 'Reading the history...';
  const problem = error && el('div', { class: 'panel-note panel-history-note', role: 'alert', 'data-key': 'problem' },
    el('p', null, problemText(error)), error.code !== 'forbidden' && !env.gone && readButton('Try again', env));
  if (!history) return [problem, (loading || !error) && status(env.gone ? 'It is gone, so its history cannot be read.' : reading)];
  const { revisions, more, generation } = history;
  if (!revisions.length) return [problem, status(loading ? reading : 'There is no history yet.'), !loading && !error && !env.gone && readButton('Read again', env)];
  const why = whyNoWayBack(workload, history, env);
  const isBehind = !env.gone && !loading && !error && (generation < workload.generation || !revisions.some((r) => r.current));
  return [
    problem,
    status(loading ? reading : `${count(revisions.length, 'revision')}, the newest first`),
    isBehind && el('div', { class: 'panel-note panel-history-note', 'data-key': 'behind' },
      el('p', null, `Kubernetes has no revision for the newest change yet.${workload.paused ? ' It makes one when somebody resumes it.' : ''}`), readButton('Read again', env)),
    why && el('p', { class: 'panel-note', id: 'panel-no-way-back', 'data-key': 'why' }, why),
    el('ol', { class: 'panel-history', 'data-key': 'history' }, revisions.map((item, i) => revisionRow(item, i, workload, history, why, env))),
    more && el('p', { class: 'muted', 'data-key': 'older' }, `There are older ones too. This list has the newest ${revisions.length}.`),
  ];
}
