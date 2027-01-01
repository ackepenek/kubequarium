// ConfigMaps: the view with its list, and what the panel says about one. They are read when somebody looks, and never watched:
// a cluster has many of them, and they can be big. The list has the names of the keys and their sizes, never a value.
import { foundElsewhere } from './finder.js';
import { icon } from './icons.js';
import { sortObjects } from './lists-columns.js';
import { objectItems } from './object-menu.js';
import { patchChildren } from './patch.js';
import { age, copy, draw, el, longName, toast } from './ui.js';
import { readProblem } from './yaml-view.js';

const OLD_MS = 60_000; // the view reads again if the last answer is older
const TICK_MS = 5000; // for the ages
const RULE = '- apiGroups: [""]\n  resources: [configmaps]\n  verbs: [get, list]';

export const sizeText = (n) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${+(n / 1024).toFixed(1)} Ki` : `${+(n / 1024 / 1024).toFixed(1)} Mi`);
export const sizeOf = ({ keys }) => keys.reduce((sum, { bytes }) => sum + bytes, 0);
const since = (at, now) => age(new Date(at).toISOString(), now);

// ---- what was read. It belongs to a source, so another cluster starts with nothing ----

const caches = new WeakMap(); // source -> { lists: ns -> list, listeners }
function cacheOf(source) {
  if (!caches.has(source)) caches.set(source, { lists: new Map(), listeners: new Set() });
  return caches.get(source);
}
const NOTHING = { items: new Map(), more: false, at: 0, error: null, loading: false, serial: 0 };
const NO_RIGHT = ['forbidden', 'unauthorized', 'outside'];
export const listOf = (source, ns) => cacheOf(source).lists.get(ns) || NOTHING;

export function onConfigMaps(source, fn) {
  const { listeners } = cacheOf(source);
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// ns "" reads all. A late answer does not replace a newer one.
export async function readConfigMaps(source, ns, now = Date.now) {
  const { lists, listeners } = cacheOf(source), serial = listOf(source, ns).serial + 1;
  const set = (change) => { lists.set(ns, { ...listOf(source, ns), ...change }); listeners.forEach((fn) => fn()); };
  set({ loading: true, serial });
  const answer = await source.configMaps({ ns });
  if (listOf(source, ns).serial !== serial) return;
  if (answer.ok) set({ items: new Map(answer.list.items.map((item) => [item.id, item])), more: answer.list.more, at: now(), error: null, loading: false });
  else set({ error: answer, loading: false, ...(NO_RIGHT.includes(answer.code) && { items: new Map(), at: 0 }) });
}

// { object, list }: the newest list that would have it. object is null if it is not there.
export function findConfigMap(source, { ns, name }) {
  const own = listOf(source, ns), all = listOf(source, ''), list = all.at > own.at ? all : own;
  return { object: list.items.get(`${ns}/${name}`) || null, list };
}

const readAgain = (onclick, disabled) => el('button', { class: 'button', type: 'button', 'data-key': 'again', disabled, onclick }, draw(icon('restart')), 'Read again');

// ---- the panel ----

const fact = (title, value) => el('div', { class: 'panel-fact', 'data-key': title }, el('dt', null, title), el('dd', null, value));

// env: { now, readAt, reading, readAgain(), openYaml() }
export function configMapSummary(map, { now, readAt, reading, readAgain: read, openYaml }) {
  const { keys, immutable, created } = map;
  return [
    el('div', { class: 'configmaps-read', 'data-key': 'read' }, el('p', { class: 'muted' }, reading ? 'Reading...' : `Read ${since(readAt, now)} ago, not watched`), readAgain(read, reading)),
    el('dl', { class: 'panel-facts', 'data-key': 'facts' }, fact('Size', sizeText(sizeOf(map))), fact('Can change', immutable ? 'No (immutable)' : 'Yes'), created && fact('Age', age(created, now))),
    el('section', { class: 'panel-section', 'data-key': 'keys' }, el('h3', null, `Keys (${keys.length})`),
      keys.length ? el('ul', { class: 'configmaps-list' }, keys.map(({ name, bytes }) => el('li', { 'data-key': name }, el('code', null, name), el('span', { class: 'muted number' }, sizeText(bytes))))) : el('p', { class: 'muted' }, 'It is empty.')),
    keys.length > 0 && el('section', { class: 'panel-section', 'data-key': 'values' }, el('p', { class: 'muted' }, 'The values are in the YAML, hidden until you ask for them.'),
      el('button', { class: 'button', type: 'button', onclick: openYaml }, 'Open YAML')),
  ];
}

// ---- the view ----

const COLUMNS = [
  { key: 'name', title: 'Name', value: (o) => o.name },
  { key: 'ns', title: 'Namespace', value: (o) => o.ns },
  { key: 'keys', title: 'Keys', value: (o) => o.keys.length, number: true },
  { key: 'size', title: 'Size', value: sizeOf, number: true },
  { key: 'age', title: 'Age', value: (o) => -(Date.parse(o.created) || 0), number: true },
];
const LIST = { columns: COLUMNS, first: (o) => o.name };
const classOf = ({ key, number }) => `lists-${key}${number ? ' number' : ''}`;
let sort = null; // { key, down }. It lasts until the page is loaded again

// The names of the keys are searched too.
export function fits({ ns, name, keys }, { ns: only, q }) {
  if (only && ns !== only) return false;
  const text = [name, ns, ...keys.map((key) => key.name)].join('\n').toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((word) => text.includes(word));
}

const selOf = ({ ns, name }) => ({ kind: 'configmap', ns, name });

export function mount(root, ctx) {
  const { nav } = ctx, source = ctx.source();
  let active = ''; // the id of the row that Tab goes to
  let asked = null; // the namespace that was shown last

  const when = el('p', { class: 'muted' }), again = readAgain(read, false);
  const headers = COLUMNS.map((column) => el('th', { class: classOf(column), role: 'columnheader', scope: 'col' }, el('button', { type: 'button', onclick: () => sortBy(column.key) }, el('span', null, column.title), draw(icon('up', 12)))));
  const body = el('tbody', { role: 'rowgroup', onclick: onClick, oncontextmenu: onMenu, onkeydown: onKey, onfocusin: ({ target }) => activate(idAt(target)) });
  const table = el('table', { role: 'table', 'aria-label': 'ConfigMaps' },
    el('thead', { role: 'rowgroup' }, el('tr', { role: 'row' }, headers, el('th', { class: 'lists-act', role: 'columnheader', scope: 'col' }, el('span', { class: 'for-readers' }, 'Actions')))), body);
  const foot = el('div', { class: 'lists-foot' });
  const frame = el('div', { class: 'lists configmaps' }, el('div', { class: 'lists-top' }, el('h1', null, 'ConfigMaps'), el('div', { class: 'configmaps-read' }, when, again)), el('div', { class: 'lists-box lists-configmaps' }, table, foot));
  root.append(frame);

  function read() { readConfigMaps(source, nav.get().ns, ctx.now); }

  function rowOf(object, { sel }) {
    const { id, ns, name, keys, created, immutable } = object, chosen = sel?.kind === 'configmap' && sel.ns === ns && sel.name === name;
    const cells = [
      el('a', { class: 'lists-open', href: nav.href({ sel: selOf(object) }), tabindex: id === active ? '0' : '-1', 'aria-keyshortcuts': 'M', 'aria-current': chosen && 'true' }, el('span', { class: 'lists-prefix muted' }, `${ns} /`), longName(name)),
      el('span', { title: ns }, ns),
      el('span', { title: keys.map((key) => key.name).join(', ') || null }, String(keys.length), el('span', { class: 'configmaps-word' }, `${keys.length === 1 ? ' key' : ' keys'}, ${sizeText(sizeOf(object))}`)),
      sizeText(sizeOf(object)),
      age(created, ctx.now()),
    ];
    return el('tr', { role: 'row', 'data-key': id, 'data-chosen': chosen }, COLUMNS.map((column, i) => el('td', { class: classOf(column), role: 'cell' }, cells[i])),
      el('td', { class: 'lists-act', role: 'cell' }, el('button', { class: 'button', type: 'button', tabindex: '-1', 'aria-haspopup': 'menu', 'aria-label': `Actions of ${name}${immutable ? ', it cannot change' : ''}`, title: `Actions of ${name}` }, el('span', null, 'Actions'), draw(icon('chevron')))));
  }

  function update() {
    const route = nav.get(), { items, at, error, loading, more } = listOf(source, route.ns);
    const shown = sortObjects([...items.values()].filter((o) => fits(o, route)), LIST, sort, {});
    if (!shown.some(({ id }) => id === active)) active = shown[0]?.id || '';
    frame.toggleAttribute('data-ns', Boolean(route.ns));
    const text = loading ? 'Reading...' : at ? `${route.q ? `${shown.length} of ${items.size}. ` : ''}Read ${since(at, ctx.now())} ago, not watched` : '';
    if (when.textContent !== text) when.textContent = text;
    again.disabled = loading;
    patchChildren(body, shown.map((object) => rowOf(object, route)));
    COLUMNS.forEach(({ key }, i) => headers[i].setAttribute('aria-sort', sort?.key === key ? (sort.down ? 'descending' : 'ascending') : 'none'));
    table.hidden = !shown.length;
    patchChildren(foot, footer(route, { shown, error, loading, at, more, size: items.size }));
  }

  function footer({ ns, q }, { shown, error, loading, at, more, size }) {
    if (error?.code === 'forbidden') return [forbidden(ns)];
    const cut = more && el('p', { class: 'configmaps-more', 'data-key': 'more' }, `There are more. This list has the first ${size}.${ns ? '' : ' Choose a namespace to see all of its own.'}`);
    const problem = error && el('p', { class: 'tone-warn', role: 'alert', 'data-key': 'problem' }, `${readProblem(error, 'ConfigMaps')}${at ? ' You see the last answer.' : ''}`);
    if (shown.length) return [problem, cut];
    if (problem) return [el('div', { class: 'lists-empty', 'data-key': 'error' }, problem)];
    if (loading || !at) return [el('div', { class: 'lists-gray', 'data-key': 'gray', 'aria-label': 'Reading', role: 'img' }, Array.from({ length: 6 }, () => el('div', { class: 'gray-row' })))];
    if (q) return [el('div', { class: 'lists-empty', 'data-key': 'nothing' }, el('p', null, 'Nothing matches.'), foundElsewhere(ctx, 'configmaps', q), el('button', { class: 'button', type: 'button', onclick: () => nav.go({ q: '' }) }, 'Clear filters')), cut];
    return [el('div', { class: 'lists-empty', 'data-key': `empty ${ns}` }, el('p', null, `No ConfigMaps in ${ns || 'this cluster'}.`))];
  }

  function forbidden(ns) {
    const save = async () => { const done = await copy(RULE); toast(done ? 'Copied the rule' : 'Could not copy. Select the text instead.', done ? 'fine' : 'warn'); };
    return el('div', { class: 'lists-empty', 'data-key': `forbidden ${ns}` }, el('p', { class: 'lists-lead' }, `You may not read ConfigMaps in ${ns || 'this cluster'}.`),
      el('p', { class: 'muted' }, `${ns ? '' : 'Perhaps you may read those of one namespace: choose one at the top. '}An admin can add this rule to your ClusterRole:`), el('pre', null, RULE),
      el('button', { class: 'button', type: 'button', onclick: save }, draw(icon('copy')), 'Copy rule'));
  }

  // ---- what the user does. One listener for all rows ----

  const idAt = (node) => node.closest('tr')?.dataset.key || '';
  const objectOf = (id) => listOf(source, nav.get().ns).items.get(id);
  function activate(id) {
    if (!id || id === active) return;
    active = id;
    for (const row of body.rows) row.querySelector('.lists-open').tabIndex = row.dataset.key === id ? 0 : -1;
  }
  function sortBy(key) {
    sort = { key, down: sort?.key === key && !sort.down };
    update();
  }
  function openMenu(object, anchor) {
    activate(object.id);
    ctx.menu.open({ anchor, title: object.name, items: objectItems(ctx, selOf(object)) });
  }
  function onClick(event) {
    const object = objectOf(idAt(event.target)), act = event.target.closest('.lists-act button');
    if (!object) return;
    if (act) { if (event.detail < 2) openMenu(object, act); return; }
    if (event.ctrlKey || event.metaKey || event.shiftKey || (event.detail && String(getSelection()))) return; // a new tab, or the end of selecting text
    event.preventDefault();
    activate(object.id);
    event.target.closest('tr').querySelector('.lists-open').focus({ preventScroll: true });
    nav.go({ sel: selOf(object) });
  }
  function onMenu(event) {
    const object = objectOf(idAt(event.target));
    if (!object || (event.button === 2 && String(getSelection()))) return;
    event.preventDefault();
    openMenu(object, event.target.closest('tr').querySelector('.lists-act button'));
  }
  function onKey(event) {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    const row = event.target.closest('tr'), last = body.rows.length - 1, at = row.sectionRowIndex, isAct = Boolean(event.target.closest('.lists-act'));
    if (['ArrowLeft', 'ArrowRight'].includes(event.key)) {
      event.preventDefault();
      row.querySelector(event.key === 'ArrowRight' ? '.lists-act button' : '.lists-open').focus();
      return;
    }
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: last, PageDown: Math.min(last, at + 10), PageUp: Math.max(0, at - 10) }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    const next = body.rows[to];
    if (!next) return;
    next.querySelector(isAct ? '.lists-act button' : '.lists-open').focus();
    if (nav.get().sel) nav.go({ sel: selOf(objectOf(next.dataset.key)) }); // an open panel follows
  }

  // Another namespace is another list. It is read if there is none, or an old one.
  function onRoute() {
    const { ns } = nav.get(), { at, loading } = listOf(source, ns), other = ns !== asked;
    asked = ns;
    if (other && !loading && ctx.now() - at > OLD_MS) read(); else update();
  }
  const offs = [onConfigMaps(source, update), nav.on(onRoute)], ticker = setInterval(update, TICK_MS);
  onRoute();
  return {
    focusFirst() {
      const first = body.querySelector('.lists-open');
      first?.focus();
      return Boolean(first);
    },
    destroy() { offs.forEach((off) => off()); clearInterval(ticker); frame.remove(); },
  };
}
