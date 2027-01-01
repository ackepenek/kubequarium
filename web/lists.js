// Package D: the lists of 4.4. view is workloads, pods, services or events.
// The menu of a row comes from object-menu.js, the selection and its bar from bulk.js.
import { canPick, createPicks } from './bulk.js';
import { draw, el, copy, longName, toast } from './ui.js';
import { foundElsewhere } from './finder.js';
import { icon } from './icons.js';
import { LISTS, longKindLabel, sortObjects } from './lists-columns.js';
import { objectItems } from './object-menu.js';
import { find, matches } from './state.js';
import { dataTime, patchChildren } from './patch.js';
import { usageProblem } from './usage.js';

const STEP = 500; // rows
const TICK_MS = 5000; // for the ages
const PARTS = ['box', 'link', 'act']; // what the arrows left and right go to in a row
const sorts = new Map(); // view -> { key, down }. It lasts until the page is loaded again

const ruleText = (rules) => rules.map(([group, resources]) => `- apiGroups: ["${group}"]\n  resources: [${resources}]\n  verbs: [get, list, watch]`).join('\n');
const sameSel = (a, b) => Boolean(a && b) && a.kind === b.kind && a.ns === b.ns && a.name === b.name;

export function mount(root, ctx, view) {
  const { store, nav } = ctx, list = LISTS[view];
  const rows = new Map(); // id -> { row, link, act, box, sel, object, cells: { key: text } }
  const objects = () => (list.objects ? list.objects(store) : store[list.map]);
  const lead = list.pick ? 1 : 0; // the boxes stand before the columns
  let order = []; // the ids on the screen, from top to bottom
  let limit = STEP, active = '', hover = false, fresh = true, place = ''; // fresh: the next drawing may move rows
  let menuOpen = false, lastPick = ''; // lastPick: where a range starts
  let sort = sorts.get(view) || null;

  const chips = el('div', { class: 'lists-chips', role: 'group', 'aria-label': 'Filter' });
  const headers = list.columns.map((column) => {
    const button = el('button', { onclick: () => sortBy(column.key) },
      el('span', { class: column.hideTitle && 'for-readers' }, column.title), draw(icon('up', 12)));
    return el('th', { class: cellClass(column), role: 'columnheader', scope: 'col', title: column.hideTitle && `Sort by ${column.title.toLowerCase()}` }, button);
  });
  const body = el('tbody', { role: 'rowgroup', onclick: onClick, oncontextmenu: onMenu, onmousedown: noText, onkeydown: onKey, onfocusin: onFocus, onpointerdown: freshLink, onfocusout: () => setTimeout(release) });
  const waiting = el('button', { class: 'button lists-new', hidden: true, onclick: () => { fresh = true; update(); } });
  const picks = list.pick && createPicks(ctx, { noun: view === 'pods' ? 'pod' : 'workload', kindOf: list.pick, read: (id) => objects().get(id), changed: () => { if (frame.isConnected) update(); } });
  const allBox = picks && el('input', { type: 'checkbox', 'aria-label': 'Select all shown rows', title: 'Select all shown rows', onchange: () => picks.set([...rows.keys()], allBox.checked) });
  if (picks) headers.unshift(el('th', { class: 'lists-pick', role: 'columnheader', scope: 'col' }, allBox));
  headers.push(el('th', { class: 'lists-act', role: 'columnheader', scope: 'col' }, el('span', { class: 'for-readers' }, 'Actions')));
  const table = el('table', { role: 'table', 'aria-label': list.title }, el('thead', { role: 'rowgroup' }, el('tr', { role: 'row' }, headers)), body);
  const foot = el('div', { class: 'lists-foot' });
  const box = el('div', {
    class: `lists-box lists-${view}`,
    onpointerenter: ({ pointerType }) => { hover = pointerType === 'mouse'; },
    onpointerleave: () => { hover = false; release(); },
  }, el('div', { class: 'lists-over' }, waiting), table, foot);
  const frame = el('div', { class: 'lists' }, el('div', { class: 'lists-top' }, el('h1', null, list.title), chips), box, picks && picks.bar);
  root.append(frame);

  function cellClass(column) { return `lists-${column.key}${column.number ? ' number' : ''}`; }

  // ---- drawing ----

  function errorOf() {
    const entries = Object.entries(store.status.kinds).filter(([key]) => key.split('/')[0] === list.kind).map(([, entry]) => entry);
    return { error: entries.every((e) => e.error) ? entries[0].error : null, settled: entries.every((e) => e.synced || e.error) };
  }

  function update() {
    const route = nav.get(), env = { store, route, now: dataTime(ctx) };
    const map = objects(), { error, settled } = errorOf();
    const wanted = sortObjects([...map.values()].filter((o) => matches(list.kind, o, route, store, env.now)), list, sort, env);

    // While somebody points at a row or works in the list, no row changes its place.
    const held = !fresh && settled && order.length > 0 && (hover || menuOpen || body.contains(document.activeElement));
    const shown = new Set(order);
    const late = held ? wanted.filter((o) => !shown.has(o.id)).length : 0;
    if (!held) order = wanted.map((o) => o.id);
    fresh = !settled;

    frame.toggleAttribute('data-ns', Boolean(route.ns));
    frame.toggleAttribute('data-usage', Boolean(store.usage && !store.usage.error));
    const ids = order.slice(0, limit);
    picks?.check(ids);
    drawRows(ids, map, env);
    drawAllBox();
    waiting.hidden = !late;
    waiting.textContent = `${late} new ${late === 1 ? 'row' : 'rows'}`;
    drawChips(route, env, settled);
    drawHeaders();
    table.hidden = !order.length;
    patchChildren(foot, footer({ route, error, settled }));
  }

  function drawRows(ids, map, env) {
    const visible = new Set(ids);
    for (const [id, { row }] of rows) if (!visible.has(id)) { row.remove(); rows.delete(id); }
    if (!visible.has(active)) active = ids[0] || '';
    ids.forEach((id, i) => {
      const entry = rows.get(id) || makeRow(id, map.get(id));
      updateRow(entry, map.get(id), env);
      if (body.children[i] !== entry.row) body.insertBefore(entry.row, body.children[i] || null);
    });
  }

  function makeRow(id, object) {
    const sel = list.sel(object);
    const link = el(sel ? 'a' : 'span', { class: 'lists-open', 'data-id': id });
    const row = el('tr', { role: 'row' }, list.columns.map((column) => el('td', { class: cellClass(column), role: 'cell' }, column.key === 'name' && link)));
    const box = picks && el('input', { type: 'checkbox', tabindex: '-1', 'aria-label': `Select ${object.name}` });
    if (box) row.prepend(el('td', { class: 'lists-pick', role: 'cell' }, box));
    const act = sel && el('button', { class: 'button', type: 'button', tabindex: '-1', 'aria-haspopup': 'menu', 'aria-label': `Actions of ${object.name}`, title: `Actions of ${object.name}` }, el('span', null, 'Actions'), draw(icon('chevron')));
    row.append(el('td', { class: 'lists-act', role: 'cell' }, act, act && el('span', { class: 'muted small', hidden: true }, 'Gone')));
    if (sel) link.setAttribute('aria-keyshortcuts', picks ? 'M Space' : 'M');
    const entry = { row, link, act, box, sel, object, cells: {} };
    rows.set(id, entry);
    return entry;
  }

  function updateRow(entry, object, env) {
    entry.row.classList.toggle('lists-gone', !object); // it went away while the list stands still
    entry.object = object || entry.object;
    list.columns.forEach((column, i) => {
      const text = String((column.text || column.value)(entry.object, env));
      if (entry.cells[column.key] === text) return;
      entry.cells[column.key] = text;
      if (column.key === 'name') drawName(entry);
      else patchChildren(entry.row.children[i + lead], [column.cell ? column.cell(entry.object, env) : el('span', { title: text }, text)]);
    });
    const href = entry.sel ? nav.href(target(entry)) : null;
    if (href && entry.link.getAttribute('href') !== href) entry.link.href = href;
    entry.link.tabIndex = entry.link.dataset.id === active ? 0 : -1;
    if (entry.act) {
      entry.act.hidden = !object || !find(entry.sel, store); // an event can be older than its object
      entry.act.nextSibling.hidden = !entry.act.hidden;
    }
    if (entry.box) drawBox(entry, object);
    const chosen = sameSel(entry.sel, env.route.sel);
    entry.row.toggleAttribute('data-chosen', chosen);
    if (chosen) entry.link.setAttribute('aria-current', 'true'); else entry.link.removeAttribute('aria-current');
  }

  function drawBox({ row, box, link }, object) {
    const on = picks.has(link.dataset.id);
    box.disabled = !object || !canPick(list.pick(object), object);
    box.title = box.disabled && object ? `A ${object.kind} has no action for many` : '';
    box.checked = on;
    row.toggleAttribute('data-picked', on);
  }

  function drawAllBox() {
    if (!picks) return;
    const state = picks.headState();
    allBox.checked = state === 'all';
    allBox.indeterminate = state === 'some';
    frame.toggleAttribute('data-picks', picks.size() > 0);
  }

  function drawName({ link, object }) {
    link.replaceChildren(...(view === 'events'
      ? [longKindLabel(object.kind, object.name)]
      : [el('span', { class: 'lists-prefix muted' }, `${object.ns} /`), longName(object.name)]));
  }

  function drawChips(route, env, settled) {
    patchChildren(chips, list.filters.map(([filter, text]) => {
      const count = [...objects().values()].filter((o) => matches(list.kind, o, { ...route, filter }, store, env.now)).length;
      if (!count && filter !== route.filter && list.filters.length > 4 && filter !== 'problems') return null; // a kind that this cluster does not have
      return el('button', { class: 'lists-chip', 'data-key': `f-${filter}`, 'aria-pressed': String(route.filter === filter), onclick: () => nav.go({ filter }) },
        text, (count > 0 || settled) && el('span', { class: 'number muted' }, String(count)));
    }));
  }

  function drawHeaders() {
    list.columns.forEach(({ key }, i) => {
      const direction = sort?.key === key ? (sort.down ? 'descending' : 'ascending') : 'none';
      headers[i + lead].setAttribute('aria-sort', direction);
    });
  }

  function footer({ route, error, settled }) {
    const { noun } = list;
    if (order.length > limit) {
      return [el('button', { class: 'button', 'data-key': 'more', onclick: () => { limit += STEP; update(); } }, `Show ${Math.min(STEP, order.length - limit)} more`),
        el('span', { class: 'muted number', 'data-key': 'of' }, `${limit} of ${order.length} ${noun}`)];
    }
    const why = view === 'pods' && settled && usageProblem(store);
    if (order.length && why) return [el('p', { class: 'muted small', 'data-key': 'usage' }, why)];
    if (order.length) return [!settled && el('p', { class: 'muted', 'data-key': 'reading' }, 'Reading...')];
    if (error) return [forbidden(error)];
    if (!settled) return [el('div', { class: 'lists-gray', 'data-key': 'gray', 'aria-label': 'Reading', role: 'img' }, Array.from({ length: 6 }, () => el('div', { class: 'gray-row' })))];
    if (route.q || route.filter) {
      return [el('div', { class: 'lists-empty', 'data-key': 'nothing' }, el('p', null, 'Nothing matches.'), route.q && foundElsewhere(ctx, view, route.q),
        el('button', { class: 'button', onclick: () => { nav.go({ q: '', filter: '' }); } }, 'Clear filters'))];
    }
    return [el('div', { class: 'lists-empty', 'data-key': `empty-${route.ns}` }, el('p', null, `No ${noun} in ${route.ns || 'this cluster'}.`))];
  }

  function forbidden({ code, text }) {
    if (code !== 'forbidden') {
      return el('div', { class: 'lists-empty', 'data-key': `error-${text}` }, el('p', null, `The ${list.noun} could not be read.`), el('p', { class: 'muted' }, text));
    }
    const rule = ruleText(list.rules);
    return el('div', { class: 'lists-empty', 'data-key': 'forbidden' },
      el('p', { class: 'lists-lead' }, `You may not read ${list.noun} in this cluster.`),
      el('p', { class: 'muted' }, 'The other views still work. An admin can add this rule to your ClusterRole:'),
      el('pre', null, rule),
      el('button', { class: 'button', onclick: async () => { const done = await copy(rule); toast(done ? 'Copied the rule' : 'Could not copy. Select the text instead.', done ? 'fine' : 'warn'); } }, draw(icon('copy')), 'Copy rule'));
  }

  // ---- what the user does ----

  const target = ({ sel }) => ({ sel, ...(list.tab && { tab: list.tab }) });

  function sortBy(key) {
    sort = { key, down: sort?.key === key && !sort.down };
    sorts.set(view, sort);
    fresh = true;
    update();
  }

  function onClick(event) {
    const at = entryAt(event.target), act = event.target.closest('.lists-act button');
    if (at && event.target.closest('.lists-pick')) return pick(at, event.shiftKey);
    if (at && act) return event.detail < 2 && openMenu(at, act);
    if (event.ctrlKey || event.metaKey || event.shiftKey) return; // the browser opens a new tab
    const inner = event.target.closest('[data-sel]'), entry = entryAt(event.target);
    if (!entry || (event.detail && String(getSelection()))) return; // the end of selecting text is no click
    event.preventDefault();
    if (inner) nav.go({ sel: JSON.parse(inner.dataset.sel) });
    else if (entry.sel) { activate(entry); entry.link.focus({ preventScroll: true }); nav.go(target(entry)); }
  }

  // With range: all rows from the last one to this one get the same.
  function pick(entry, range) {
    const { id } = entry.link.dataset, ids = order.slice(0, limit);
    if (entry.box.disabled) return;
    const from = range ? ids.indexOf(lastPick) : -1, to = ids.indexOf(id);
    const some = from < 0 ? [id] : ids.slice(Math.min(from, to), Math.max(from, to) + 1);
    lastPick = id;
    activate(entry);
    picks.set(some, !picks.has(id));
  }
  // A range is no selected text.
  function noText(event) {
    if (event.shiftKey && event.target.closest('.lists-pick')) event.preventDefault();
  }

  function openMenu(entry, anchor) {
    activate(entry);
    ctx.menu.open({ anchor, title: entry.object.name, items: objectItems(ctx, entry.sel), onClose: () => { menuOpen = false; setTimeout(release); } });
    menuOpen = ctx.menu.isOpen();
  }
  // The right button, the menu key and "m". The menu stands at the end of the row that is nearer.
  function onMenu(event) {
    const entry = entryAt(event.target);
    if (!entry?.act || entry.act.hidden || (event.button === 2 && String(getSelection()))) return; // somebody wants to copy
    event.preventDefault();
    const { left, width } = entry.row.getBoundingClientRect(), right = event.button === 2 && event.clientX > left + width / 2;
    openMenu(entry, right || event.target.closest('.lists-act') ? entry.act : entry.link);
  }

  // The address of a link holds the search and the filter, so it is made when somebody uses it.
  function freshLink({ target: node }) {
    const inner = node.closest('[data-sel]');
    if (inner) inner.href = nav.href({ sel: JSON.parse(inner.dataset.sel) });
  }
  const entryAt = (node) => rows.get(node.closest('tr')?.querySelector('.lists-open').dataset.id);

  function onFocus({ target: node }) {
    const entry = entryAt(node);
    if (entry) activate(entry);
  }
  function activate({ link }) {
    const before = rows.get(active);
    if (before) before.link.tabIndex = -1;
    active = link.dataset.id;
    link.tabIndex = 0;
  }

  function onKey(event) {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    const entry = entryAt(event.target), last = body.rows.length - 1;
    if (!entry) return;
    if (event.key === ' ' && event.target === entry.link && picks) { event.preventDefault(); pick(entry, event.shiftKey); return; }
    if (event.key === 'Escape' && picks?.size() && !nav.get().sel) { event.preventDefault(); picks.clear(); return; }
    const { row } = entry, part = PARTS.find((name) => entry[name] === event.target);
    const side = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (side) {
      const parts = PARTS.filter((name) => entry[name] && !entry[name].hidden && !entry[name].disabled);
      entry[parts[parts.indexOf(part) + side]]?.focus();
      event.preventDefault();
      return;
    }
    const at = row.sectionRowIndex;
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: last, PageDown: Math.min(last, at + 10), PageUp: Math.max(0, at - 10) }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    const next = body.rows[to] && entryAt(body.rows[to]);
    if (!next) return;
    const same = next[part];
    (same && !same.hidden && !same.disabled ? same : next.link).focus(); // it stays in its column
    if (nav.get().sel && next.sel) nav.go(target(next)); // an open panel follows
  }

  // The list stood still. Now it may put its rows in order.
  function release() {
    if (frame.isConnected && !hover && !body.contains(document.activeElement)) update();
  }

  const offStore = store.on(update);
  const offNav = nav.on((route) => {
    const next = JSON.stringify([route.ns, route.q, route.filter]);
    if (next !== place) { fresh = true; limit = STEP; }
    place = next;
    update();
  });
  const ticker = setInterval(update, TICK_MS);
  place = JSON.stringify([nav.get().ns, nav.get().q, nav.get().filter]);
  update();

  return {
    focusFirst() {
      const first = body.rows[0] && entryAt(body.rows[0]);
      first?.link.focus();
      return Boolean(first);
    },
    destroy() {
      offStore(); offNav(); clearInterval(ticker);
      picks?.destroy();
      frame.remove();
    },
  };
}
