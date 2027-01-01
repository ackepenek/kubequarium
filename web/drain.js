// Empties a node: it closes the node, and then asks Kubernetes to evict one pod after the other. Its dialog is opened by action-dialog.js.
// A drain is not one request (docs/design-manage.md, 3), so it lives only as long as this page and stops with it.
import { copyButton, lockBox, targetRows, writeLock } from './action-dialog.js';
import { emptied, failedText } from './bulk.js';
import { figure } from './figure.js';
import { icon } from './icons.js';
import { kindIcon } from './kind-icons.js';
import { play } from './motion.js';
import { actionsOf, scopeOf } from './panel-views.js';
import { patchChildren } from './patch.js';
import { track } from './progress.js';
import { cabin, hull, wave } from './scene-art.js';
import { isOld, nodeState, podState } from './state.js';
import { count, draw, el, kubectl, longName, toast } from './ui.js';

const DOUBLE_CLICK_MS = 400;
const STEP_MS = 300; // between two pods, so that everybody can follow
const LOOK_MS = 250; // how often a pause asks if it should go on
const PAUSES_MS = [5000, 10_000, 20_000, 40_000, 60_000]; // after each no of a budget
const READERS = 4; // requests for the local data at the same time
const MOST_BOXES = 60, SMALL_OVER = 20;
const ORDER = [['failed'], ['waiting'], ['', 'sending', 'leaving', 'unsent', 'skipped'], ['left']];

// ---- what is possible. Pure, tested in test/web/drain.test.js ----

const STAYS = {
  static: 'The node itself runs it',
  leaving: 'It is leaving already',
  finished: 'It is finished',
  daemon: 'Each node has its own one (DaemonSet)',
};
// Why a pod stays, as a key of STAYS, or '' if it has to move.
export function staysAs({ ownerKind, phase }) {
  if (ownerKind === 'Node') return 'static';
  if (phase === 'Terminating') return 'leaving';
  if (phase === 'Succeeded' || phase === 'Failed') return 'finished';
  return ownerKind === 'DaemonSet' ? 'daemon' : '';
}
export const isLonely = ({ ownerKind }) => ownerKind === 'Pod'; // nobody makes it again

export const pauseOf = (tries) => PAUSES_MS[Math.min(tries, PAUSES_MS.length) - 1];

// The uid of a node. It is not in the stream, so it is read for the one request that needs it. With the time of its birth it is
// sure that this is the node on the screen. { ok, uid } or { ok: false, code, message }
export async function nodeUid(source, { name, created }) {
  const answer = await source.object({ kind: 'Node', ns: '', name });
  if (!answer.ok) return answer;
  const metadata = answer.object.yaml.match(/^metadata:\n((?: .*\n|\n)*)/m)?.[1] || '';
  const field = (key) => metadata.match(new RegExp(`^  ${key}: ["']?([^"'\\n]+)["']?$`, 'm'))?.[1];
  const uid = field('uid'), born = field('creationTimestamp');
  if (!uid) return { ok: false, code: 'rejected', message: 'The node has no uid.' };
  return created && Date.parse(born) !== Date.parse(created) ? { ok: false, code: 'conflict', message: 'this is a new node with the same name' } : { ok: true, uid };
}

// true, false, or null: not known. The names of the volumes are never hidden in the YAML.
export async function hasLocalData(source, { ns, name }) {
  const answer = await source.object({ kind: 'Pod', ns, name });
  return answer.ok ? /^\s+(- )?emptyDir:/m.test(answer.object.yaml) : null;
}

// After these answers no other request can work, or nobody knows what the cluster does.
const ENDS_IT = ['readonly', 'outside', 'badkey', 'unauthorized', 'unreachable', 'timeout'];

// Closes the node, then evicts one after the other. Items get state and text: sending, waiting (nextAt), leaving, left, failed, skipped, unsent.
// halt() gives the reason to send nothing more, close() and evict(item) the answer of the source, look(item) 'gone', 'leaving' or ''.
// Gives { closed, reason }: closed is false if the node was not closed, reason is why it ended too early.
export async function runDrain(items, { halt, close, look, evict, sleep, now, changed }) {
  const pause = async (ms) => { for (const end = now() + ms; now() < end && !halt();) await sleep(Math.min(LOOK_MS, end - now())); };
  const finish = (closed, reason) => {
    for (const item of items) if (['', 'waiting'].includes(item.state)) Object.assign(item, { state: 'unsent', text: item.tries ? 'Not moved. Its budget said no' : 'Not moved' });
    changed();
    return { closed, reason };
  };
  if (halt()) return finish(false, halt());
  const answer = await close();
  if (!answer.ok) return finish(false, halt() || failedText(answer));

  for (;;) {
    const open = items.filter(({ state }) => ['', 'waiting'].includes(state));
    if (!open.length) return finish(true, '');
    if (halt()) return finish(true, halt());
    const item = open.find(({ nextAt = 0 }) => nextAt <= now());
    if (!item) { await pause(Math.min(...open.map(({ nextAt }) => nextAt)) - now()); continue; }
    const seen = look(item);
    if (seen) { Object.assign(item, { state: seen === 'gone' ? 'left' : 'leaving', text: '' }); changed(); continue; }
    Object.assign(item, { state: 'sending' });
    changed();
    const said = await evict(item);
    if (said.ok) Object.assign(item, { state: 'leaving', text: '' });
    else if (said.code === 'budget') {
      item.tries = (item.tries || 0) + 1;
      Object.assign(item, { state: 'waiting', nextAt: now() + pauseOf(item.tries), said: said.message });
    } else if (said.code === 'gone') Object.assign(item, { state: 'left', text: '' });
    else if (said.code === 'conflict') Object.assign(item, { state: 'skipped', text: 'A new one with the same name took its place' });
    else Object.assign(item, { state: 'failed', text: failedText(said) });
    changed();
    if (!said.ok && ENDS_IT.includes(said.code)) return finish(true, failedText(said));
    await pause(STEP_MS);
  }
}

const amount = (items, ...states) => items.filter(({ state }) => states.includes(state)).length;
const isAre = (n, word = '') => `${n} ${n === 1 ? 'is' : 'are'}${word}`;

// What was done, in one or two sentences.
export function doneText(items) {
  const left = amount(items, 'left'), leaving = amount(items, 'leaving'), rest = items.length - left - leaving;
  return `${left} of ${count(items.length, 'pod')} left the node${leaving ? `, ${isAre(leaving, ' leaving now')}` : ''}.${rest ? ` ${rest === 1 ? '1 was' : `${rest} were`} not moved.` : ''}`;
}
export const closedText = (name) => `${name} stays closed for new pods, until somebody opens it again.`;

// What Kubernetes says about the budget, without the part that the page says itself.
export const budgetWords = (message) => message.replace(/^Cannot evict pod as it would violate the pod's disruption budget\.?\s*/, '');

const some = (names) => (names.length > 3 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` : names.join(', ').replace(/, ([^,]*)$/, ' and $1'));

// ---- the dialog ----

export function createDrain(ctx) {
  const { store, nav } = ctx;
  let task = null, ui = null, ticker = null;
  const root = el('dialog', { class: 'bulk drain', 'aria-labelledby': 'drain-title' });
  document.body.append(root);

  const nodeNow = () => { const now = store.nodes.get(task.name); return now && now.created === task.node.created ? now : null; };
  const isHere = (mine) => task === mine && root.open && ctx.source() === mine.source && nav.get().context === mine.context;
  const isLost = () => { const { node, pod } = store.status.kinds; return isOld(store.status) || [node, pod].some((entry) => !entry.synced || entry.error); };
  const nameOf = (mine) => `${mine.name}${mine.context === nav.get().context ? '' : mine.source.demo ? ' in the demo' : ` in ${mine.context}`}`;

  // ---- data ----

  // Until the user says yes, the list follows the node. After that nothing joins.
  function follow() {
    const known = new Map([...task.items, ...task.stays].map((item) => [item.uid, item]));
    const all = [...store.pods.values()].filter((pod) => pod.node === task.name).sort((a, b) => isLonely(b) - isLonely(a) || a.ns.localeCompare(b.ns) || a.name.localeCompare(b.name, 'en', { numeric: true }))
      .map((pod) => Object.assign(known.get(pod.uid) || { id: pod.id, uid: pod.uid, ns: pod.ns, name: pod.name, state: '', text: '' }, { pod, stays: staysAs(pod) }));
    task.items = all.filter(({ stays }) => !stays);
    task.stays = all.filter(({ stays }) => stays);
  }
  function followLeaving() {
    if (isLost()) return; // a pod that is not in the list there is not gone
    for (const item of task.items) {
      const now = store.pods.get(item.id);
      if (item.state === 'leaving' && now?.uid !== item.uid) item.state = 'left';
      if (now?.uid === item.uid) item.pod = now;
    }
    const mine = new Set([...task.items, ...task.stays].map(({ uid }) => uid));
    task.late = [...store.pods.values()].filter((pod) => pod.node === task.name && !mine.has(pod.uid) && !staysAs(pod)).length;
  }

  async function readLocalData(mine) {
    const next = () => (isHere(mine) && !mine.phase && !isOld(store.status) ? mine.items.find((item) => !item.asked) : null);
    const read = async () => {
      mine.readers++;
      for (let item = next(); item; item = next()) {
        item.asked = true;
        item.local = await hasLocalData(mine.source, item);
        if (isHere(mine)) refresh();
      }
      mine.readers--;
    };
    await Promise.all(Array.from({ length: READERS - mine.readers }, read));
  }

  // Why it cannot start, or ''.
  function blocked() {
    if (isOld(store.status)) return 'The data is old. Wait until the cluster answers again.';
    if (isLost()) return 'The data is not complete yet. Wait a moment.';
    const node = nodeNow();
    if (!node) return `${task.name} does not exist any more.`;
    const { reason } = actionsOf('Node', node, scopeOf(ctx)).find(({ action }) => action.verb === 'drain');
    return reason || (task.items.length ? '' : `Nothing has to move.${node.unschedulable ? '' : ' Cordon is enough to close it for new pods.'}`);
  }

  // ---- drawing ----

  function put(node, text) {
    if (node.textContent !== text) node.textContent = text;
  }

  function build() {
    const code = el('code');
    ui = {
      title: el('h2', { id: 'drain-title' }),
      deck: el('div', { class: 'nodes-deck' }), more: el('span', { class: 'nodes-more small muted number' }), hull: el('div', { class: 'nodes-hull' }),
      texts: el('div', { class: 'action-dialog-texts' }),
      moves: el('ul', { class: 'bulk-list' }), staysTitle: el('h3'), stays: el('ul', { class: 'bulk-list bulk-out' }),
      tick: el('input', { type: 'checkbox', onchange: refresh }), tickText: el('span'),
      status: el('p', { class: 'bulk-status', role: 'status' }), after: el('p'),
      code, same: el('span', { class: 'small muted' }),
      why: el('p', { class: 'action-dialog-why', role: 'status' }), lock: el('div', { class: 'action-dialog-lock' }),
      again: el('button', { class: 'button drain-again', type: 'button', onclick: openAgain }, draw(icon('unlock')), 'Open it again'),
      cancel: el('button', { class: 'button', type: 'button', onclick: leave }),
      confirm: el('button', { class: 'button danger', type: 'button', onclick: confirm }, 'Drain'),
      boxes: new Map(), // uid -> { slot, state }
    };
    const water = draw(wave());
    water.classList.add('nodes-wave');
    const ship = el('div', { class: 'nodes-sea drain-sea', 'aria-hidden': 'true' }, el('div', { class: 'nodes-ship' }, draw(cabin()), el('div', { class: 'nodes-deck-place' }, ui.deck, ui.more), ui.hull), water);
    ui.risk = el('label', { class: 'action-dialog-risk' }, ui.tick, ui.tickText);
    ui.command = el('div', { class: 'action-dialog-command' }, el('div', null, ui.same, copyButton('Copy', 'quiet action-dialog-copy', code, 'Copy the kubectl command')), el('pre', null, code));
    ui.out = el('section', { class: 'bulk-left' }, ui.staysTitle, ui.stays);
    // A list that scrolls needs the keyboard too.
    ui.scroll = el('div', { class: 'bulk-scroll', tabindex: '0', role: 'group', 'aria-label': 'Which pods move, and which stay' }, ui.moves, ui.out);
    ui.box = el('div', { class: 'action-dialog-box', tabindex: '-1' }, ui.title, el('dl', { class: 'action-dialog-target' }, targetRows(task)), ship, ui.status, ui.after, ui.texts, ui.scroll,
      ui.risk, ui.command, ui.lock, ui.why, el('div', { class: 'action-dialog-buttons' }, ui.again, ui.cancel, ui.confirm));
    root.replaceChildren(ui.box);
  }

  // The deck. A box that left goes up, one at a time, and never while two other things move.
  function drawShip() {
    const all = [...task.stays, ...task.items], aboard = all.filter(({ state }) => state !== 'left'), small = all.length > SMALL_OVER;
    const shown = aboard.slice(0, MOST_BOXES), keep = new Set(shown.map(({ uid }) => uid));
    ui.deck.toggleAttribute('data-small', small);
    for (const [uid, { slot }] of ui.boxes) {
      if (keep.has(uid)) continue;
      ui.boxes.delete(uid);
      const move = document.getAnimations().length < 2 ? play(slot.firstElementChild, 'lift') : null, gone = () => slot.remove();
      if (move) move.onfinish = move.oncancel = gone; else gone();
    }
    const now = ctx.now();
    for (const { uid, pod, state } of shown) {
      const look = state === 'leaving' ? 'leaving' : podState(pod, now, store), old = ui.boxes.get(uid);
      if (old?.look === look) continue;
      const box = old || { slot: el('span', { class: 'drain-box' }) };
      box.look = look;
      box.slot.replaceChildren(draw(figure(look, small ? 20 : 32)));
      if (!old) { ui.boxes.set(uid, box); ui.deck.append(box.slot); }
    }
    put(ui.more, aboard.length > shown.length ? `+${aboard.length - shown.length}` : '');
    const { tone } = nodeState(nodeNow() || task.node);
    if (ui.tone !== tone) ui.hull.replaceChildren(draw(hull(ui.tone = tone)));
  }

  // { text, tone, sign } of a pod that moves
  function lineOf({ state, pod, local, text, nextAt, said }) {
    if (!state) {
      const lost = local ? 'its local data is lost' : '';
      if (task.phase) return { text: 'Waits' };
      if (isLonely(pod)) return { text: `Nothing makes this pod again${lost && `, and ${lost}`}`, tone: 'warn' };
      return { text: `${pod.owner} makes a new one on another node${lost && `, but ${lost}`}`, tone: lost && 'warn' };
    }
    if (state === 'waiting') {
      const seconds = Math.max(0, Math.ceil((nextAt - Date.now()) / 1000));
      return { text: `Its budget says no: too few of its other pods are ready. ${seconds ? `Next try in ${seconds} s.` : 'Asking again...'}`, more: budgetWords(said), tone: 'warn', sign: 'pause' };
    }
    if (state === 'failed') return { text, tone: 'bad', sign: 'close' };
    return { sending: { text: 'Asking it to leave...' }, leaving: { text: 'Leaving' }, left: { text: 'Left the node', sign: 'check' } }[state] || { text, sign: 'minus' };
  }
  const row = (item, { text, more, tone, sign }) => el('li', { 'data-key': item.uid, 'data-state': item.state || null }, draw(kindIcon('Pod', 16)),
    el('div', null, el('b', { class: 'bulk-name' }, longName(item.name), el('span', { class: 'muted' }, item.ns)),
      el('span', { class: `small ${tone ? `tone-${tone}` : 'muted'}` }, text), more && el('span', { class: 'small muted' }, more)),
    sign && el('span', { class: 'bulk-sign' }, draw(icon(sign))));

  function texts() {
    const { items, name } = task, node = nodeNow() || task.node, pods = items.map(({ pod }) => pod), warn = (text) => el('p', { class: 'tone-warn' }, text);
    const elsewhere = [...store.nodes.values()].some((other) => other.name !== name && other.ready && !other.unschedulable);
    const empty = emptied(pods, store), local = amountOf('local', true), unknown = items.filter((item) => item.local === null).length, reading = isReading();
    return [
      el('p', null, `${node.unschedulable ? 'It is closed for new pods already.' : 'It closes for new pods (cordon).'} Then its pods are stopped one after the other, and new ones start on other nodes. Keep this page open until it is done.`),
      items.length > 0 && !elsewhere && warn('No other node takes new pods now. The new pods will wait.'),
      !node.ready && warn('This node does not answer. Its pods can hang until it is back.'),
      empty.length > 0 && warn(`${some(empty)} will have no ready pod for a moment.`),
      local > 0 && warn(`${count(local, 'pod')} will lose local data (emptyDir).`),
      reading ? el('p', { class: 'muted' }, 'Looking for local data (emptyDir)...') : unknown > 0 && warn(`It is not known if ${unknown === 1 ? '1 pod has' : `${unknown} pods have`} local data (emptyDir). It would be lost.`),
    ];
  }
  const isReading = () => task.items.some((item) => item.local === undefined);
  const amountOf = (key, value) => task.items.filter((item) => item[key] === value).length;

  function titleOf({ phase, stop, items, name }) {
    if (!phase) return `Drain ${name}?`;
    if (phase === 'running') return `Draining ${name}`;
    if (stop) return `The drain of ${name} stopped`;
    if (amount(items, 'left', 'leaving') < items.length) return `Not all pods left ${name}`;
    return amount(items, 'leaving') ? `The last pods leave ${name}` : `${name} is drained`;
  }

  function statusText({ phase, items, stop }) {
    if (phase === 'running') {
      const waits = amount(items, 'waiting'), asked = amount(items, 'leaving', 'left');
      return `${asked} of ${count(items.length, 'pod')} moved.${waits ? ` ${waits} ${waits === 1 ? 'waits for its' : 'wait for their'} disruption budget.` : ''}`;
    }
    return [stop, doneText(items)].filter(Boolean).join(' ');
  }
  function afterText({ cordoned, late, name }) {
    const node = nodeNow();
    return [node?.unschedulable ? closedText(name) : node && cordoned && !isLost() ? `${name} is open for new pods.` : '', late > 0 && `${count(late, 'pod')} came in the meantime. Drain it again to move ${late === 1 ? 'it' : 'them'}.`].filter(Boolean).join(' ');
  }

  function refresh() {
    const { phase } = task, lock = writeLock(ctx), locked = lock !== 'open';
    if (phase) followLeaving(); else if (!isLost()) follow();
    const { items, stays } = task, lonely = items.filter(({ pod }) => isLonely(pod));
    put(ui.title, titleOf(task));
    drawShip();
    patchChildren(ui.texts, phase ? [] : texts());
    const inOrder = phase ? ORDER.flatMap((states) => items.filter(({ state }) => states.includes(state))) : items; // what needs a look comes first, what left goes down
    patchChildren(ui.moves, inOrder.map((item) => row(item, lineOf(item))));
    ui.moves.hidden = !items.length;
    put(ui.staysTitle, `Stays (${stays.length})`);
    patchChildren(ui.stays, stays.map((item) => row(item, { text: STAYS[item.stays] })));
    ui.out.hidden = !stays.length;
    ui.scroll.hidden = !items.length && !stays.length;

    put(ui.status, phase ? statusText(task) : '');
    ui.status.hidden = !phase;
    const after = phase === 'ended' ? afterText(task) : '';
    put(ui.after, after);
    ui.after.hidden = !after;

    // Another pod in the question is another question.
    const risky = phase || locked ? [] : lonely, risk = risky.map(({ uid }) => uid).join();
    if (task.risk !== risk) { task.risk = risk; ui.tick.checked = false; }
    put(ui.tickText, risky.length === 1 ? `I know that ${risky[0].name} will not come back` : `I know that ${risky.length} pods will not come back`);
    ui.risk.hidden = !risky.length;

    const why = phase || locked ? '' : blocked();
    put(ui.why, why);
    ui.why.hidden = !why;
    ui.lock.hidden = !locked || Boolean(phase);
    if (locked && ui.lock.dataset.lock !== lock) { // made one time, so that a click on its button is not lost
      ui.lock.dataset.lock = lock;
      ui.lock.replaceChildren(...lockBox(lock, task.context));
    }
    const info = task.source.demo ? { kubeconfig: [], pathSeparator: ':' } : task.info;
    const command = info && kubectl({ verb: 'drain', kind: 'Node', ns: '', name: task.name, force: lonely.length > 0, localData: items.some(({ local }) => local !== false) }, task.context, info);
    put(ui.code, command || 'This name cannot be shown as a safe command.');
    put(ui.same, locked ? 'Do it yourself in a terminal' : task.source.demo ? 'On a real cluster, nearly the same as' : 'Nearly the same as');
    ui.command.hidden = Boolean(phase);

    const old = ui.again.hidden;
    ui.again.hidden = phase !== 'ended' || !nodeNow()?.unschedulable;
    if (!old && ui.again.hidden && document.activeElement === document.body) ui.cancel.focus();
    put(ui.cancel, phase === 'running' ? (task.stop ? 'Stopping...' : 'Stop') : phase || locked ? 'Close' : 'Cancel');
    ui.cancel.disabled = phase === 'running' && Boolean(task.stop);
    ui.confirm.hidden = Boolean(phase) || locked;
    ui.confirm.disabled = Boolean(why) || isReading() || (risky.length > 0 && !ui.tick.checked);
    if (!phase) readLocalData(task);
  }

  // ---- what the user does ----

  function leave() {
    if (task.phase !== 'running') return root.close();
    task.stop ||= 'You stopped it.';
    refresh();
    ui.box.focus({ preventScroll: true }); // a button that is off cannot keep the focus
  }

  function openAgain() {
    const { name } = task;
    root.close();
    ctx.openAction({ verb: 'uncordon', kind: 'Node', ns: '', name });
  }

  // Why nothing more may be sent, or ''. The first reason stays.
  function halt(mine) {
    if (mine.stop) return mine.stop;
    if (!isHere(mine)) return (mine.stop = 'The page went to another cluster.');
    const node = nodeNow();
    if (isLost()) mine.stop = 'The connection to the cluster was lost.';
    else if (writeLock(ctx) !== 'open') mine.stop = 'Changes are not allowed any more.';
    else if (!node) mine.stop = 'The node does not exist any more.';
    else if (node.unschedulable) mine.closed = true;
    else if (mine.closed) mine.stop = 'Somebody opened the node again.';
    return mine.stop;
  }

  async function close(mine) {
    const node = nodeNow(), { source, name } = mine;
    if (node.unschedulable) { mine.cordoned = true; return { ok: true }; }
    const found = await nodeUid(source, node);
    if (!found.ok) return found;
    if (halt(mine)) return { ok: false, stopped: true };
    const action = { verb: 'cordon', kind: 'Node', ns: '', name, uid: found.uid }, answer = await source.act(action);
    if (answer.ok) mine.cordoned = true;
    if (answer.ok && ctx.source() === source) track(action, answer);
    return answer;
  }

  async function confirm(event) {
    if (event.detail > 1 || (event.detail === 1 && performance.now() - task.openedAt < DOUBLE_CLICK_MS)) return;
    refresh(); // the last look at the data, which can be newer than the screen
    if (ui.confirm.disabled || ui.confirm.hidden) return;
    const mine = task, { source } = mine;
    mine.phase = 'running';
    refresh();
    ui.cancel.focus();
    const { reason } = await runDrain(mine.items, {
      halt: () => halt(mine),
      close: () => close(mine),
      look({ id, uid }) { const pod = store.pods.get(id); return pod?.uid !== uid ? 'gone' : pod.phase === 'Terminating' ? 'leaving' : ''; },
      async evict({ ns, name, uid }) {
        const action = { verb: 'evict', kind: 'Pod', ns, name, uid }, answer = await source.act(action);
        if (answer.ok && ctx.source() === source) track(action, answer);
        return answer;
      },
      sleep: (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }),
      now: Date.now,
      changed: () => { if (isHere(mine)) refresh(); },
    });
    mine.stop ||= reason;
    mine.phase = 'ended';
    if (isHere(mine)) {
      refresh();
      ui.moves.querySelector('[data-state=failed]')?.scrollIntoView({ block: 'nearest' });
      ui.cancel.focus();
    } else toast(`${nameOf(mine)}: ${mine.stop} ${doneText(mine.items)}${mine.cordoned ? ' The node stays closed for new pods.' : ''}`, 'warn');
  }

  function open({ name }) {
    const node = store.nodes.get(name);
    if (root.open) return;
    if (!node) return toast(`${name} does not exist any more.`, 'warn');
    // cordoned: it was closed, or the cluster accepted that. closed: the page saw it closed since the drain began. late: pods that came after that
    task = { name, node, action: { kind: 'Node', ns: '', name }, items: [], stays: [], late: 0, readers: 0, cordoned: false, source: ctx.source(), context: nav.get().context, info: ctx.info(), phase: '', stop: '', closed: false, risk: '', openedAt: performance.now() };
    build();
    refresh();
    root.showModal();
    ui.scroll.scrollTop = 0;
    ui.cancel.focus();
    readLocalData(task); // not before it is open
    ticker = setInterval(() => { if (task.phase) refresh(); }, 1000); // the seconds until the next try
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
    clearInterval(ticker);
    if (document.activeElement === document.body) document.getElementById('view').focus({ preventScroll: true });
  });

  function onChange() {
    if (!root.open) return;
    if (nav.get().context !== task.context || ctx.source() !== task.source) root.close(); else refresh();
  }
  const offs = [store.on(onChange), nav.on(onChange)];
  return { open, destroy() { offs.forEach((off) => off()); root.close(); root.remove(); } };
}
