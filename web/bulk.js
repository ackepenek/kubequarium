// Many objects at once: the selection of a list with its bar, and the one dialog that sends the changes one after the other.
// lists.js starts it. The rules of the single dialog (action-dialog.js) are the rules here: locks, reasons, uid, tick, old data.
import { writeLock } from './action-dialog.js';
import { DEMO } from './app.js';
import { icon } from './icons.js';
import { kindIcon } from './kind-icons.js';
import { actionsOf } from './panel-views.js';
import { patchChildren } from './patch.js';
import { progress, track } from './progress.js';
import { isOld, podsOf } from './state.js';
import { announce, copy, count, draw, el, kubectl, longName, toast } from './ui.js';
import { unlockText } from './unlock.js';

const DOUBLE_CLICK_MS = 400;
const OLD = 'This is old data. Changes are off.';
// Scale and rollback are not here: each object needs its own answer.
const VERBS = {
  restart: { text: 'Restart', doing: 'Restarting', icon: 'restart' },
  pause: { text: 'Pause', doing: 'Pausing', icon: 'pause' },
  resume: { text: 'Resume', doing: 'Resuming', icon: 'play' },
  delete: { text: 'Delete', doing: 'Deleting', icon: 'trash' },
};
const OPPOSITE = { pause: 'resume', resume: 'pause' }; // who knows one, knows the other

const FAILED = {
  readonly: 'This cluster is read-only here.',
  outside: 'This namespace is not open here.',
  badkey: 'This tab has no right to change things.',
  unauthorized: 'Your login for this cluster does not work.',
  forbidden: 'Your user may not do this.',
  gone: 'It does not exist any more.',
  conflict: 'It changed in the meantime.',
  rejected: 'The cluster refused it.',
  unreachable: 'The cluster did not answer. Check the state.',
  timeout: 'No answer. The change may or may not have happened. Check the state.',
};
const WITH_MESSAGE = ['forbidden', 'rejected'];
export function failedText({ code, message }) {
  if (!FAILED[code]) return `The change failed: ${message || code}`;
  return WITH_MESSAGE.includes(code) && message ? `${FAILED[code]} ${message}` : FAILED[code];
}

// ---- what is possible. Pure, tested in test/web/bulk.test.js ----

const verbsOf = (kind, object) => actionsOf(kind, object).map(({ action }) => action.verb).filter((verb) => VERBS[verb]);
export const canPick = (kind, object) => verbsOf(kind, object).length > 0;

// The actions that all of them know. targets: [{ kind, object }]
export function bulkVerbs(targets) {
  const all = targets.map(({ kind, object }) => verbsOf(kind, object));
  return Object.keys(VERBS).filter((verb) => all.some((verbs) => verbs.includes(verb)) && all.every((verbs) => verbs.includes(verb) || verbs.includes(OPPOSITE[verb])));
}

// The request for one object, exactly as actionsOf gives it, or the reason why there is none.
export function planOf(verb, { kind, uid }, object) {
  if (!object) return { reason: 'It does not exist any more.' };
  if (object.uid !== uid) return { reason: 'A new one with the same name took its place.' };
  const found = actionsOf(kind, object).find(({ action }) => action.verb === verb);
  if (found) return found.reason ? { reason: found.reason } : { reason: '', action: found.action };
  return { reason: { pause: 'It is paused already.', resume: 'It is not paused.' }[verb] || 'This kind does not know the action.' };
}

export const isLost = (verb, { ownerKind }) => verb === 'delete' && ownerKind === 'Pod'; // nobody makes it again

// The workloads that lose all their ready pods with this. pods: the ones that will be deleted
export function emptied(pods, store) {
  const uids = new Set(pods.map(({ uid }) => uid)), names = new Map();
  for (const pod of pods) if (pod.ready && !['Pod', 'Node'].includes(pod.ownerKind)) names.set(`${pod.ownerKind}/${pod.ns}/${pod.owner}`, pod.owner);
  return [...names].filter(([id]) => podsOf(id, store).every((pod) => !pod.ready || pod.phase === 'Terminating' || uids.has(pod.uid))).map(([, name]) => name);
}

// What happens to one object: { text, warn }
export function noteOf(verb, object) {
  const say = (text, warn = false) => ({ text, warn });
  if (verb === 'delete') {
    if (isLost(verb, object)) return say('Nothing makes this pod again', true);
    return say(object.phase === 'Succeeded' ? 'It is finished. Its log goes away with it' : `${object.owner} makes a new pod`);
  }
  if (verb === 'pause') return object.replicas > object.updated ? say('A change is on its way. It stops in the middle', true) : say('Running pods stay as they are');
  if (verb === 'resume') return say('Changes that waited start now');
  if (object.strategy === 'OnDelete') return say('Pods are replaced only when you delete them');
  if (!object.desired) return say('It has no pods now, so nothing is replaced');
  if (object.strategy === 'Recreate') return say('All pods stop first. It will be down for a moment', true);
  if (object.partition > 0) return say(`Only pods with the number ${object.partition} or higher are replaced`);
  return say(object.desired === 1 ? 'Its pod is replaced' : `${object.desired} pods are replaced, step by step`);
}

// Sends one request after the other, and goes on after an error. Each item gets state and text.
// halt() gives the reason to stop everything, plan(item) the request or the reason to skip this one.
export async function sendAll(items, { halt, plan, send, changed }) {
  for (const item of items) {
    const end = halt(), { reason, action } = end ? { reason: end } : plan(item);
    if (reason) {
      Object.assign(item, { state: end ? 'unsent' : 'skipped', text: reason });
      continue;
    }
    Object.assign(item, { state: 'sending', text: '' });
    changed();
    let answer;
    try { answer = await send(action, item); } catch { answer = { ok: false, code: 'timeout' }; }
    Object.assign(item, answer.ok ? { state: 'accepted' } : { state: 'failed', text: failedText(answer) });
    changed();
  }
}

const ENDS = { accepted: 'accepted', failed: 'failed', skipped: 'skipped', unsent: 'not sent' };
export const summary = (items) => Object.entries(ENDS).map(([state, word]) => [items.filter((item) => item.state === state).length, word])
  .filter(([n]) => n).map(([n, word]) => `${n} ${word}`).join(', ');

const some = (names) => (names.length > 3 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` : names.join(', ').replace(/, ([^,]*)$/, ' and $1'));

// ---- the dialog ----

// noun: pod or workload. read(id) gives the object of now. onEnd(ids) gets the ids that were accepted.
function createDialog(ctx, { noun, read, onEnd }) {
  const { store, nav } = ctx;
  let task = null, ui = null; // the question on the screen, and its elements
  const root = el('dialog', { class: 'bulk', 'aria-labelledby': 'bulk-title' });
  document.body.append(root);

  const placeNow = () => { const { context, ns, view } = nav.get(); return [context, ns, view].join('\n'); };
  const wanted = () => task.items.filter((item) => !item.out);

  // Why nothing can be sent now, or ''.
  function blocked() {
    if (isOld(store.status)) return 'The data is old. Wait until the cluster answers again.';
    const { kinds } = store.status;
    const entries = task.items.map(({ kind }) => kinds[kind === 'Pod' ? 'pod' : `workload/${kind}`]);
    return entries.some((entry) => !entry.synced || entry.error) ? 'The data is not complete yet. Wait a moment.' : '';
  }

  // A question that is not answered yet follows the data. What was left out once stays out: nothing joins after the user read the list.
  function follow() {
    for (const item of task.items) {
      const object = read(item.id);
      if (object?.uid === item.uid) item.object = object;
      item.out ||= planOf(task.verb, item, object).reason;
    }
  }

  function build() {
    const { verb } = task;
    ui = {
      title: el('h2', { id: 'bulk-title' }),
      target: el('dl', { class: 'action-dialog-target' }),
      texts: el('div', { class: 'action-dialog-texts' }),
      list: el('ul', { class: 'bulk-list' }),
      outTitle: el('h3'),
      outList: el('ul', { class: 'bulk-list bulk-out' }),
      tick: el('input', { type: 'checkbox', onchange: refresh }),
      tickText: el('span'),
      status: el('p', { class: 'bulk-status', role: 'status' }),
      why: el('p', { class: 'action-dialog-why', role: 'status' }),
      lock: el('div', { class: 'action-dialog-lock' }),
      copy: el('button', { class: 'button quiet bulk-copy', onclick: copyCommands }, draw(icon('copy')), el('span', null, 'Copy commands')),
      cancel: el('button', { class: 'button', onclick: leave }),
      confirm: el('button', { class: `button ${verb === 'delete' ? 'danger' : 'main'}`, onclick: confirm }),
    };
    ui.risk = el('label', { class: 'action-dialog-risk' }, ui.tick, ui.tickText);
    ui.out = el('section', { class: 'bulk-left' }, ui.outTitle, ui.outList);
    // A list that scrolls needs the keyboard too.
    ui.scroll = el('div', { class: 'bulk-scroll', tabindex: '0', role: 'group', 'aria-label': 'What will happen' }, ui.list, ui.out);
    ui.box = el('div', { class: 'action-dialog-box', tabindex: '-1' }, ui.title, ui.target, ui.texts, ui.scroll, ui.risk, ui.status, ui.lock, ui.why,
      el('div', { class: 'action-dialog-buttons' }, ui.copy, ui.cancel, ui.confirm));
    root.replaceChildren(ui.box);
  }

  function put(node, text) {
    if (node.textContent !== text) node.textContent = text;
  }

  function targetRows() {
    const { context, info, items } = task, spaces = [...new Set(items.map(({ ns }) => ns))];
    const [name, cluster] = context === DEMO ? ['Demo cluster', 'Pretend data, nothing real changes']
      : [context, info?.contexts.find((c) => c.name === context)?.cluster || 'not known'];
    return [['Context', name], ['Cluster', cluster], [spaces.length > 1 ? 'Namespaces' : 'Namespace', some(spaces)]]
      .map(([label, value]) => el('div', null, el('dt', { class: 'muted' }, label), el('dd', null, value)));
  }

  function texts(items) {
    const { verb, unseen } = task, lines = [];
    if (unseen) lines.push(el('p', { class: 'tone-warn' }, `${unseen} of the ${task.items.length} you selected ${unseen === 1 ? 'is' : 'are'} not shown in the list now.`));
    const empty = verb === 'delete' && !task.phase ? emptied(items.map(({ object }) => object), store) : [];
    if (empty.length) lines.push(el('p', { class: 'tone-warn' }, `${some(empty)} will have no ready pod for a moment.`));
    return lines;
  }

  // The words for one line: before the answer what will happen, then what the cluster said.
  function lineOf(item) {
    if (item.out) return { text: item.out };
    if (!task.phase) return noteOf(task.verb, item.object);
    if (item.state === 'accepted') return { text: item.seen || 'Kubernetes accepted the change' };
    return { text: item.text || (item.state === 'sending' ? 'Sending...' : 'Waits'), bad: item.state === 'failed' };
  }

  function row(item) {
    const { text, warn, bad } = lineOf(item), many = new Set(task.items.map(({ ns }) => ns)).size > 1;
    const sign = { accepted: 'check', failed: 'close', skipped: 'minus', unsent: 'minus' }[item.state];
    return el('li', { 'data-key': item.id, 'data-state': item.state || null },
      draw(kindIcon(item.kind, 16)),
      el('div', null, el('b', { class: 'bulk-name' }, longName(item.name), many && el('span', { class: 'muted' }, item.ns)),
        el('span', { class: `small ${bad ? 'tone-bad' : warn ? 'tone-warn' : 'muted'}` }, text)),
      sign && el('span', { class: 'bulk-sign' }, draw(icon(sign))));
  }

  function followAccepted() {
    for (const item of task.items) {
      if (item.state === 'accepted' && item.seen !== 'Done') item.seen = progress(item.id, store, ctx.now())?.text || item.seen;
    }
  }

  function refresh() {
    const { verb, phase } = task, words = VERBS[verb];
    if (phase) followAccepted(); else follow();
    const items = wanted(), left = task.items.filter((item) => item.out), n = count(items.length, noun);
    const lock = writeLock(ctx), locked = lock !== 'open', risky = phase || locked ? [] : items.filter(({ object }) => isLost(verb, object));
    put(ui.title, phase === 'running' ? `${words.doing} ${n}` : phase ? `${words.text} ${n}: ${task.stop ? 'stopped' : 'all sent'}` : `${words.text} ${n}?`);
    patchChildren(ui.target, targetRows());
    patchChildren(ui.texts, phase ? [] : texts(items));
    patchChildren(ui.list, items.map(row));
    ui.list.hidden = !items.length;
    put(ui.outTitle, `Left out (${left.length})`);
    patchChildren(ui.outList, left.map(row));
    ui.out.hidden = !left.length;

    // Another pod in the question is another question.
    const risk = risky.map(({ uid }) => uid).join();
    if (task.risk !== risk) { task.risk = risk; ui.tick.checked = false; }
    put(ui.tickText, risky.length === 1 ? `I know that ${risky[0].name} will not come back` : `I know that ${risky.length} pods will not come back`);
    ui.risk.hidden = !risky.length;

    const reason = blocked();
    const why = phase || locked ? '' : reason || (items.length ? '' : 'There is nothing left to do.');
    put(ui.why, why);
    ui.why.hidden = !why;
    ui.lock.hidden = !locked || Boolean(phase);
    if (locked && ui.lock.dataset.lock !== lock) { // made one time, so that a click on its button is not lost
      ui.lock.dataset.lock = lock;
      ui.lock.replaceChildren(...lockBox(lock));
    }
    const sent = items.filter(({ state }) => state && state !== 'sending').length;
    put(ui.status, phase === 'running' ? `${sent} of ${items.length} sent` : phase ? `${summary(items)}.` : '');
    ui.status.hidden = !phase;

    ui.copy.hidden = Boolean(phase) || !items.length;
    put(ui.cancel, phase === 'running' ? (task.stop ? 'Stopping...' : 'Stop') : phase || locked ? 'Close' : 'Cancel');
    ui.cancel.disabled = phase === 'running' && Boolean(task.stop);
    ui.confirm.hidden = Boolean(phase) || locked;
    ui.confirm.disabled = Boolean(why) || (risky.length > 0 && !ui.tick.checked);
    put(ui.confirm, `${words.text} ${n}`);
  }

  function lockBox(lock) {
    const { title, text, command } = unlockText(lock, task.context);
    return [el('p', null, el('strong', null, `${title}.`), ` ${text}`), command && el('div', { class: 'action-dialog-unlock' }, el('pre', null, el('code', null, command)),
      el('button', { class: 'button action-dialog-copy', 'aria-label': 'Copy the command that allows changes', onclick: () => copyText(command, 'Copied the command') }, draw(icon('copy')), 'Copy'))].filter(Boolean);
  }

  async function copyText(text, words) {
    const done = await copy(text);
    toast(done ? words : 'Could not copy. Your browser does not allow it.', done ? 'fine' : 'warn');
  }

  function copyCommands() {
    const info = task.context === DEMO ? { kubeconfig: [], pathSeparator: ':' } : task.info;
    const lines = wanted().map((item) => info && kubectl({ verb: task.verb, kind: item.kind, ns: item.ns, name: item.name }, task.context, info));
    if (lines.includes(null)) return toast('A name cannot be shown as a safe command.', 'warn');
    copyText(lines.join('\n'), `Copied ${count(lines.length, 'command')}`);
  }

  function leave() {
    if (task.phase !== 'running') return root.close();
    task.stop ||= 'Not sent. You stopped it.';
    refresh();
    ui.box.focus({ preventScroll: true }); // a button that is off cannot keep the focus
  }

  async function confirm(event) {
    if (event.detail > 1 || (event.detail === 1 && performance.now() - task.openedAt < DOUBLE_CLICK_MS)) return;
    refresh(); // the last look at the data, which can be newer than the screen
    if (ui.confirm.disabled || ui.confirm.hidden) return;
    const mine = task, items = wanted(), { verb, source } = mine;
    const known = new Set(items.filter(({ object }) => isLost(verb, object)).map(({ uid }) => uid)); // the user ticked these
    const isHere = () => task === mine && root.open && ctx.source() === source && placeNow() === mine.place;
    mine.phase = 'running';
    refresh();
    ui.cancel.focus();
    await sendAll(items, {
      halt() {
        if (!isHere()) mine.stop ||= 'Not sent. The dialog was closed.';
        else if (writeLock(ctx) !== 'open') mine.stop ||= 'Not sent. Changes are not allowed any more.';
        else if (blocked()) mine.stop ||= `Not sent. ${blocked()}`;
        return mine.stop;
      },
      plan(item) {
        const object = read(item.id), plan = planOf(verb, item, object);
        return !plan.reason && isLost(verb, object) && !known.has(item.uid) ? { reason: 'Nothing makes this pod again, and you did not agree to that.' } : plan;
      },
      async send(action, item) {
        const answer = await source.act(action);
        if (answer.ok) {
          mine.accepted.push(item.id);
          if (ctx.source() === source) track({ ...action, uid: item.uid }, answer);
        }
        return answer;
      },
      changed: () => { if (isHere()) refresh(); },
    });
    mine.phase = 'ended';
    if (isHere()) {
      const { list } = ui, bad = list.querySelector('[data-state=failed]');
      refresh();
      bad?.scrollIntoView({ block: 'nearest' });
      ui.cancel.focus();
    } else toast(`${VERBS[verb].text}${mine.context === DEMO ? '' : ` in ${mine.context}`}: ${summary(items)}.`, items.every(({ state }) => state === 'accepted') ? 'fine' : 'warn');
  }

  // items: [{ id, uid, kind, ns, name }]. unseen: how many of them the list does not show now
  function open(verb, items, unseen) {
    if (root.open || !items.length) return;
    task = {
      verb, unseen, items: items.map((item) => ({ ...item, object: read(item.id) })).filter(({ object }) => object), source: ctx.source(), context: nav.get().context, info: ctx.info(), place: placeNow(),
      phase: '', stop: '', risk: '', accepted: [], openedAt: performance.now(),
    };
    build();
    refresh();
    root.showModal();
    ui.scroll.scrollTop = 0;
    ui.cancel.focus();
  }

  root.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation(); // one Esc closes one thing
    if (task.phase !== 'running') return;
    event.preventDefault();
    leave();
  });
  root.addEventListener('cancel', (event) => { if (task.phase === 'running') { event.preventDefault(); leave(); } });
  root.addEventListener('close', () => {
    if (document.activeElement === document.body) document.getElementById('view').focus({ preventScroll: true });
    onEnd(task.accepted);
  });

  function onChange() {
    if (!root.open) return;
    if (placeNow() !== task.place || ctx.source() !== task.source) root.close(); else refresh();
  }
  const offs = [store.on(onChange), nav.on(onChange)];
  return { open, destroy() { offs.forEach((off) => off()); root.close(); root.remove(); } };
}

// ---- the selection and its bar ----

// kindOf(object), read(id): the object of now. changed(): the list must draw its boxes again.
export function createPicks(ctx, { noun, kindOf, read, changed }) {
  const { store, nav } = ctx;
  const picked = new Map(); // id -> { id, uid, kind, ns, name }
  let place = '', shown = new Set(), gone = 0, said = 0;

  const dialog = createDialog(ctx, { noun, read, onEnd: (ids) => { ids.forEach((id) => picked.delete(id)); changed(); } });
  const words = el('p', { class: 'bulk-words' }), buttons = el('div', { class: 'bulk-actions' });
  const all = el('button', { class: 'button quiet bulk-all', type: 'button', onclick: () => set([...shown], true) }, 'Select all');
  const clearButton = el('button', { class: 'button quiet', type: 'button', onclick: () => { clear(); ctx.focusFirst(); } }, 'Clear');
  const bar = el('div', { class: 'bulk-bar', role: 'region', 'aria-label': 'Selected rows', hidden: true }, words, buttons, all, clearButton);

  const pickable = (id) => { const object = read(id); return object && canPick(kindOf(object), object) ? object : null; };

  function set(ids, on) {
    gone = 0;
    for (const id of ids) {
      const object = pickable(id);
      if (!on || !object) picked.delete(id);
      else picked.set(id, { id, uid: object.uid, kind: kindOf(object), ns: object.ns, name: object.name });
    }
    changed();
  }

  function clear() {
    picked.clear();
    gone = 0;
    changed();
  }

  const unseen = () => [...picked.keys()].filter((id) => !shown.has(id)).length;

  // Before each drawing of the list. ids: the rows on the screen.
  function check(ids) {
    const { context, ns } = nav.get(), here = `${context}\n${ns}`;
    shown = new Set(ids);
    if (here !== place) { picked.clear(); gone = 0; }
    place = here;
    // A pod that came with the old name is not the one that was selected.
    for (const [id, { uid }] of picked) if (read(id)?.uid !== uid) { picked.delete(id); gone++; }
    if (!picked.size) gone = 0;
    drawBar();
  }

  function drawBar() {
    const { size } = picked, far = unseen(), old = isOld(store.status), locked = writeLock(ctx) !== 'open';
    const targets = [...picked.keys()].map((id) => { const object = read(id); return { kind: kindOf(object), object }; });
    const verbs = bulkVerbs(targets);
    bar.hidden = !size;
    patchChildren(words, size ? [el('b', { class: 'number' }, `${size} selected`),
      far > 0 && el('span', { class: 'tone-warn small' }, `${far} not shown now`),
      gone > 0 && el('span', { class: 'muted small' }, `${gone} went away`),
      old && el('span', { class: 'tone-warn small' }, OLD),
      !verbs.length && el('span', { class: 'muted small' }, 'No action fits all of them.')] : []);
    patchChildren(buttons, verbs.map((verb) => el('button', {
      class: `button${verb === 'delete' ? ' bulk-danger' : ''}`, type: 'button', 'data-key': verb, disabled: old, title: locked && 'Read-only here', 'aria-haspopup': 'dialog',
      onclick: () => dialog.open(verb, [...picked.values()], unseen()),
    }, draw(icon(locked ? 'lock' : VERBS[verb].icon)), VERBS[verb].text)));
    all.hidden = [...shown].every((id) => picked.has(id) || !pickable(id));
    if (size !== said) announce(size ? `${size} selected` : 'Nothing is selected');
    said = size;
  }

  // For the box in the head: 'all', 'some' or 'none' of the shown rows
  function headState() {
    const rows = [...shown].filter(pickable), on = rows.filter((id) => picked.has(id)).length;
    return !on ? 'none' : on === rows.length ? 'all' : 'some';
  }

  return { bar, set, clear, check, headState, has: (id) => picked.has(id), size: () => picked.size, destroy: dialog.destroy };
}
