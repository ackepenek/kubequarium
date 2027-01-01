// The menu of a box and of a shelf: one for the page, as ctx.menu. It changes nothing itself.
import { writeLock } from './action-dialog.js';
import { icon } from './icons.js';
import { motionState } from './motion.js';
import { actionsOf, scopeOf } from './panel-views.js';
import { patchChildren } from './patch.js';
import { isOld } from './state.js';
import { draw, el, toast } from './ui.js';

const GROW_MS = 140;
const DOUBLE_CLICK_MS = 300;
const EDGE = 8, GAP = 6; // px to the window, and to the anchor
const MOVED = 8; // px that the anchor may move before the menu closes
export const ICONS = { delete: 'trash', scale: 'scale', restart: 'restart', pause: 'pause', resume: 'play', cordon: 'lock', uncordon: 'unlock', drain: 'up' };
export const isDanger = (verb) => verb === 'delete' || verb === 'drain';

// Where the menu stands. It never covers the anchor if there is room below or above. Pure, tested in test/web/pop-menu.test.js
export function placeOf(anchor, { width, height }, view) {
  const below = view.height - EDGE - (anchor.bottom + GAP), above = anchor.top - GAP - EDGE;
  const up = height > below && above > below, room = Math.max(up ? above : below, 0);
  const left = Math.max(EDGE, Math.min(anchor.left, view.width - width - EDGE));
  return { left, top: up ? null : anchor.bottom + GAP, bottom: up ? view.height - anchor.top + GAP : null, room, from: Math.max(0, Math.min(width, (anchor.left + anchor.right) / 2 - left)) };
}

// The item that a key goes to, or -1. at: the item with the focus, -1 is none.
export function nextItem(key, at, length) {
  const next = { ArrowDown: at + 1, ArrowUp: at < 0 ? length - 1 : at - 1, Home: 0, End: length - 1 }[key];
  return next === undefined || !length ? -1 : (next + length) % length;
}

// Where it stands in the view, without the moves of animations: a box that glides counts where it will be.
// Not in the window: a bar like "old data" pushes the whole view down, and the menu must stay to tell the reason.
function spotOf(node) {
  const view = document.getElementById('view');
  let left = 0, top = 0;
  for (let at = node; at; at = at.offsetParent) { left += at.offsetLeft; top += at.offsetTop; }
  for (let at = view; at; at = at.offsetParent) { left -= at.offsetLeft; top -= at.offsetTop; }
  for (let at = node.parentElement; at; at = at.parentElement) { left -= at.scrollLeft; top -= at.scrollTop; }
  return { left, top };
}

// The items for all of actionsOf, with the locks and reasons of the panel. read() gives the object of now, or null if it is gone.
export function actionItems(ctx, kind, read) {
  const object = read();
  if (!object) return [];
  const old = isOld(ctx.store.status) ? 'This is old data. Changes are off.' : '', locked = writeLock(ctx) !== 'open';
  return actionsOf(kind, object, scopeOf(ctx)).map(({ text, hint, reason, action: { verb } }) => ({
    id: verb, text, hint, icon: ICONS[verb], reason: old || reason, danger: isDanger(verb), locked,
    run() {
      const now = read(), found = now && actionsOf(kind, now, scopeOf(ctx)).find(({ action }) => action.verb === verb);
      if (found) ctx.openAction(found.action);
      else toast(now ? `${object.name} changed in the meantime.` : `${object.name} does not exist any more.`, 'warn');
    },
  }));
}

const itemOf = ({ id, text, hint, icon: sign, reason, danger, locked }) => el('button', {
  class: `pop-menu-item${danger ? ' pop-menu-danger' : ''}`, type: 'button', role: 'menuitem', tabindex: '-1', 'data-key': id, 'aria-disabled': reason ? 'true' : null,
}, el('span', { class: 'pop-menu-icon' }, sign && draw(icon(sign))),
el('span', { class: 'pop-menu-text' }, text, locked && el('span', { class: 'for-readers' }, ', read-only here'), (reason || hint) && el('span', { class: 'pop-menu-reason small muted' }, reason || hint)),
locked && el('span', { class: 'pop-menu-lock muted', title: 'Read-only here' }, draw(icon('lock'))));

// open({ anchor, title, items, onClose }): a second call for the same anchor closes the menu.
// title is a text or elements. title and items can also be functions: they are asked again with new data,
// and the menu closes when items() gives null.
export function createMenu(ctx) {
  let now = null; // { anchor, title, items, list, box, head, body, onClose, openedAt, spot, left, asked }
  const ask = (value) => (typeof value === 'function' ? value() : value);

  // New text can make the menu wider. It goes to the left only as far as it must. If it gets higher, it scrolls inside.
  const sizes = new ResizeObserver(() => {
    const left = now && Math.max(EDGE, innerWidth - now.box.offsetWidth - EDGE);
    if (now && left < now.left) now.box.style.left = `${now.left = left}px`;
  });
  // The page changed, so the anchor may stand somewhere else. It looks once, after the next frame: then the browser has also corrected the scroll.
  const changes = new MutationObserver(() => {
    const mine = now;
    if (!mine || mine.asked) return;
    mine.asked = true;
    requestAnimationFrame(() => requestAnimationFrame(() => { mine.asked = false; if (now === mine) closeIfMoved(); }));
  });
  function closeIfMoved() {
    const { left, top } = spotOf(now.anchor);
    if (Math.hypot(left - now.spot.left, top - now.spot.top) > MOVED) close();
  }

  function fill() {
    now.list = ask(now.items);
    if (!now.list?.length) return false;
    patchChildren(now.head, [el('span', null, ask(now.title))]);
    patchChildren(now.body, now.list.map(itemOf));
    return true;
  }

  function open({ anchor, title, items, onClose }) {
    const same = now?.anchor === anchor;
    close();
    if (same || !anchor.isConnected) return;
    const head = el('div', { class: 'pop-menu-title', id: 'pop-menu-title' });
    const body = el('div', { role: 'menu', 'aria-labelledby': 'pop-menu-title', onclick: onClick });
    const box = el('div', { class: 'menu pop-menu', onmousedown: (event) => event.preventDefault(), oncontextmenu: (event) => event.preventDefault() }, head, body); // the focus stays on its item
    now = { anchor, title, items, onClose, head, body, box, openedAt: performance.now() };
    if (!fill()) { now = null; return; }
    (anchor.closest('dialog') || document.body).append(box); // an open dialog stands above the page
    const { left, top, bottom, room, from } = placeOf(anchor.getBoundingClientRect(), { width: box.offsetWidth, height: box.offsetHeight }, { width: innerWidth, height: innerHeight });
    Object.assign(now, { left, spot: spotOf(anchor) });
    Object.assign(box.style, { left: `${left}px`, ...(bottom === null ? { top: `${top}px` } : { bottom: `${bottom}px` }), maxHeight: `${room}px`, transformOrigin: `${from}px ${bottom === null ? '0' : '100%'}` });
    if (motionState() === 'on') box.animate([{ opacity: 0, transform: 'scale(.8)' }, { opacity: 1, transform: 'none' }], { duration: GROW_MS, easing: 'cubic-bezier(.2,.8,.2,1)' });
    anchor.setAttribute('aria-expanded', 'true');
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onPointer, true);
    document.addEventListener('scroll', onScroll, true);
    addEventListener('resize', close);
    sizes.observe(box);
    changes.observe(document.getElementById('view'), { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden', 'class'] });
    body.firstElementChild.focus({ preventScroll: true });
  }

  function close() {
    if (!now) return;
    const { anchor, box, onClose } = now, { activeElement } = document;
    const mine = box.contains(activeElement) || activeElement === document.body;
    now = null;
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('pointerdown', onPointer, true);
    document.removeEventListener('scroll', onScroll, true);
    removeEventListener('resize', close);
    sizes.disconnect();
    changes.disconnect();
    anchor.setAttribute('aria-expanded', 'false');
    if (mine) anchor.focus({ preventScroll: true });
    box.remove();
    onClose?.();
    // The anchor can be gone already, or go with the change that closed the menu: at once, or after its last move.
    if (mine) queueMicrotask(() => {
      const { activeElement: at } = document;
      if (at === document.body || (at === anchor && anchor.closest('[data-leaving]'))) document.getElementById('view')?.focus({ preventScroll: true });
    });
  }

  function onClick(event) {
    const button = event.target.closest('[role=menuitem]');
    if (!button) return;
    // The second click of a double click can land here.
    if (event.detail > 1 || (event.detail === 1 && performance.now() - now.openedAt < DOUBLE_CLICK_MS)) return;
    const item = now.list.find(({ id }) => id === button.dataset.key);
    if (!item || item.reason) return;
    close();
    item.run();
  }

  function onKey(event) {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.key === 'Enter' && event.repeat) event.preventDefault(); // the key that opened it is still down
    const all = [...now.body.children], next = nextItem(event.key, all.indexOf(document.activeElement), all.length);
    const closes = event.key === 'Escape' || event.key === 'Tab';
    if (next < 0 && !closes) return;
    event.stopPropagation(); // one Esc closes one thing
    event.preventDefault();
    if (closes) close(); else all[next].focus();
  }
  const onPointer = ({ target }) => { if (!now.box.contains(target) && !now.anchor.contains(target)) close(); };
  function onScroll({ target }) { // not the log that runs in the panel
    if (target.contains(now.anchor)) closeIfMoved();
  }

  const offs = [ctx.nav.on(close), ctx.store.on(() => { if (now && !fill()) close(); })];
  return {
    open, close, isOpen: () => Boolean(now),
    destroy() { close(); offs.forEach((off) => off()); },
  };
}
