// Finds any object, view or action by its name: Ctrl+K from everywhere. The search of a view stays in the top bar.
// The first part is pure and tested in test/web/finder.test.js. It searches only when the user types.
import { figure } from './figure.js';
import { icon } from './icons.js';
import { kindIcon, viewIcon } from './kind-icons.js';
import { eventGroups, podsText, servicePods } from './lists-columns.js';
import { VIEW_NAMES } from './nav.js';
import { objectItems } from './object-menu.js';
import { dataTime, patchChildren } from './patch.js';
import { find, isProblem, matches, nodeState, podsOf, podState, STATES, stateText, workloadOf, worst } from './state.js';
import { count, draw, el, toast } from './ui.js';
import { hostText, isIngressBroken } from './ways.js';

const MOST = 50; // rows
const MOST_PROBLEMS = 10; // before the user types
const ORDER = ['view', 'workload', 'service', 'ingress', 'node', 'namespace', 'pod'];
// The words of the user for the items of the menu of an object, see object-menu.js
const VERBS = { restart: ['restart'], scale: ['scale'], pause: ['pause'], resume: ['resume'], delete: ['delete', 'remove'], logs: ['logs'], history: ['history', 'rollback', 'undo'] };

export const wordsOf = (text) => text.toLowerCase().split(/[\s/]+/).filter(Boolean);

// The actions that a word means. Three letters are enough: "res" is restart and resume.
export const verbsOf = (word) => (word.length < 3 ? [] : Object.keys(VERBS).filter((id) => VERBS[id].some((verb) => verb.startsWith(word))));

// 0 exact, 1 start, 2 middle, 3 only in the namespace, the kind or the state, -1 not found. more() gives these other texts.
export function rankOf(name, words, more = () => '') {
  const text = name.toLowerCase();
  let other = null, best = words.length ? 3 : 2;
  for (const word of words) {
    if (text.includes(word)) best = Math.min(best, text === word ? 0 : text.startsWith(word) ? 1 : 2);
    else if (!(other ??= more().toLowerCase()).includes(word)) return -1;
  }
  return best;
}

const selOf = (kind, ns, name) => ({ kind: kind.toLowerCase(), ns, name });
const entry = (type, kind, ns, name, object) => ({ key: `${type} ${kind}/${ns}/${name}`, type, kind, ns, name, object, sel: object && selOf(kind, ns, name) });

function* entriesOf(store) {
  for (const [view, name] of Object.entries(VIEW_NAMES)) yield { ...entry('view', 'View', '', name), view };
  for (const o of store.workloads.values()) yield entry('workload', o.kind, o.ns, o.name, o);
  for (const o of store.services.values()) yield entry('service', 'Service', o.ns, o.name, o);
  for (const o of store.ingresses.values()) yield entry('ingress', 'Ingress', o.ns, o.name, o);
  for (const o of store.nodes.values()) yield entry('node', 'Node', '', o.name, o);
  for (const name of store.namespaces.keys()) yield entry('namespace', 'Namespace', '', name);
  for (const o of store.pods.values()) yield entry('pod', 'Pod', o.ns, o.name, o);
}

// The state in words, and its tone: { text, tone, state }
export function stateOf({ type, object }, store, now) {
  if (type === 'pod') {
    const state = podState(object, now, store);
    return { state, tone: STATES[state].tone, text: stateText(object, now, store) };
  }
  if (type === 'workload') {
    const state = worst(podsOf(object.id, store).map((pod) => podState(pod, now, store)));
    return state && isProblem(state) ? { state, tone: STATES[state].tone, text: STATES[state].label } : podsText(object, { store, now });
  }
  if (type === 'service') {
    const { text, tone } = servicePods(object, store);
    return { text: text === 'None' ? 'No pods' : text, tone };
  }
  if (type === 'ingress') return isIngressBroken(object, store) ? { text: 'Broken way', tone: 'warn' } : { text: hostText(object.rules[0] || { host: '' }), tone: 'calm' };
  return type === 'node' ? nodeState(object) : { text: '', tone: '' };
}
const needsHelp = (found, store, now) => ['warn', 'bad'].includes(stateOf(found, store, now).tone);

const compareNames = new Intl.Collator('en', { numeric: true }).compare;
const inOrder = (a, b) => a.rank - b.rank || b.problem - a.problem || ORDER.indexOf(a.type) - ORDER.indexOf(b.type) || compareNames(a.name, b.name) || compareNames(a.ns, b.ns);

function ranked(store, words, now) {
  const found = [];
  for (const one of entriesOf(store)) {
    const rank = rankOf(one.name, words, () => `${one.ns}\n${one.kind}\n${one.type === 'service' ? '' : one.type === 'ingress' ? one.object.rules.map(({ host }) => host).join(' ') : stateOf(one, store, now).text}`);
    if (rank >= 0) found.push({ ...one, rank, problem: (one.type !== 'service' || words.length > 0) && needsHelp(one, store, now) }); // a service must look at all pods
  }
  return found.sort(inOrder);
}

// One row for each action that the words name, for example "Restart web".
// itemsOf(sel) gives a function for the items of the menu. It is kept, because it knows the uid of now.
function actionRows(objects, verbs, itemsOf) {
  const rows = [];
  for (const one of objects) {
    if (rows.length >= MOST) break;
    if (!one.sel) continue;
    const items = itemsOf(one.sel);
    for (const item of items() || []) {
      if (!verbs.includes(item.id) || (one.type === 'pod' && item.id === 'history')) continue; // the workload has the history
      rows.push({ ...one, key: `${item.id} ${one.key}`, type: 'action', on: one.type, verb: item.id, items });
    }
  }
  return rows;
}

// Before the user types: what needs help, and the views. A pod counts with its workload.
function firstRows(store, now) {
  const all = ranked(store, [], now);
  const urgency = (one) => (one.type === 'node' ? 0 : 2) + (stateOf(one, store, now).tone === 'bad' ? 0 : 1); // a lost node explains lost pods
  // As in the overview: pods that are lost with a node count with the node.
  const isBad = (pod) => store.nodes.get(pod.node)?.ready !== false && isProblem(podState(pod, now, store));
  const counts = { node: () => true, workload: ({ id }) => podsOf(id, store).some(isBad), pod: (pod) => !workloadOf(pod, store).workload && isBad(pod) };
  const problems = all.filter(({ type, problem, object }) => problem && counts[type]?.(object))
    .map((one) => ({ one, urgency: urgency(one) })).sort((a, b) => a.urgency - b.urgency).map(({ one }) => one);
  const views = all.filter(({ type }) => type === 'view').sort((a, b) => Object.keys(VIEW_NAMES).indexOf(a.view) - Object.keys(VIEW_NAMES).indexOf(b.view));
  const start = (rows, head) => rows.map((row, i) => (i ? row : { ...row, head }));
  return [...start(problems.slice(0, MOST_PROBLEMS), problems.length > MOST_PROBLEMS ? `Needs help, ${MOST_PROBLEMS} of ${problems.length}` : 'Needs help'),...start(views, 'Go to')];
}

// { rows, total }. Objects whose name starts with the action word itself ("log-agent") come first, then the actions, then the rest.
export function search(store, text, now, itemsOf) {
  const words = wordsOf(text);
  if (!words.length) { const rows = firstRows(store, now); return { rows, total: rows.length }; }
  const at = words.findIndex((word) => verbsOf(word).length), all = ranked(store, words, now);
  const events = [...eventGroups(store).values()].filter((event) => matches('event', event, { ns: '', q: words.join(' '), filter: '' }, store, now)).length;
  const last = events ? [{ ...entry('events', 'Event', '', count(events, 'event')), q: words.join(' ') }] : [];
  if (at < 0) return cut([...all, ...last]);

  const rest = words.filter((_, i) => i !== at), named = rest.length ? ranked(store, rest, now) : ranked(store, [], now).filter(({ sel }) => sel);
  const first = all.filter(({ name }) => name.toLowerCase().startsWith(words[at])), actions = actionRows(named, verbsOf(words[at]), itemsOf);
  const known = new Set(first.map(({ key }) => key));
  const others = [...all, ...(rest.length ? named : [])].filter(({ key }) => !known.has(key) && known.add(key));
  return cut(rest.length ? [...first, ...actions, ...others, ...last] : [...first, ...others, ...actions, ...last]);
}
const cut = (rows) => ({ rows: rows.slice(0, MOST), total: rows.length });

// ---- the words of an empty view ----

const LISTED = { workloads: 'workload', pods: 'pod', services: 'service', nodes: 'node', events: 'event', map: 'ingress' };

// The other views that find the text in the chosen namespace: [{ view, count }]
export function elsewhere(store, { ns }, view, q, now) {
  if (!q.trim()) return [];
  return Object.entries(LISTED).filter(([other]) => other !== view)
    .map(([other, kind]) => ({ view: other, count: [...(kind === 'event' ? eventGroups(store) : kind === 'ingress' ? store.ingresses : store[other]).values()].filter((object) => matches(kind, object, { ns, q, filter: '' }, store, now)).length }))
    .filter((found) => found.count > 0);
}

// "Found in Workloads (1), Pods (2)" with links, or null. For a view that shows nothing for the search q.
export function foundElsewhere(ctx, view, q) {
  const found = elsewhere(ctx.store, ctx.nav.get(), view, q, dataTime(ctx));
  if (!found.length) return null;
  return el('p', { class: 'finder-elsewhere', 'data-key': `elsewhere ${q}` }, 'Found in ',
    found.flatMap(({ view: other, count: n }, i) => [i > 0 && ', ', el('a', { href: ctx.nav.href({ view: other, q, filter: '', sel: null }) }, `${VIEW_NAMES[other]} (${n})`)]));
}

// ---- the dialog ----

const signOf = (row, state) => {
  if (row.type === 'action') return icon(row.item?.icon || 'details', 20);
  if (row.type === 'view') return viewIcon(row.view);
  if (row.type === 'pod') return figure(state.state, 32);
  return kindIcon(row.kind, row.type === 'events' ? 20 : 32);
};

export function mount(root, ctx) {
  const { store, nav } = ctx;
  let rows = [], total = 0, active = '', before = null, place = '';

  const input = el('input', {
    class: 'finder-input', type: 'text', role: 'combobox', placeholder: 'Find anything, or type "restart web"', 'aria-label': 'Find an object, a view or an action', 'aria-describedby': 'finder-keys',
    'aria-expanded': 'true', 'aria-controls': 'finder-list', 'aria-autocomplete': 'list', enterkeyhint: 'go', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', oninput: searchNow, onkeydown: onKey,
  });
  const list = el('ul', { class: 'finder-list', id: 'finder-list', role: 'listbox', 'aria-label': 'Results', onclick: onClick, onpointermove: onPoint, oncontextmenu: onContext, onpointerdown: (event) => event.preventDefault() }); // the focus stays in the input
  const none = el('div', { class: 'finder-none' }), found = el('span', { class: 'finder-count', role: 'status' });
  const key = (name) => el('kbd', null, name);
  root.setAttribute('aria-label', 'Find');
  root.addEventListener('click', ({ target }) => { if (target === root) close(); });
  root.append(el('div', { class: 'finder-box' },
    el('div', { class: 'finder-top' }, draw(icon('search', 20)), input,
      el('button', { class: 'button quiet icon-only', type: 'button', 'aria-label': 'Close', title: 'Close', onclick: () => close() }, draw(icon('close')))),
    list, none,
    el('div', { class: 'finder-foot small muted' }, found, el('span', { class: 'finder-keys', id: 'finder-keys' },
      el('span', null, key('Enter'), ' opens'), ' ', el('span', null, key('Shift'), ' ', key('Enter'), ' shows the actions'), ' ', el('span', null, key('Esc'), ' closes')))));

  const rowOf = (id) => rows.find((row) => row.key === id);
  const keyAt = ({ target }) => target.closest('[role=option]')?.dataset.key;
  const placeOf = ({ context, view, ns, sel }) => JSON.stringify([context, view, ns, sel]);

  // ---- drawing ----

  function searchNow() {
    ({ rows, total } = search(store, input.value, dataTime(ctx), (sel) => objectItems(ctx, sel)));
    active = rows[0]?.key || '';
    list.scrollTop = 0;
    draws();
  }

  // The object of now, so that an open list never shows an old state. Null if it is gone.
  function fresh(row) {
    if (!row.sel) return row;
    const object = find(row.sel, store), item = row.type === 'action' ? row.items()?.find(({ id }) => id === row.verb) : null;
    return object && (row.type !== 'action' || item) ? { ...row, object, item } : null;
  }

  function rowElement(row, i) {
    const isAction = row.type === 'action', state = stateOf(isAction ? { ...row, type: row.on } : row, store, dataTime(ctx));
    const why = isAction && (row.item.reason || (row.item.locked && 'Read-only here'));
    const tone = !why && ['warn', 'bad'].includes(state.tone) ? `tone-${state.tone}` : 'muted';
    const text = why || (row.type === 'events' ? '' : state.text);
    return el('li', { class: `finder-row finder-${row.type}`, id: `finder-row-${i}`, role: 'option', 'data-key': row.key, 'aria-selected': String(row.key === active), 'aria-disabled': isAction && row.item.reason ? 'true' : null },
      el('span', { class: 'finder-sign' }, draw(signOf(row, state))),
      el('span', { class: 'finder-text' },
        el('span', { class: 'finder-name', title: row.name }, isAction && el('span', { class: 'finder-verb' }, `${row.item.text.split(' ')[0]} `), row.name),
        el('span', { class: 'finder-meta small muted' }, row.type === 'events' ? `with "${row.q}"` : [row.kind, row.ns].filter(Boolean).join(', '))),
      el('span', { class: `finder-state ${tone}` }, text),
      row.sel && !isAction && el('button', { class: 'button finder-actions', type: 'button', tabindex: '-1', 'aria-label': `Actions of ${row.name}`, title: 'Actions (Shift and Enter)' }, el('span', null, 'Actions'), draw(icon('chevron', 12))));
  }

  function draws() {
    rows = rows.map(fresh).filter(Boolean);
    if (!rowOf(active)) active = rows[0]?.key || '';
    patchChildren(list, rows.flatMap((row, i) => [row.head && el('li', { class: 'finder-head small muted', role: 'presentation', 'data-key': row.head }, row.head), rowElement(row, i)]));
    mark();
    const reading = store.status.phase === 'loading', text = input.value.trim(), only = ctx.source()?.ns;
    list.hidden = !rows.length;
    none.hidden = Boolean(rows.length);
    if (!rows.length) patchChildren(none, [el('p', null, reading ? 'Reading the cluster...' : `Nothing has the name "${text}".`), el('p', { class: 'muted' }, only ? `Only the namespace ${only} is loaded.` : 'Try a part of a name, a kind or a namespace.')]);
    found.textContent = !text ? '' : total > MOST ? `${MOST} of ${total}. Type more to see the rest` : `${total} found`;
  }

  function mark() {
    [...list.querySelectorAll('[role=option]')].forEach((node) => {
      const on = node.dataset.key === active;
      node.setAttribute('aria-selected', String(on));
      if (on) input.setAttribute('aria-activedescendant', node.id);
    });
    if (!active) input.removeAttribute('aria-activedescendant');
  }
  const elementOf = (id) => [...list.children].find((node) => node.dataset.key === id);

  // ---- what the user does ----

  function step(by) {
    if (!rows.length) return;
    const at = rows.findIndex((row) => row.key === active);
    active = rows[(at + by + rows.length) % rows.length].key;
    mark();
    const node = elementOf(active);
    if (active === rows[0].key) list.scrollTop = 0; else node.scrollIntoView({ block: 'nearest' }); // the first one has a head above it
  }

  function openRow(row) {
    if (!row) return;
    const now = fresh(row);
    if (row.type === 'action' && now?.item.reason) return; // the reason stands in the row
    close();
    if (!now) toast(`${row.name} does not exist any more.`, 'warn');
    else if (row.type === 'action') now.item.run();
    else if (row.type === 'view') nav.go({ view: row.view });
    else if (row.type === 'events') nav.go({ view: 'events', q: row.q, ns: '', filter: '', sel: null });
    else if (row.type === 'namespace') ctx.openNamespace(row.name);
    else nav.go({ sel: row.sel, tab: 'summary' });
  }

  function openActions(row) {
    const anchor = row && elementOf(row.key)?.querySelector('.finder-actions');
    if (!anchor) return;
    active = row.key;
    mark();
    const items = objectItems(ctx, row.sel);
    ctx.menu.open({
      anchor, title: row.name, onClose: () => { if (root.open) { input.focus(); draws(); } },
      items: () => items()?.map((item) => ({ ...item, run() { close(); item.run(); } })) ?? null,
    });
  }

  function onKey(event) {
    if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return;
    const by = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!by && event.key !== 'Enter') return;
    event.preventDefault();
    if (by) step(by);
    else if (event.repeat) return;
    else if (event.shiftKey) openActions(rowOf(active));
    else openRow(rowOf(active));
  }
  function onClick(event) {
    const row = rowOf(keyAt(event));
    if (event.target.closest('.finder-actions')) openActions(row); else openRow(row);
  }
  function onContext(event) {
    event.preventDefault();
    openActions(rowOf(keyAt(event)));
  }
  function onPoint(event) { // only a real move: the list can also scroll under a pointer that rests
    const id = keyAt(event);
    if ((!event.movementX && !event.movementY) || !id || id === active || ctx.menu.isOpen()) return;
    active = id;
    mark();
  }

  // ---- open and close ----

  function open() {
    if (root.open || !ctx.source() || document.querySelector('dialog[open]')) return false;
    ctx.menu.close();
    before = document.activeElement;
    before?.blur?.(); // the search of the view writes its last letters into the address now, not later
    place = placeOf(nav.get());
    input.value = '';
    root.showModal();
    searchNow();
    input.focus();
    return true;
  }
  // The focus must be back before a dialog or the panel opens. The close event comes later: it is for Esc.
  function focusBack() {
    if (before?.isConnected) before.focus({ preventScroll: true });
    before = null;
  }
  function close() {
    if (!root.open) return;
    ctx.menu.close();
    root.close();
    focusBack();
  }
  root.addEventListener('close', () => {
    if (root.open) return; // opened again in the meantime
    focusBack();
    rows = [];
    list.replaceChildren();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key.toLowerCase() !== 'k' || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.defaultPrevented) return;
    if (root.open || open()) event.preventDefault();
  });
  nav.on((route) => { if (root.open && placeOf(route) !== place) close(); });
  store.on(() => {
    if (!root.open || ctx.menu.isOpen()) return;
    if (!rows.length || store.status.phase === 'loading') searchNow(); else draws();
  });
  return { open, close };
}
