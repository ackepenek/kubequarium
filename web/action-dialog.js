// The dialog for all changes: scale, restart, delete a pod (7.4 and 7.5), rollback, pause and resume (design-rollout.md), cordon and uncordon.
// It is mounted once and stays. Only bulk.js and drain.js call source.act() too: they have dialogs of their own.
import { DEMO } from './app.js';
import { createDrain, nodeUid } from './drain.js';
import { figure } from './figure.js';
import { changeList } from './history.js';
import { icon } from './icons.js';
import { APP_NAME } from './name.js';
import { actionsOf, scopeOf } from './panel-views.js';
import { follow, forget, track } from './progress.js';
import { isOld, podsOf, podState } from './state.js';
import { copy, count, draw, el, kubectl, toast } from './ui.js';
import { unlockText } from './unlock.js';

const MOST = 500; // the program refuses more
const MOST_BOXES = 20;
const DOUBLE_CLICK_MS = 400;
const WORDS = { scale: 'Scale', restart: 'Restart', delete: 'Delete pod', rollback: 'Go back', pause: 'Pause', resume: 'Resume', cordon: 'Cordon', uncordon: 'Uncordon' };
const titleOf = ({ verb, name, revision }) => (verb === 'rollback' ? `Go back to revision ${revision} of ${name}?` : `${WORDS[verb]} ${name}?`);
const CHANGED = 'It changed in the meantime. Look at the history again.';

const FAILED = {
  readonly: () => 'This cluster is read-only here.',
  outside: ({ info }) => `${APP_NAME} was started for ${info?.namespace ? `the namespace ${info.namespace}` : 'another namespace'} only.`,
  badkey: () => 'This tab has no right to change things. Open the address from your terminal.',
  invalid: ({ message }) => `The request is not valid: ${message}`,
  unauthorized: () => 'Your login for this cluster does not work. Log in again in your terminal, then try again.',
  forbidden: ({ ns, message }) => `Your user may not do this${ns ? ` in ${ns}` : ''}. ${message}`,
  gone: ({ verb }) => (verb === 'rollback' ? 'This revision or its workload does not exist any more. Look at the history again.' : 'It does not exist any more.'),
  conflict: ({ verb }) => (verb === 'rollback' ? CHANGED : 'It changed in the meantime. Look again, then try again.'),
  rejected: ({ message }) => `The cluster refused it: ${message}`,
  unreachable: () => 'The cluster did not answer. Check the state before you try again.',
  timeout: () => 'No answer. The change may or may not have happened. Check the state.',
};
const failedText = ({ code, message }, { verb, ns }, info) => (FAILED[code] ? FAILED[code]({ verb, ns, info, message }).trim() : `The change failed: ${message || code}`);

// 'open', 'readonly': the program does not allow changes in this cluster, 'nokey': only this tab cannot.
export function writeLock({ source, nav }) {
  const now = source();
  if (!now?.writable) return 'readonly';
  return now.demo || nav.key() ? 'open' : 'nokey';
}

let show = () => {};
export const open = (action) => show(action);

function restartText({ name, desired, partition, strategy }) {
  if (strategy === 'OnDelete') return 'Pods are replaced only when you delete them.';
  if (!desired) return `${name} has no pods now, so nothing is replaced.`;
  if (strategy === 'Recreate') return `All pods stop first. ${name} will be down for a moment.`;
  if (partition > 0) return `Only pods with the number ${partition} or higher are replaced.`;
  return desired === 1 ? 'Its pod is replaced by a new one.' : `All ${desired} pods are replaced, step by step.`;
}

// Some pods can run this revision already, so it does not say that all are replaced.
function rollbackText(object, revision) {
  const { strategy, desired, partition } = object;
  if (strategy === 'OnDelete' || strategy === 'Recreate' || !desired || partition > 0) return restartText(object);
  return `Pods are replaced step by step, until ${desired === 1 ? 'its pod runs' : `all ${desired} pods run`} revision ${revision}.`;
}

function pauseTexts({ updated, replicas }) {
  return [el('p', null, 'Running pods stay as they are. Changes wait until somebody resumes it.'),
    replicas > updated && el('p', { class: 'tone-warn' }, 'A change is on its way now. It stops in the middle, with old and new pods.')];
}

function whyNot(verb, object) {
  if ((verb === 'restart' || verb === 'rollback') && object.paused) return `This ${object.kind.toLowerCase()} is paused.`;
  if (verb === 'pause' && object.paused) return 'It is paused already.';
  if (verb === 'resume' && !object.paused) return 'It is not paused any more.';
  if (verb === 'cordon' && object.unschedulable) return 'It is closed already.';
  if (verb === 'uncordon' && !object.unschedulable) return 'It is open already.';
  if (verb !== 'delete') return '';
  if (object.ownerKind === 'Node') return 'The node manages this pod.';
  return object.phase === 'Terminating' ? 'It is already leaving.' : '';
}

function deleteTexts(pod, store) {
  if (pod.ownerKind === 'Node') return [];
  if (pod.ownerKind === 'Pod') return [el('p', null, el('b', null, 'Nothing makes this pod again.'))];
  if (pod.phase === 'Succeeded') return [el('p', null, 'This pod is finished. Its log goes away with it.')];
  const others = podsOf(`${pod.ownerKind}/${pod.ns}/${pod.owner}`, store).filter((p) => p.uid !== pod.uid && p.ready && p.phase !== 'Terminating');
  return [el('p', null, `${pod.owner} makes a new pod.`), pod.ready && !others.length && el('p', { class: 'tone-warn' }, 'This is the only ready pod.')];
}

function scaleTexts({ kind, ready, desired }) {
  const notAll = ready < desired;
  return [
    kind === 'StatefulSet' && el('p', { class: notAll ? 'tone-warn' : 'small muted' }, `Scale only when all its pods are healthy.${notAll ? ` Now ${ready} of ${desired} are ready.` : ''}`),
    el('p', { class: 'small muted' }, 'An autoscaler can change this number back.'),
  ];
}

function cordonTexts({ name }, store) {
  const pods = [...store.pods.values()].filter((pod) => pod.node === name).length;
  return [el('p', null, 'It closes for new pods.'), el('p', null, pods ? `The ${count(pods, 'pod')} on it ${pods === 1 ? 'stays and runs' : 'stay and run'} on.` : 'There is no pod on it.')];
}

const TEXTS = {
  cordon: cordonTexts,
  uncordon: () => [el('p', null, 'It opens for new pods. Pods that left do not come back by themselves.')],
  scale: scaleTexts,
  restart: (object) => [el('p', null, restartText(object))],
  delete: deleteTexts,
  rollback: (object, store, { revision }) => [el('p', null, rollbackText(object, revision)), el('p', null, 'ConfigMaps and Secrets do not go back. If somebody changed them, they stay changed.')],
  pause: pauseTexts,
  resume: () => [el('p', null, 'Changes that waited start now.')],
};
const texts = (action, object, store) => TEXTS[action.verb](object, store, action).filter(Boolean);

// The pods of today and of tomorrow: new ones are outlines, leaving ones are gray.
function boxes(workload, wanted, store, now) {
  const today = podsOf(workload.id, store).filter((pod) => pod.phase !== 'Terminating');
  const all = Array.from({ length: Math.max(workload.desired, wanted) }, (_, i) => {
    if (i >= workload.desired) return el('span', { class: 'action-dialog-new' });
    return el('span', { class: i >= wanted && 'action-dialog-old' }, draw(figure(today[i] ? podState(today[i], now, store) : 'starting', 32)));
  });
  const hidden = all.length - MOST_BOXES; // the end of the row shows the change
  return hidden > 0 ? [el('span', { class: 'action-dialog-more small muted number' }, `${hidden} more`), ...all.slice(hidden)] : all;
}

async function copyWith(button, code) {
  const ok = await copy(code.textContent);
  if (!ok) getSelection().selectAllChildren(code);
  const before = button.dataset.text;
  button.lastChild.textContent = ok ? 'Copied' : 'Press Ctrl+C';
  setTimeout(() => { button.lastChild.textContent = before; }, 2000);
}
export const copyButton = (text, look, code, label) => el('button', { class: `button ${look}`, 'data-text': text, 'aria-label': label, onclick: ({ currentTarget }) => copyWith(currentTarget, code) }, draw(icon('copy')), el('span', { 'aria-live': 'polite' }, text));

// Why nothing can be changed here, and the command that allows it.
export function lockBox(lock, context) {
  const { title, text, command } = unlockText(lock, context), code = el('code', null, command);
  return [el('p', null, el('strong', null, `${title}.`), ` ${text}`), command && el('div', { class: 'action-dialog-unlock' }, el('pre', null, code), copyButton('Copy', 'action-dialog-copy', code, 'Copy the command that allows changes'))].filter(Boolean);
}

export function targetRows(task) {
  const { context, action, info } = task;
  const [name, cluster] = context === DEMO ? ['Demo cluster', 'Pretend data, nothing real changes']
    : [context, info?.contexts.find((c) => c.name === context)?.cluster || 'not known'];
  return [['Context', name], ['Cluster', cluster], ...(action.ns ? [['Namespace', action.ns]] : [])].map(([label, value]) => el('div', null, el('dt', { class: 'muted' }, label), el('dd', null, value)));
}

export function mount(root, ctx) {
  const { store, nav } = ctx;
  let task = null; // the question on the screen
  let ui = null; // its elements
  let place = ''; // the cluster and the namespace that are read
  root.setAttribute('aria-labelledby', 'action-dialog-title');

  const placeNow = () => `${nav.get().context}\n${ctx.source()?.ns ?? ''}`;
  const drain = createDrain(ctx);
  const find = ({ kind, ns, name }) => (kind === 'Node' ? store.nodes.get(name) : kind === 'Pod' ? store.pods.get(`${ns}/${name}`) : store.workloads.get(`${kind}/${ns}/${name}`)) || null;

  function wantedNumber() {
    const text = ui.input.value.trim();
    return /^\d+$/.test(text) && Number(text) <= MOST ? Number(text) : null;
  }

  // Exactly the fields that the program accepts.
  function request() {
    const { verb, kind, ns, name, revision, uid, generation } = task.action;
    return {
      verb, kind, ns, name, ...(verb === 'scale' && { replicas: wantedNumber() }), ...(verb === 'delete' && { uid: task.uid }),
      ...(verb === 'rollback' && { revision, uid, generation }), // of the history that the user saw
    };
  }

  // The command, or null and a sentence.
  function command() {
    if (task.action.verb === 'scale' && wantedNumber() === null) return [null, `Choose a number from 0 to ${MOST}.`];
    const info = task.context === DEMO ? { kubeconfig: [], pathSeparator: ':' } : task.info;
    return [info && kubectl(request(), task.context, info), 'This name cannot be shown as a safe command.'];
  }

  // Why the button is off, or ''.
  function blocked(object) {
    const { verb, kind, name } = task.action, { kinds } = store.status;
    const entry = kinds[{ Pod: 'pod', Node: 'node' }[kind] || `workload/${kind}`];
    if (isOld(store.status)) return 'The data is old. Wait until the cluster answers again.';
    if (!entry.synced || entry.error) return 'The data is not complete yet. Wait a moment.';
    if (verb === 'rollback' && (object ? object.generation !== task.action.generation : find(task.action))) return CHANGED;
    if (!object) return `${name} does not exist any more.`;
    if (kind === 'Node') return whyNot(verb, object) || actionsOf(kind, object, scopeOf(ctx))[0].reason;
    if (verb !== 'scale') return whyNot(verb, object);
    if (wantedNumber() === null) return `Choose a number from 0 to ${MOST}.`;
    return wantedNumber() === object.desired ? 'Choose another number.' : '';
  }

  // What the user must tick, or ''.
  function risk(object) {
    const { verb, name } = task.action;
    if (verb === 'scale' && object.desired > 0 && wantedNumber() === 0) return `I know that ${name} will stop`;
    return verb === 'delete' && object.ownerKind === 'Pod' ? `I know that ${name} will not come back` : '';
  }

  function setNumber(number) {
    ui.input.value = Math.min(MOST, Math.max(0, number));
    task.edited = true;
    refresh();
  }
  const stepBy = (step) => setNumber((wantedNumber() ?? task.object.desired) + step);
  function onNumberKey(event) {
    if (event.key === 'Enter') event.preventDefault(); // a number is not a yes
    const step = { ArrowUp: 1, ArrowDown: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    stepBy(step);
  }

  function build() {
    const { action } = task, { verb } = action;
    const stepper = (label, sign, step) => el('button', { class: 'button icon-only', 'aria-label': label, title: label, onclick: () => stepBy(step) }, draw(icon(sign)));
    const code = el('code');
    ui = {
      minus: stepper('One less', 'minus', -1),
      plus: stepper('One more', 'plus', 1),
      input: el('input', {
        class: 'input number', type: 'text', inputmode: 'numeric', maxlength: 3, autocomplete: 'off', 'aria-label': 'Number of pods', 'aria-describedby': 'action-dialog-from',
        value: action.replicas ?? task.object.desired, oninput: () => { task.edited = true; refresh(); }, onkeydown: onNumberKey,
      }),
      from: el('span', { id: 'action-dialog-from', class: 'number', 'aria-live': 'polite' }),
      boxes: el('div', { class: 'action-dialog-boxes', 'aria-hidden': 'true' }),
      texts: el('div', { class: 'action-dialog-texts' }),
      tick: el('input', { type: 'checkbox', onchange: refresh }),
      tickText: el('span'),
      code,
      copy: copyButton('Copy', 'quiet action-dialog-copy', code),
      copyMain: copyButton('Copy kubectl command', 'main', code),
      error: el('p', { class: 'action-dialog-error', role: 'alert' }),
      why: el('p', { class: 'action-dialog-why', role: 'status' }),
      lock: el('div', { class: 'action-dialog-lock' }),
      same: el('span', { class: 'small muted' }),
      cancel: el('button', { class: 'button', onclick: () => root.close() }),
      confirm: el('button', { class: `button ${verb === 'delete' ? 'danger' : 'main'}`, onclick: confirm }),
    };
    ui.risk = el('label', { class: 'action-dialog-risk' }, ui.tick, ui.tickText);
    ui.box = el('div', { class: 'action-dialog-box', tabindex: '-1' },
      el('h2', { id: 'action-dialog-title' }, titleOf(action)),
      el('dl', { class: 'action-dialog-target' }, targetRows(task)),
      verb === 'scale' && el('div', { class: 'action-dialog-scale' }, el('div', { class: 'action-dialog-number' }, ui.minus, ui.input, ui.plus, ui.from), ui.boxes),
      // Made one time, so that an open list stays open.
      verb === 'rollback' && el('div', { class: 'action-dialog-undo' }, el('h3', null, 'What will change'), action.undo.length ? changeList(action.undo) : el('p', null, 'No difference was found.')),
      ui.texts, ui.risk,
      el('div', { class: 'action-dialog-command' },
        el('div', null, ui.same, ui.copy), el('pre', null, code)),
      ui.lock, ui.error, ui.why,
      el('div', { class: 'action-dialog-buttons' }, ui.cancel, ui.copyMain, ui.confirm));
    root.replaceChildren(ui.box);
  }

  // Changes only what is different: the focus and the typed number stay, and nothing is read out twice.
  function put(node, text) {
    if (node.textContent !== text) node.textContent = text;
  }

  function refreshNumber({ desired }) {
    if (!task.edited) ui.input.value = desired;
    const wanted = wantedNumber();
    put(ui.from, wanted === null || wanted === desired ? `${count(desired, 'pod')} now` : `From ${desired} to ${count(wanted, 'pod')}`);
    ui.input.setAttribute('aria-invalid', String(wanted === null));
    ui.boxes.replaceChildren(...boxes(task.object, wanted ?? desired, store, ctx.now()));
    ui.input.disabled = task.sending;
    ui.minus.disabled = task.sending || wanted === 0;
    ui.plus.disabled = task.sending || wanted === MOST;
  }

  function refresh() {
    const { action, sending, failure } = task, { verb } = action;
    const found = find(task.action), object = found?.uid === task.uid ? found : null; // another uid is a new object with the old name
    if (object) task.object = object;
    if (verb === 'scale') refreshNumber(task.object);
    ui.texts.replaceChildren(...texts(action, task.object, store));

    const lock = writeLock(ctx), locked = lock !== 'open';
    const reason = blocked(object), needed = !locked && object ? risk(object) : '';
    if (ui.tickText.textContent !== needed) ui.tick.checked = false;
    put(ui.tickText, needed);
    ui.risk.hidden = !needed;
    ui.tick.disabled = sending;

    const [text, sorry] = command();
    // Each word is one box, so a line does not break inside "--context".
    if (ui.code.textContent !== (text || sorry)) ui.code.replaceChildren(...(text || sorry).split(' ').flatMap((word, i) => [i > 0 && ' ', el('span', null, word)]).filter(Boolean));
    ui.copy.hidden = locked;
    ui.copyMain.hidden = !locked;
    ui.copy.disabled = ui.copyMain.disabled = !text;

    put(ui.error, failure ? failedText(failure, action, task.info) : '');
    ui.error.hidden = !failure;
    const why = locked || sending ? '' : reason;
    put(ui.why, why);
    ui.why.hidden = !why;
    ui.lock.hidden = !locked;
    if (locked && ui.lock.dataset.lock !== lock) { // made one time, so that a click on its button is not lost
      ui.lock.dataset.lock = lock;
      ui.lock.replaceChildren(...lockBox(lock, task.context));
    }
    put(ui.same, locked ? 'Do it yourself in a terminal' : task.context === DEMO ? 'On a real cluster, the same as' : 'Same as');

    put(ui.cancel, locked ? 'Close' : 'Cancel');
    ui.cancel.disabled = sending;
    ui.confirm.hidden = locked;
    ui.confirm.disabled = sending || Boolean(reason) || (Boolean(needed) && !ui.tick.checked);
    put(ui.confirm, sending ? 'Sending...' : verb === 'scale' && wantedNumber() !== null ? `Scale to ${wantedNumber()}` : WORDS[verb]);
  }

  // A node comes without its uid, so it is read first. Then nothing is sent if the page went somewhere else.
  async function send(source, action, object) {
    if (action.kind !== 'Node') return source.act(action);
    const found = await nodeUid(source, object);
    if (!found.ok) return found;
    return ctx.source() === source ? source.act({ ...action, uid: found.uid }) : { ok: false, code: 'conflict', message: '' };
  }

  async function confirm(event) {
    // The second click of a double click on "Restart" in the panel can land here.
    if (event.detail > 1 || (event.detail === 1 && performance.now() - task.openedAt < DOUBLE_CLICK_MS)) return;
    refresh(); // the last look at the data, which can be newer than the screen
    if (ui.confirm.disabled || ui.confirm.hidden) return;
    const mine = task, action = request(), sentFrom = placeNow();
    mine.sending = true;
    mine.failure = null;
    refresh();
    ui.box.focus({ preventScroll: true }); // a button that is off cannot keep the focus

    const answer = await send(ctx.source(), action, mine.object);
    mine.sending = false;
    const isOpen = task === mine && root.open, samePlace = sentFrom === placeNow();
    const name = samePlace ? action.name : `${action.name} in ${mine.context === DEMO ? 'the demo' : mine.context}`;
    if (answer.ok) {
      if (samePlace) track({ ...action, uid: mine.uid }, answer);
      if (isOpen) root.close();
      toast(`${name}: Kubernetes accepted the change.`);
    } else if (isOpen) {
      mine.failure = answer;
      refresh();
      ui.error.scrollIntoView({ block: 'nearest' });
      ui.cancel.focus();
    } else toast(`${name}: ${failedText(answer, action, mine.info)}`, 'bad');
  }

  show = (action) => {
    if (action.verb === 'drain') return drain.open(action);
    if (root.open) return;
    const object = find(action);
    if (!object) return toast(`${action.name} does not exist any more.`, 'warn');
    task = {
      action, object, uid: action.uid || object.uid, context: nav.get().context, info: ctx.info(),
      edited: action.replicas !== undefined && action.replicas !== object.desired, sending: false, failure: null, openedAt: performance.now(),
    };
    build();
    refresh();
    root.showModal();
    if (action.verb !== 'scale') return ui.cancel.focus();
    ui.input.focus();
    ui.input.select();
  };

  // While a request is on its way there is nothing to cancel.
  root.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation(); // one Esc closes one thing
    if (task.sending) event.preventDefault();
  });
  root.addEventListener('cancel', (event) => { if (task.sending) event.preventDefault(); });
  root.addEventListener('close', () => {
    // The button that opened the dialog can be gone.
    if (document.activeElement === document.body) document.getElementById('view').focus({ preventScroll: true });
  });

  function onChange() {
    if (ctx.source() && placeNow() !== place) {
      place = placeNow();
      forget();
    }
    follow(store, ctx.now());
    if (!root.open) return;
    // A question about another cluster must not stay. An answer that is on its way comes as a toast then.
    if (nav.get().context !== task.context) root.close(); else refresh();
  }
  const offs = [store.on(onChange), nav.on(onChange)];
  return { destroy() { offs.forEach((off) => off()); drain.destroy(); } };
}
