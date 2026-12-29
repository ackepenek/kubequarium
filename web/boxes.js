// The pod boxes that ships and shelves share: which ones stand where, their changes, tooltip, menu, click and keys.
import { HISTORY_KINDS } from './history.js';
import { actionItems } from './pop-menu.js';
import { crane, wave } from './scene-art.js';
import { createStage, dangle, glide, motionState, onMotion } from './motion.js';
import { isProblem, podState, stateText, workloadOf } from './state.js';
import { count, draw, el, stateLabel } from './ui.js';
import { cpuText, fullest, memOfLimit, memText, NEAR, totalOf } from './usage.js';

const TIP_MS = 300;
const NEW_MS = 2000; // how long a new box has a ring when nothing may move
let asked = null; // the key of the pod with the open menu: there is one menu for the page

export const keyOf = (pod) => pod.uid || pod.id; // a pod of a StatefulSet comes back with the same name
const mark = (node, on) => { if (on) node.setAttribute('aria-current', 'true'); else node.removeAttribute('aria-current'); };
export function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

// Puts the elements in this order at the start of the parent. Something with data-leaving is on its way out and keeps its place.
// An element that stands right is not touched: it would lose the focus.
export function putInOrder(parent, elements) {
  let next = parent.firstElementChild;
  for (const element of elements) {
    while (next?.hasAttribute('data-leaving')) next = next.nextElementSibling;
    if (element === next) next = next.nextElementSibling; else parent.insertBefore(element, next);
  }
}

// Builds a message only when it is another one, so a button in it keeps the focus.
export function showMessage(place, key, build) {
  if (place.dataset.key === key) return;
  place.dataset.key = key;
  place.replaceChildren(...build());
}

// ---- which boxes stand where. Pure, tested in test/web/scene.test.js ----

// The pods to draw, in the order of `pods`: at most `limit`, problems first. A pod that is drawn stays drawn,
// so a change of its state moves no other box. Of the finished ones only the newest `finished` start to be drawn.
// keep: the key of a pod that stays in any case.
export function choose(pods, stateOf, drawn, limit, { finished = Infinity, first = () => true, keep = asked } = {}) {
  const done = pods.filter((pod) => stateOf(pod) === 'done');
  const old = new Set(done.slice(0, Math.max(0, done.length - finished)));
  const open = pods.filter((pod) => !old.has(pod) || drawn.has(keyOf(pod)));
  if (open.length <= limit) return open;
  const rank = (pod) => (keyOf(pod) === keep ? -1 : first(pod) ? 0 : 3) + (isProblem(stateOf(pod)) ? 0 : drawn.has(keyOf(pod)) ? 1 : 2);
  const chosen = new Set([...open].sort((a, b) => rank(a) - rank(b)).slice(0, limit));
  return open.filter((pod) => chosen.has(pod));
}

// The order in a row. Known boxes keep their place, new ones come last.
// `existing` are the keys of all pods: a pod that is not drawn any more gives its place to a new one.
export function arrange(before, chosen, existing) {
  const wanted = new Map(chosen.map((pod) => [keyOf(pod), pod])), known = new Set(before);
  const fresh = chosen.filter((pod) => !known.has(keyOf(pod)));
  const kept = before.map((key) => wanted.get(key) || (existing.has(key) ? fresh.shift() : null)).filter(Boolean);
  return [...kept, ...fresh];
}

// ---- the menu of a box ----

const toPod = ({ ns, name }, tab) => ({ sel: { kind: 'pod', ns, name }, ...(tab && { tab }) });

// read() gives the pod of now, or null if it is gone: then there is no menu.
export function boxItems(ctx, read) {
  const { store, nav } = ctx, pod = read();
  if (!pod) return null;
  const { kind, ns, name, workload } = workloadOf(pod, store);
  return [
    { id: 'details', text: 'Details', icon: 'details', run: () => nav.go(toPod(pod, 'summary')) },
    { id: 'logs', text: 'Logs', icon: 'logs', run: () => nav.go(toPod(pod, 'logs')) },
    workload && HISTORY_KINDS.includes(kind) && { id: 'history', text: `History of ${name}`, icon: 'history', run: () => nav.go({ sel: { kind: kind.toLowerCase(), ns, name }, tab: 'history' }) },
    ...actionItems(ctx, 'Pod', read),
  ].filter(Boolean);
}

// ---- the boxes of one view ----

// A row of boxes: a place on a shelf, or the deck of a ship. closed() is called after boxes went away.
export const createRow = (stack, { closed = () => {} } = {}) => ({ stack, closed, boxes: new Map(), leaving: new Set(), gone: [] });

export function createBoxes(root, ctx) {
  const { store, nav } = ctx, stage = createStage(), owners = new WeakMap(); // button -> { row, box }
  let changes = [], tip = null, tipTimer = null;
  let menuOf = null, clicked = null; // the button with the open menu, and the one of the last click

  const isSelected = ({ ns, name }) => {
    const { sel } = nav.get();
    return sel?.kind === 'pod' && sel.ns === ns && sel.name === name;
  };
  const buttons = (row) => [...row.boxes.values()].filter((box) => !box.still).map((box) => box.slot).sort((a, b) => (a.compareDocumentPosition(b) & 4 ? -1 : 1));

  function create(row, pod, state, size) {
    const slot = el('button', { class: 'boxes-pod', type: 'button', tabindex: -1, 'aria-keyshortcuts': 'M' }); // no aria-haspopup: Enter opens the details
    const box = { slot, state, size, pod, still: false };
    owners.set(slot, { row, box });
    stage.add(box);
    return box;
  }

  // Steps of 10 percent, so that few boxes change at once.
  function fillUp(box, share) {
    const full = Math.min(10, Math.round(share * 10)) / 10, near = share >= NEAR;
    if (box.full !== full) box.slot.style.setProperty('--full', full);
    if (box.near !== near) box.slot.toggleAttribute('data-near', near);
    Object.assign(box, { full, near });
  }

  function describe(box, pod, now) {
    box.pod = pod;
    fillUp(box, fullest(pod, store)?.share ?? 0);
    const name = `${pod.name}, ${stateText(pod, now, store)}${box.near ? ', close to its memory limit' : ''}`;
    if (box.slot.getAttribute('aria-label') !== name) box.slot.setAttribute('aria-label', name);
    mark(box.slot, isSelected(pod));
    if (tip?.slot === box.slot) showTip(box.slot);
  }

  // Gone from the cluster, or on its way to a node: not only filtered out.
  const isGone = (pod) => {
    const now = store.pods.get(pod.id);
    return !now || keyOf(now) !== keyOf(pod) || now.node !== pod.node;
  };

  function takeAway(row, key, box, live) {
    row.boxes.delete(key);
    if (tip?.slot === box.slot) hideTip();
    if (!live || !isGone(box.pod)) return remove(box);
    row.leaving.add(box);
    box.slot.setAttribute('aria-hidden', 'true');
    box.slot.setAttribute('data-leaving', '');
    box.slot.tabIndex = -1;
    changes.push({ box, from: box.state, to: null, group: row, done: () => close(row, box) });
  }
  function remove(box) {
    if (menuOf === box.slot) ctx.menu.close();
    stage.remove(box);
    box.slot.remove();
  }

  // Boxes that went up in the same moment leave one gap, so the others glide only once.
  function close(row, box) {
    if (!row.gone.length) queueMicrotask(() => {
      const gone = row.gone.splice(0);
      glide([...row.boxes.values()].map((other) => other.slot), () => gone.forEach(remove));
      gone.forEach((other) => row.leaving.delete(other));
      row.closed();
    });
    row.gone.push(box);
  }

  // Puts the pods into the row, in this order. live: changes may be shown with a move.
  // still(pod): the box is only there for the picture, it is pale and has no tab stop.
  function fill(row, pods, { size, live, now, stateOf, still = () => false }) {
    const keys = new Set(pods.map(keyOf)), owner = menuOf && owners.get(menuOf);
    if (owner?.row === row && !keys.has(keyOf(owner.box.pod))) ctx.menu.close(); // first, so that the focus is back on the box
    const focused = row.stack.contains(document.activeElement) ? document.activeElement : null;
    const place = focused ? buttons(row).indexOf(focused) : -1;
    for (const [key, box] of row.boxes) if (!keys.has(key)) takeAway(row, key, box, live);

    for (const pod of pods) {
      const key = keyOf(pod), state = stateOf(pod), known = row.boxes.get(key), box = known || create(row, pod, state, size);
      const from = known ? box.state : null, again = known && pod.restarts > box.pod.restarts && ['crash', 'oom'].includes(state);
      row.boxes.set(key, box);
      box.still = still(pod);
      box.slot.classList.toggle('boxes-pale', box.still);
      if (!known || state !== from || size !== box.size || again) {
        const moves = live && (state !== from || again);
        if (size !== box.size) box.slot.replaceChildren(); // an empty slot takes the new size
        Object.assign(box, { state, size });
        changes.push({ box, from, to: state, group: row, quiet: !moves });
        if (moves && !known && motionState() !== 'on') ring(box.slot);
      }
      describe(box, pod, now);
    }
    putInOrder(row.stack, pods.map((pod) => row.boxes.get(keyOf(pod)).slot));
    const lost = focused && (!focused.isConnected || focused.hasAttribute('aria-hidden'));
    setTabStop(row, lost ? place : -1);
  }

  function ring(slot) {
    slot.classList.add('boxes-new');
    setTimeout(() => slot.classList.remove('boxes-new'), NEW_MS);
  }

  // One tab stop for each row. If the box with the focus went away, the next one gets the focus.
  function setTabStop(row, lostPlace) {
    const list = buttons(row);
    for (const { slot, still } of row.boxes.values()) if (still) slot.tabIndex = -1;
    if (!list.length) return;
    const current = lostPlace >= 0 ? list[Math.min(lostPlace, list.length - 1)] : list.find((slot) => slot.tabIndex === 0) || list[0];
    for (const slot of list) slot.tabIndex = slot === current ? 0 : -1;
    if (lostPlace >= 0) current.focus({ preventScroll: true });
  }


  // ---- tooltip, menu, click and keys, one listener for all boxes ----

  const boxAt = ({ target }) => target.closest?.('.boxes-pod:not([aria-hidden])');
  function showTip(slot) {
    const { pod, near } = owners.get(slot).box, most = fullest(pod, store), total = totalOf(pod, store);
    const content = [
      el('strong', null, pod.name), stateLabel(pod, store, ctx.now()),
      pod.restarts > 0 && el('span', { class: 'muted' }, count(pod.restarts, 'restart')),
      total && el('span', { class: near ? 'tone-warn' : 'muted' }, `Memory ${most ? memOfLimit(most) : memText(total.memMi)}`),
      total && el('span', { class: 'muted' }, cpuText(total.cpuM)),
      el('span', { class: 'muted' }, pod.node ? `on ${pod.node}` : 'on no node yet'),
    ].filter(Boolean);
    if (!tip) root.append((tip = { box: el('div', { class: 'boxes-tip small', id: 'boxes-tip', role: 'tooltip' }) }).box);
    tip.slot?.removeAttribute('aria-describedby');
    tip.slot = slot;
    slot.setAttribute('aria-describedby', 'boxes-tip');
    tip.box.replaceChildren(...content);
    const at = slot.getBoundingClientRect(), { offsetWidth: width, offsetHeight: height } = tip.box;
    const left = Math.max(8, Math.min(at.left + at.width / 2 - width / 2, innerWidth - width - 8));
    const top = at.top - height - 8 < 8 ? at.bottom + 8 : at.top - height - 8;
    Object.assign(tip.box.style, { left: `${left}px`, top: `${top}px` });
  }
  function hideTip() {
    clearTimeout(tipTimer);
    tip?.slot.removeAttribute('aria-describedby');
    tip?.box.remove();
    tip = null;
  }
  function planTip(event) {
    const slot = boxAt(event);
    if (!slot || slot === tip?.slot || ctx.menu.isOpen()) return;
    hideTip();
    if (event.type === 'pointerover') stage.greet(owners.get(slot).box);
    tipTimer = setTimeout(() => { if (slot.isConnected) showTip(slot); }, TIP_MS);
  }

  function onKey(event) {
    if (event.key === 'Escape') hideTip();
    const slot = boxAt(event);
    const stop = slot || event.target.closest?.('.boxes-stop'); // a row above the shelves
    if (!stop || event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const stops = [...root.querySelectorAll('.boxes-stop, .boxes-pod[tabindex="0"]')], next = stops[stops.indexOf(stop) + (event.key === 'ArrowDown' ? 1 : -1)];
      event.preventDefault();
      next?.focus();
      return;
    }
    if (!slot) return;
    const list = buttons(owners.get(slot).row), at = list.indexOf(slot);
    const next = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: list.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    if (!list[next]) return;
    slot.tabIndex = -1;
    list[next].tabIndex = 0;
    list[next].focus();
  }
  function openMenu(slot) {
    const { pod } = owners.get(slot).box;
    const read = () => { const now = store.pods.get(pod.id); return now && keyOf(now) === keyOf(pod) ? now : null; }; // a new pod with the same name is another one
    const title = () => { const now = read() || pod; return [el('strong', null, now.name), ' ', stateLabel(now, store, ctx.now())]; };
    hideTip();
    ctx.menu.open({ anchor: slot, title, items: () => boxItems(ctx, read), onClose: () => { menuOf = asked = null; } });
    if (ctx.menu.isOpen()) { menuOf = slot; asked = keyOf(pod); }
  }
  // One click: the menu. The second click of a double click, and Enter (a click without a pointer, its detail is 0): the details.
  function onClick(event) {
    const slot = boxAt(event), again = event.detail > 1;
    if (!again) clicked = slot;
    if (!slot || slot !== clicked) return; // the page moved between two fast clicks, and another box is under the pointer
    if (event.detail && !again) return openMenu(slot);
    hideTip();
    ctx.menu.close();
    nav.go(toPod(owners.get(slot).box.pod));
  }
  // The right button, the menu key, a long press, and "m" of help.js.
  function onMenu(event) {
    const slot = boxAt(event);
    if (!slot) return;
    event.preventDefault();
    if (slot !== menuOf) openMenu(slot);
  }

  const listeners = { pointerover: planTip, pointerout: hideTip, focusin: (event) => { if (boxAt(event)?.matches(':focus-visible')) planTip(event); }, focusout: hideTip, keydown: onKey, click: onClick, contextmenu: onMenu };
  for (const [name, fn] of Object.entries(listeners)) root.addEventListener(name, fn);
  root.parentElement.addEventListener('scroll', hideTip);

  // The panel makes the view narrower, and the chosen box gets another place. It must stay in sight.
  let width = 0;
  const resized = new ResizeObserver(() => {
    if (width && width !== root.clientWidth) root.querySelector('.boxes-pod[aria-current]')?.scrollIntoView({ block: 'nearest' });
    width = root.clientWidth;
  });
  resized.observe(root);

  return {
    stage, fill,
    // Shows all changes since the last call together, so that the limits of 6.4 count for the whole view.
    show() {
      const list = changes;
      changes = [];
      stage.change(list);
    },
    cheer: (row) => stage.cheer(buttons(row).map((slot) => owners.get(slot).box)),
    select(rows) {
      for (const { boxes } of rows) for (const { slot, pod } of boxes.values()) mark(slot, isSelected(pod));
    },
    // Takes a whole row out of the page. Boxes that still go up do so first.
    drop({ boxes, leaving }) {
      for (const box of [...boxes.values(), ...leaving]) remove(box);
    },
    destroy() {
      hideTip();
      if (menuOf) ctx.menu.close();
      resized.disconnect();
      stage.destroy();
      for (const [name, fn] of Object.entries(listeners)) root.removeEventListener(name, fn);
      root.parentElement.removeEventListener('scroll', hideTip);
    },
  };
}

// The first box of the view, in the order of the page.
export function focusFirstBox(root) {
  const first = root.querySelector('.boxes-pod:not([aria-hidden], .boxes-pale)');
  first?.focus();
  return Boolean(first);
}

// ---- what both views need to know about the data ----

// Tells if pod changes are news. Data that comes with a connection is not: see `syncs` in 9.4.
export function createNews(store) {
  let syncs = 0;
  return () => {
    const { pod } = store.status.kinds, live = pod.synced && pod.syncs === syncs;
    if (pod.synced) syncs = pod.syncs;
    return live;
  };
}

// Another namespace, search or filter: everything is drawn anew. A selection changes only a ring.
export const isOtherPick = (a, b) => a.ns !== b.ns || a.q !== b.q || a.filter !== b.filter;

// The harbour stands only where there is nothing else to see: before the first data, and when there are no pods.
// While the data is read, the load of the crane swings.
export function createWaiting() {
  const drawing = draw(crane()), text = el('div', { class: 'boxes-waiting-text' });
  const root = el('div', { class: 'boxes-waiting', hidden: true }, drawing, el('div', { class: 'water boxes-sea' }, draw(wave())), text);
  let move = null, reading = false;
  const swing = () => {
    move?.cancel();
    move = root.hidden || !reading ? null : dangle(drawing);
  };
  const destroy = onMotion(swing);
  return {
    root, text, destroy,
    show(on, isReading = on) {
      if (root.hidden !== on && reading === isReading) return;
      root.hidden = !on;
      reading = isReading;
      swing();
    },
  };
}

export const nothingMatches = ({ nav }) => {
  const { q, ns } = nav.get();
  return q
    ? [el('p', null, `Nothing matches '${q}'.`), el('button', { class: 'button', type: 'button', onclick: () => nav.go({ q: '' }) }, 'Clear search')]
    : [el('p', null, ns ? `No pods in ${ns}.` : 'No pods in this cluster.')];
};
