// The overview of design-v2: a list of what needs help, one shelf for each namespace, and single lines for system and nodes.
// A workload is in the list or on a shelf, never in both.
import { explain } from './explain.js';
import { figure } from './figure.js';
import { tell, tellBreak, tellNear, tellNode } from './guide.js';
import { HISTORY_KINDS } from './history.js';
import { icon } from './icons.js';
import { appear, glide, motionState } from './motion.js';
import { NO_NODES, nodesText, podCount } from './nodes.js';
import { arrange, choose, createBoxes, createNews, createRow, createWaiting, focusFirstBox, isOtherPick, keyOf, nothingMatches, putInOrder, setText, showMessage } from './boxes.js';
import { kindIcon } from './kind-icons.js';
import { objectItems } from './object-menu.js';
import { boat } from './scene-art.js';
import { cartoon } from './story.js';
import { gull } from './story-art.js';
import { isOld, isProblem, matches, nodeState, podsOf, podState, STATES, stateText, workloadOf, worst } from './state.js';
import { count, draw, el, longName } from './ui.js';
import { fullest, isNear } from './usage.js';
import { breaksToTell } from './ways.js';

const SIZE = 42; // px, for the figures of the list
const SHELF_SIZE = 48; // px, for the boxes on a shelf
const MOST_ON_SHELF = 4, NEWEST_FINISHED = 3;
const MOST_ROWS = 8, FIRST_ROWS = 6; // more than 8 rows: 6 and a button
export const CALM_MS = 60_000; // so long a workload must be fine before it leaves the list
const POINT_MS = 3000; // how long the gull points to something

// ---- pure parts, tested in test/web/scene.test.js ----

const isSystem = (ns) => ns.startsWith('kube-') || ns === 'local-path-storage';
const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.kind < b.kind ? -1 : 1);

// [{ ns, system, cards: [{ id, kind, ns, name, workload, pods, shown }] }]. pods: all, shown: those of namespace and search.
export function groupsOf(store, route, now) {
  const cards = new Map();
  for (const pod of store.pods.values()) {
    const own = workloadOf(pod, store);
    if (!cards.has(own.id)) cards.set(own.id, { ...own, pods: podsOf(own.id, store) });
  }
  for (const workload of store.workloads.values()) {
    const { id, kind, ns, name } = workload;
    if (!cards.has(id) && !(kind === 'Job' && workload.owner)) cards.set(id, { id, kind, ns, name, workload, pods: [] });
  }
  const groups = new Map();
  for (const card of cards.values()) {
    let shown = card.pods.filter((pod) => matches('pod', pod, route, store, now));
    if (!shown.length) {
      if (!card.workload || !matches('workload', card.workload, route, store, now)) continue;
      shown = card.pods;
    }
    if (!groups.has(card.ns)) groups.set(card.ns, { ns: card.ns, system: isSystem(card.ns), cards: [] });
    groups.get(card.ns).cards.push({ ...card, shown });
  }
  groups.forEach((group) => group.cards.sort(byName));
  return [...groups.values()].sort((a, b) => a.system - b.system || (a.ns < b.ns ? -1 : 1));
}

// The small line under a workload.
export function countText({ kind, workload, pods }, stateOf, textOf = (pod) => STATES[stateOf(pod)].label) {
  const states = pods.map(stateOf).filter((state) => state !== 'leaving'), job = kind === 'Job' || kind === 'CronJob';
  if (kind === 'Pod') return pods.length ? textOf(pods[0]) : '';
  if (!states.length) {
    if (!workload) return STATES.leaving.label;
    if (workload?.suspended) return 'Suspended';
    if (kind === 'CronJob') return 'No jobs yet';
    if (kind === 'Job') return workload?.succeeded ? 'Finished' : 'No pods yet';
    return workload?.desired ? `0 of ${workload.desired} ready` : 'Scaled to 0';
  }
  if (job) {
    const problem = worst(states);
    return isProblem(problem) ? textOf(pods.find((pod) => stateOf(pod) === problem)) : states.every((state) => state === 'done') ? 'Finished' : 'Running';
  }
  const ready = states.filter((state) => state === 'ready').length, wanted = workload ? workload.desired : states.length;
  const starting = states.filter((state) => state === 'starting' || state === 'warming').length;
  return `${Math.min(ready, wanted)} of ${wanted} ready${starting ? `, ${starting} starting` : ''}`;
}

export const isAllReady = ({ workload, pods }, stateOf) => {
  const states = pods.map(stateOf).filter((state) => state !== 'leaving');
  return states.length > 0 && states.length >= (workload?.desired || 0) && states.every((state) => state === 'ready');
};

// Nothing is wrong, and nothing is on its way. A starting pod is not fine yet.
export function isSettled({ kind, workload, pods }, stateOf) {
  const states = pods.map(stateOf).filter((state) => state !== 'leaving'), wanted = HISTORY_KINDS.includes(kind) ? workload?.desired || 0 : 0;
  return states.length >= wanted && states.every((state) => state === 'ready' || state === 'done');
}

// Keeps `troubled` up to date: workload id -> { tone, since }. A workload comes in at once. It goes out only after CALM_MS
// without a problem, so that one that breaks again and again does not travel up and down. since: when it got fine, or null.
// isLost(pod): its node does not answer. The node is in the list then, and the workload stays on its shelf.
// Returns when the next one may go, or null.
export function settle(troubled, cards, stateOf, now, isLost = () => false) {
  let next = null;
  for (const { id, pods } of cards) {
    const problem = pods.filter((pod) => !isLost(pod)).map(stateOf).filter(isProblem), known = troubled.get(id);
    if (!problem.length && pods.some(isLost)) troubled.delete(id);
    else if (problem.length) troubled.set(id, { tone: STATES[worst(problem)].tone, since: null });
    else if (known) {
      known.since ??= now;
      if (now - known.since >= CALM_MS) troubled.delete(id);
      else next = Math.min(next ?? Infinity, known.since + CALM_MS);
    }
  }
  return next;
}

// What the list says about one workload: { state, text, why, number, pod }. shortOf(pod) gives the fact in a few words.
export function helpText(card, stateOf, textOf, shortOf) {
  const { pods } = card, bad = pods.filter((pod) => isProblem(stateOf(pod))), wanted = Math.max(pods.length, card.workload?.desired || 0);
  const all = countText(card, stateOf, textOf), number = wanted > 1 && / ready/.test(all) ? all.split(',')[0] : '';
  if (!bad.length) {
    const state = worst(pods.map(stateOf)), fine = state === null || ['ready', 'done'].includes(state);
    return { state: state ?? 'done', text: state ? STATES[state].label : all, why: fine ? 'Fine again' : 'On its way', number, pod: pods[0] || null };
  }
  const { tone } = STATES[worst(bad.map(stateOf))], groups = Map.groupBy(bad, textOf);
  const first = [...groups.values()].filter(([pod]) => STATES[stateOf(pod)].tone === tone).sort((a, b) => b.length - a.length)[0], [pod] = first;
  const others = [...groups].filter(([, list]) => list !== first).map(([text, list]) => `and ${list.length} more: ${text.toLowerCase()}`);
  return { state: stateOf(pod), text: textOf(pod), why: [shortOf(pod), ...others].join(', '), number, pod };
}

// problems: { nodes, workloads, pods } that need help. pods: only those without a workload.
export function titleText({ nodes = 0, workloads = 0, pods = 0 }, { total, waiting = 0, ns = '' }) {
  const parts = [nodes && count(nodes, 'node'), workloads && count(workloads, 'workload'), pods && count(pods, 'pod')].filter(Boolean), all = nodes + workloads + pods, where = ns && ` in ${ns}`;
  if (parts.length > 1) return `${all} things${where} need help: ${parts.join(', ')}`;
  // A node is in no namespace.
  if (all) return `${parts[0]}${nodes && ns ? ` with pods of ${ns}` : where} ${all === 1 ? 'needs' : 'need'} help`;
  if (waiting) return `Nothing${where} needs help, ${waiting} ${waiting === 1 ? 'is' : 'are'} not ready yet`;
  return total === 1 ? `The pod${where} is fine` : total ? `All ${total} pods${where} are fine` : `No pods${where}`;
}

// What the gull says when nothing needs help. It does not speak for something that it could not look at.
export function calmStory(waiting, sawNodes) {
  if (waiting) return { scene: 'wait', title: 'Nothing needs help', text: `${count(waiting, 'workload')} ${waiting === 1 ? 'is' : 'are'} not ready yet. That can take a moment.` };
  if (!sawNodes) return { scene: 'ready', title: 'All pods are well', text: 'I see no box that needs help. I could not look at the nodes.' };
  return { scene: 'ready', title: 'All is well', text: 'I see no box that needs help. When one does, I show you what happened and what to do.' };
}

// "3 pods match "web"". What has no pods counts as a workload.
export function matchText(q, { pods, empty, nodes }) {
  const parts = [pods && count(pods, 'pod'), empty && count(empty, 'workload'), nodes && count(nodes, 'node')].filter(Boolean);
  return `${inWords(parts)} ${pods + empty + nodes === 1 ? 'matches' : 'match'} "${q}"`;
}

// The line of a workload that lost pods with a node.
export const lostText = (text, lost, nodes) => (/ ready/.test(text) ? `${text}, ${lost} lost with ${inWords(nodes)}` : `Lost with ${inWords(nodes)}`);

// How the workloads of the system are.
export function systemState({ listed, lost, waiting }) {
  const parts = [listed && `${listed} in the list above`, lost && `${lost} with pods on a lost node`, waiting && `${waiting} not ready yet`].filter(Boolean);
  return parts.length ? parts.join(', ') : 'all fine';
}

// Why a namespace has no shelf.
export function goneText(all, problems) {
  const help = problems === all ? `${all === 1 ? 'needs' : 'need'} help, see above` : `${all === 1 ? 'is' : 'are'} in the list above`;
  return `${all === 1 ? 'Its workload' : `All ${all} workloads`} ${help}`;
}

export const inWords = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names.join(''));

// ---- parts of the page ----

// The address of the object behind a card, or null: the panel does not know owners like a Rollout.
function selOf({ kind, ns, name, workload, pods }) {
  if (workload) return { kind: kind.toLowerCase(), ns, name };
  return pods.length === 1 ? { kind: 'pod', ns, name: pods[0].name } : null;
}
const isSame = (a, b) => Boolean(a && b) && a.kind === b.kind && a.ns === b.ns && a.name === b.name;
const mark = (node, on) => { if (on) node.setAttribute('aria-current', 'true'); else node.removeAttribute('aria-current'); };
// Before something leaves the page: the focus must not get lost with it.
const passFocus = (root) => { if (root.contains(document.activeElement)) document.getElementById('view').focus({ preventScroll: true }); };

const createActions = (name) => el('button', { class: 'button overview-actions', type: 'button', 'aria-label': `Actions of ${name}`, 'aria-haspopup': 'menu' }, 'Actions', draw(icon('chevron', 12)));

// One workload on a shelf: its boxes, its name, and one line.
function createPlace(model, { boxes, nav }) {
  const stack = el('div', { class: 'overview-boxes', role: 'group' });
  const more = el('a', { class: 'overview-more muted number', hidden: true });
  const open = el('button', { class: 'overview-open', type: 'button', 'aria-keyshortcuts': 'M' }, longName(model.name));
  const actions = createActions(model.name);
  const line = el('p', { class: 'overview-count small muted' });
  const root = el('li', { class: 'overview-place' }, el('div', { class: 'overview-stand' }, stack, more), el('div', { class: 'shelf-line' }), el('div', { class: 'overview-name' }, draw(kindIcon(model.kind, 20)), open, actions), line);
  const place = { root, model, open, actions, sel: null, menuSel: null, row: null, allReady: null, closed: null };
  place.row = createRow(stack, { closed: () => place.closed?.() });

  place.update = (next, options) => {
    const { fresh, live, stateOf, textOf, isLost } = options, { row } = place, { shown } = next;
    place.model = next;
    const drawn = fresh ? [] : [...row.boxes.keys()], limit = shown.length > MOST_ON_SHELF ? MOST_ON_SHELF - 1 : MOST_ON_SHELF;
    // What comes or goes is always on the shelf, and never behind the "+25".
    const chosen = choose(shown, stateOf, new Set(drawn), limit, { finished: NEWEST_FINISHED, first: (pod) => ['starting', 'warming', 'leaving'].includes(stateOf(pod)) });
    boxes.fill(row, arrange(drawn, chosen, new Set(shown.map(keyOf))), { ...options, size: SHELF_SIZE });

    const lost = next.pods.filter(isLost), known = countText(next, stateOf, textOf), text = lost.length ? lostText(known, lost.length, [...new Set(lost.map((pod) => pod.node))]) : known;
    const rest = shown.length - chosen.length, sel = selOf(next);
    place.sel = place.menuSel = sel;
    setText(line, text);
    line.classList.toggle('muted', !lost.length);
    line.classList.toggle('tone-warn', Boolean(lost.length));
    if (open.disabled !== !sel) open.disabled = !sel;
    actions.hidden = !sel; // the panel does not know it either
    open.title = `${next.kind} ${next.name}`;
    open.setAttribute('aria-label', `${next.name}, ${next.kind}`);
    stack.setAttribute('aria-label', `${next.name}, ${next.kind}, ${text}`);
    more.hidden = !rest;
    if (rest) {
      setText(more, `+${rest}`);
      more.title = `Show all ${shown.length} pods of ${next.name}`;
      more.setAttribute('aria-label', more.title);
      more.href = nav.href({ view: 'pods', ns: next.ns, q: next.name, sel: null });
    }
    const allReady = isAllReady(next, stateOf);
    if (live && allReady && place.allReady === false) place.cheers = true;
    place.allReady = allReady;
  };
  return place;
}

// The list "what needs help". A row has its figure, a button that opens the details, and the button "Actions".
function createHelp(boxes) {
  const list = el('ul', { class: 'overview-help' }), rows = new Map(); // id -> row

  // A box in the list is a box as on a shelf, with the same menu. A node has a ship, and a workload without pods only a picture.
  function createFigure(own, { pod, state }) {
    if (pod) return boxes.single(own, pod, state, SIZE, 'overview-figure').slot;
    return el('span', { class: 'overview-figure' }, state && draw(figure(state, SIZE)));
  }
  function createRowOf(entry) {
    const own = createRow(null), slot = createFigure(own, entry), box = own.boxes.get('overview-figure') || null;
    const label = el('span', { class: 'overview-label' }), why = el('span', { class: 'overview-why muted' }), number = el('span', { class: 'overview-number small muted number' }), actions = createActions(entry.name);
    const button = el('button', { class: 'overview-row boxes-stop', type: 'button', 'aria-keyshortcuts': 'M' }, el('span', { class: 'overview-who' }, el('b', null, longName(entry.name)), el('span', { class: 'muted' }, entry.where)), label, why, number);
    return { root: el('li', { class: 'overview-item' }, slot, button, actions), button, slot, label, why, number, actions, entry, own, box, tone: null, get sel() { return this.entry.sel; }, get menuSel() { return this.entry.menuSel; }, get model() { return this.entry; } };
  }
  function remove(id, row) {
    passFocus(row.root);
    if (row.box) boxes.remove(row.box);
    row.root.remove();
    rows.delete(id);
  }

  return {
    root: list, rows,
    // entries: [{ id, name, kind, where, sel, menuSel, tone, text, why, number, state, pod, restarts }]. A node has no state, and gets a ship.
    update(entries, live, now) {
      const wanted = new Set(entries.map((entry) => entry.id)), changes = [], fresh = [];
      for (const [id, row] of rows) if (!wanted.has(id)) remove(id, row);
      for (const { id, pod } of entries) if (pod && rows.get(id)?.box === null) remove(id, rows.get(id)); // now it has a box
      for (const entry of entries) {
        const known = rows.get(entry.id), row = known || createRowOf(entry), before = row.entry;
        if (!known) { rows.set(entry.id, row); fresh.push(row); }
        row.entry = entry;
        if (row.box) {
          if (entry.pod) boxes.describe(row.box, entry.pod, now);
          const from = known ? row.box.state : 'ready', again = known && entry.restarts > before.restarts && ['crash', 'oom'].includes(entry.state);
          if (!known || from !== entry.state || again) {
            row.box.state = entry.state;
            changes.push({ box: row.box, from, to: entry.state, group: list, quiet: !live });
            if (known && live && entry.state === 'ready') row.cheers = true;
          }
        } else if (!entry.state && row.tone !== entry.tone) row.slot.replaceChildren(draw(boat(entry.tone, SIZE)));
        row.tone = entry.tone;
        const name = `overview-label ${entry.tone === 'fine' ? 'muted' : `tone-${entry.tone}`}`;
        if (row.label.className !== name) row.label.className = name;
        setText(row.label, entry.text);
        setText(row.why, entry.why);
        row.why.title = entry.why;
        setText(row.number, entry.number);
      }
      putInOrder(list, entries.map((entry) => rows.get(entry.id).root));
      if (live) fresh.forEach((row) => appear(row.root));
      return changes;
    },
  };
}

// The ring around what the gull points to. It goes away after a moment, or when one of its elements leaves the page.
function createRing() {
  let ringed = [], timer = null, id = null;
  function clear() {
    clearTimeout(timer);
    for (const element of ringed) element.classList.remove('overview-ring');
    ringed = [];
    id = null;
  }
  return {
    clear,
    show(nextId, elements) {
      clear();
      if (!elements.length) return;
      ringed = elements;
      id = nextId;
      for (const element of elements) element.classList.add('overview-ring');
      elements[0].scrollIntoView({ block: 'nearest', behavior: motionState() === 'on' ? 'smooth' : 'auto' });
      timer = setTimeout(clear, POINT_MS);
    },
    // shown: the id of the problem in the guide.
    check(shown) {
      if (ringed.length && (id !== shown || ringed.some((element) => !element.isConnected || element.closest('[data-leaving]')))) clear();
    },
  };
}

// The gull tells one problem at a time, with its cartoon, and opens the way to solve it. A click on it shows the next one,
// and point(entry) shows where that is.
function createGuide(nav, point) {
  const picture = el('div', { class: 'guide-picture' }), title = el('h2', null), text = el('p', null), place = el('span', { class: 'guide-place small muted number' });
  const go = el('button', { class: 'button main guide-go', type: 'button', onclick: () => nav.go({ sel: entries.find(({ id }) => id === current).sel, tab: 'summary' }) }, 'Show me what to do');
  const next = el('button', { class: 'button quiet guide-next', type: 'button', onclick: () => step() }, 'Next problem');
  const buttons = el('div', { class: 'guide-buttons' }, go, next, place);
  const bird = draw(gull(64)), caller = el('button', { class: 'guide-gull', type: 'button', onclick: call }, bird);
  // Only a click on the gull speaks. The words above also change with new data, and that would be too much to hear.
  const voice = el('div', { class: 'for-readers', 'aria-live': 'polite' });
  const root = el('section', { class: 'guide', 'aria-label': 'Guide' }, picture, el('div', { class: 'guide-says' }, caller, el('div', { class: 'guide-words' }, el('div', null, title, text), buttons)), voice);
  let entries = [], calm = calmStory(0, true), current = null, drawn = '', followed = null, old = false, hop = null;

  function step() {
    current = entries[(entries.findIndex(({ id }) => id === current) + 1) % entries.length].id;
    show();
  }
  function call() {
    if (entries.length) step();
    voice.replaceChildren(el('p', null, `${title.textContent}. ${text.textContent}`)); // a fresh element: the same words are read again
    hop?.cancel();
    hop = motionState() === 'on' && !old ? bird.animate([{ transform: 'none' }, { transform: 'translateY(-8px) rotate(-6deg)', offset: .4 }, { transform: 'scale(1.05, .94)', offset: .75 }, { transform: 'none' }], { duration: 420, easing: 'ease-out' }) : null;
    point(entries.find(({ id }) => id === current));
  }
  function show() {
    const entry = entries.find(({ id }) => id === current) || entries[0], story = entry?.story || calm, at = entries.indexOf(entry);
    current = entry?.id ?? null;
    // With the same key the cartoon goes on.
    const key = `${current} ${story.scene}`;
    if (key !== drawn) picture.replaceChildren(...cartoon(story.scene));
    drawn = key;
    setText(title, story.title);
    setText(text, story.text);
    buttons.hidden = !entry;
    go.hidden = !entry?.sel;
    next.hidden = entries.length < 2;
    // The numbers count what is in the list below. A hint is no problem, and a broken way is on the map.
    const problems = entries.filter(({ hint, way }) => !hint && !way).length, isHint = Boolean(entries[(at + 1) % entries.length]?.hint), word = isHint ? 'hint' : 'problem';
    place.hidden = !entry?.hint && !entry?.way && problems < 2;
    setText(place, entry?.hint ? 'Only a hint' : entry?.way ? 'A broken way, see the map' : `${at + 1} of ${problems}`);
    setText(next, `Next ${word}`);
    const name = entries.length > 1 ? `Show me the next ${word}` : entry ? entry.way ? 'Tell me again' : 'Show me where it is' : 'Is all well?';
    if (caller.title === name) return;
    caller.title = name;
    caller.setAttribute('aria-label', name);
  }
  return {
    root,
    current: () => current,
    update(all, calmNow) { entries = all.filter(({ story }) => story); calm = calmNow; show(); },
    // The panel has the same cartoon, so this one stops while the panel is open.
    // The guide goes to a new selection once. After that the reader may go on to another problem.
    select(sel, isOldData) {
      const entry = sel && !isSame(sel, followed) && entries.find((one) => isSame(one.sel, sel));
      if (!sel || entry) followed = sel;
      if (entry && entry.id !== current) { current = entry.id; show(); }
      old = isOldData;
      root.classList.toggle('plays', !sel && !old);
    },
  };
}

const createLine = (title, ...content) => el('section', { class: 'overview-line', 'aria-label': title }, el('h2', null, title), ...content);

// ---- the view ----

export function mount(root, ctx) {
  const { store, nav } = ctx, isNews = createNews(store);
  const page = el('div', { class: 'overview' });
  root.append(page);
  const boxes = createBoxes(page, ctx), help = createHelp(boxes), ring = createRing(), guide = createGuide(nav, pointTo);
  const title = el('h1', null), showAll = el('button', { class: 'button quiet overview-all', type: 'button', hidden: true, onclick: () => { all = !all; update(false); } });
  const matchLine = el('span', { role: 'status' }), match = el('div', { class: 'overview-match', hidden: true }, matchLine, el('button', { class: 'button quiet', type: 'button', onclick: () => nav.go({ q: '' }) }, 'Clear search'));
  const waiting = createWaiting(), shelves = el('div', null), systemShelves = el('div', { id: 'overview-system' });
  const systemText = el('span', { class: 'muted' });
  const systemButton = el('button', { class: 'overview-show', type: 'button', 'aria-controls': 'overview-system', onclick: () => { systemOpen = !systemOpen; update(false); } });
  const system = createLine('System', systemText, systemButton);
  const nodesLine = el('span', { class: 'muted' }), nodesLink = el('a', { class: 'overview-show', 'aria-label': 'Show the nodes' }, 'Show');
  const nodes = createLine('Nodes', nodesLine, nodesLink);
  page.append(title, guide.root, match, help.root, showAll, waiting.root, shelves, system, systemShelves, nodes);

  const groups = new Map(), troubled = new Map(); // namespace -> its shelf; troubled: see settle()
  let route = nav.get(), fresh = true, all = false, systemOpen = false, timer = null, menuOf = null; // menuOf: the row or place with the open menu

  function dropPlace(group, id, place) {
    passFocus(place.root);
    boxes.drop(place.row);
    place.root.remove();
    group.places.delete(id);
  }
  function dropGroup(ns, group) {
    for (const [id, place] of group.places) dropPlace(group, id, place);
    group.root.remove();
    groups.delete(ns);
  }

  // The last boxes go up before their place goes away. A workload that only moves to the list goes at once.
  function retire(group, id, place, options) {
    passFocus(place.root);
    boxes.fill(place.row, [], { ...options, live: options.live && !troubled.has(id) });
    passFocus(place.root); // the menu of a box closed, and gave the focus back to the box
    place.root.setAttribute('data-leaving', '');
    if (!place.row.leaving.size) return dropPlace(group, id, place);
    place.closed = () => {
      if (group.places.get(id) !== place || place.row.boxes.size) return;
      glide([...group.places.values()].map((other) => other.root), () => dropPlace(group, id, place));
    };
    return null;
  }

  function updateGroup({ ns, cards }, options) {
    if (!groups.has(ns)) {
      const text = el('span', { class: 'muted' }), shelf = el('ul', { class: 'overview-shelf' });
      groups.set(ns, { root: el('section', { class: 'overview-group', 'aria-label': `Namespace ${ns}` }, el('h2', null, draw(kindIcon('Namespace', 24)), longName(ns)), text, shelf), text, shelf, places: new Map() });
    }
    const group = groups.get(ns), wanted = new Map(cards.filter((card) => !troubled.has(card.id)).map((card) => [card.id, card]));
    for (const [id, place] of group.places) if (!wanted.has(id)) retire(group, id, place, options);
    for (const [id, card] of wanted) {
      const place = group.places.get(id) || createPlace(card, { boxes, nav });
      group.places.set(id, place);
      place.closed = null;
      place.root.removeAttribute('data-leaving');
      place.update(card, options);
    }
    putInOrder(group.shelf, [...wanted.keys()].map((id) => group.places.get(id).root));
    const empty = !group.places.size;
    group.root.classList.toggle('overview-line', empty);
    group.shelf.hidden = empty;
    group.text.hidden = !empty;
    if (empty) setText(group.text, goneText(cards.length, cards.filter(({ id }) => troubled.get(id).since === null).length));
  }

  function entryOf(card, { now, stateOf, textOf }) {
    const { state, text, why, number, pod } = helpText(card, stateOf, textOf, (one) => explain(one, stateOf(one), store, now).short);
    const { tone, since } = troubled.get(card.id), own = selOf(card);
    const sel = (card.pods.length > 1 && own) || (pod ? { kind: 'pod', ns: pod.ns, name: pod.name } : own);
    return { id: card.id, name: card.name, kind: card.kind, where: card.ns, sel, menuSel: own || sel, pod, story: since === null && pod && tell(card.name, pod, state, store, now), rank: tone === 'bad' ? 1 : 2, tone: since === null ? tone : 'fine', text, why, number, state, restarts: card.pods.reduce((sum, { restarts }) => sum + restarts, 0) };
  }

  // Nodes with a problem are on top of the list. Pods that are lost with a node are told here, and not one by one.
  const nodeEntry = (node, cards, isLost) => {
    const { tone, text } = nodeState(node), sel = { kind: 'node', ns: '', name: node.name }, isOn = (pod) => pod.node === node.name && isLost(pod);
    const names = cards.filter((card) => card.pods.some(isOn)).map(({ name }) => name), lost = cards.flatMap((card) => card.pods).filter(isOn).length;
    const why = tone === 'bad' ? names.length ? `Lost with it: ${inWords(names)}` : node.conditions?.some(({ type, status }) => type === 'Ready' && status === 'False') ? 'It says that it cannot work now' : 'It does not answer' : node.unschedulable ? 'Somebody closed it for new pods (cordon)' : '';
    return { story: tellNode(node, { tone, text }), id: `Node//${node.name}`, name: node.name, kind: 'Node', where: 'Node', sel, menuSel: sel, pod: null, rank: tone === 'bad' ? 0 : .5, tone, text, why, number: lost ? `${count(lost, 'pod')} lost` : '', state: null, restarts: 0 };
  };

  // No problem yet, so it is not in the list. Only the gull tells it, after the problems.
  const nearEntry = (pod) => ({ id: `near/${pod.id}`, hint: true, card: workloadOf(pod, store).id, pod: keyOf(pod), sel: { kind: 'pod', ns: pod.ns, name: pod.name }, story: tellNear(workloadOf(pod, store).name, fullest(pod, store)) });

  // Not in the list either: its place is the map.
  const wayEntry = (one) => ({ id: `way/${one.sel.kind}/${one.sel.ns}/${one.sel.name} ${one.text}`, way: true, sel: one.sel, story: tellBreak(one) });

  function updateLines(models, open, lostNodes, { stateOf, isLost }) {
    const cards = models.filter((model) => model.system).flatMap((model) => model.cards), calm = cards.filter((card) => !troubled.has(card.id));
    const lost = calm.filter((card) => card.pods.some(isLost)).length, waits = calm.filter((card) => !card.pods.some(isLost) && !isSettled(card, stateOf)).length;
    system.hidden = !cards.length || Boolean(route.ns || route.q);
    setText(systemText, `${count(cards.length, 'workload')} in ${inWords(models.filter((model) => model.system).map((model) => model.ns))}, ${systemState({ listed: cards.length - calm.length, lost, waiting: waits })}`);
    setText(systemButton, open ? 'Hide' : 'Show');
    systemButton.setAttribute('aria-label', `${open ? 'Hide' : 'Show'} the workloads of the system`);
    systemButton.setAttribute('aria-expanded', String(open));

    const list = [...store.nodes.values()], { error } = store.status.kinds.node, [first] = list, readNs = ctx.source()?.ns || '';
    nodes.hidden = Boolean(route.q) || (!list.length && !error);
    nodesLink.hidden = !list.length;
    nodesLink.href = nav.href({ view: 'nodes', sel: null });
    if (!list.length) return setText(nodesLine, error?.code === 'forbidden' ? NO_NODES : 'The nodes could not be read.');
    const own = [...store.pods.values()].filter((pod) => pod.node).length, room = list.reduce((sum, node) => sum + (node.maxPods || 0), 0);
    const words = list.length === 1 ? (lostNodes ? `${first.name} needs help` : `${first.name} is ready`) : lostNodes ? `${count(list.length, 'node')}, ${nodesText(list)}` : `All ${list.length} are ready`;
    return setText(nodesLine, `${words}, ${podCount(own, { maxPods: room }, readNs)}`);
  }

  function update(live) {
    const { phase, kinds } = store.status, now = ctx.now(), old = isOld(store.status);
    const states = new Map([...store.pods.values()].map((pod) => [pod, podState(pod, now, store)])), stateOf = (pod) => states.get(pod);
    // How things are does not depend on the search: `all` is the choice of a namespace, `models` is what the search leaves.
    const everything = groupsOf(store, { ...route, q: '', filter: '' }, now), models = route.q || route.filter ? groupsOf(store, route, now) : everything;
    const allCards = everything.flatMap((model) => model.cards), cards = models.flatMap((model) => model.cards), pods = allCards.flatMap((card) => card.pods);
    const reading = phase === 'loading', isLost = (pod) => stateOf(pod) === 'unknown' && store.nodes.get(pod.node)?.ready === false;
    const textOf = (pod) => stateText(pod, now, store), options = { fresh, live, now, stateOf, textOf, isLost };

    const next = settle(troubled, allCards, stateOf, now, isLost);
    clearTimeout(timer);
    timer = next === null ? null : setTimeout(() => update(false), Math.max(0, next - now) + 50);

    // With a namespace only the nodes that lost pods of it.
    const sick = [...store.nodes.values()].filter((node) => nodeState(node).tone !== 'fine' && (!route.ns || pods.some((pod) => pod.node === node.name && isLost(pod))));
    const entries = [...sick.map((node) => nodeEntry(node, allCards, isLost)), ...allCards.filter((card) => troubled.has(card.id)).map((card) => entryOf(card, options))]
      .sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name, 'en', { numeric: true }) || (a.where < b.where ? -1 : 1));
    const found = new Set([...cards.map(({ id }) => id), ...sick.filter((node) => matches('node', node, route, store, now)).map(({ name }) => `Node//${name}`)]);
    const listed = route.q ? entries.filter(({ id }) => found.has(id)) : entries, many = listed.length > MOST_ROWS;
    const broken = allCards.filter(({ id }) => troubled.get(id)?.since === null), alone = broken.filter(({ kind }) => kind === 'Pod').length;
    const waits = allCards.filter((card) => !troubled.has(card.id) && !card.pods.some(isLost) && !isSettled(card, stateOf)).length;

    setText(title, reading ? 'Reading the cluster' : titleText({ nodes: sick.length, workloads: broken.length - alone, pods: alone }, { total: pods.length, waiting: waits, ns: route.ns }));
    page.classList.toggle('overview-old', old);
    boxes.stage.run(!old);
    const changes = help.update(many && !all ? listed.slice(0, FIRST_ROWS) : listed, live, now);
    help.root.hidden = !listed.length;
    const ways = reading ? [] : breaksToTell(store, route.ns, now).map(wayEntry);
    guide.root.hidden = reading || (!pods.length && !entries.length && !ways.length);
    guide.update([...entries, ...ways, ...pods.filter((pod) => !isProblem(stateOf(pod)) && isNear(pod, store)).map(nearEntry)], calmStory(waits, store.nodes.size > 0));
    showAll.hidden = !many;
    setText(showAll, all ? 'Show less' : `Show ${listed.length - FIRST_ROWS} more`);
    match.hidden = !route.q || reading || !(models.length || listed.length);
    if (!match.hidden) setText(matchLine, matchText(route.q, { pods: cards.flatMap((card) => card.shown).length, empty: cards.filter((card) => !card.shown.length).length, nodes: listed.filter(({ kind }) => kind === 'Node').length }));

    waiting.show(!models.length && !(route.q && listed.length), reading);
    showMessage(waiting.text, reading ? 'reading' : `${route.q} ${route.ns}`, () => (reading ? [] : nothingMatches(ctx)));

    const isOpen = Boolean(systemOpen || route.ns || route.q), visible = models.filter((model) => !model.system || isOpen), wanted = new Set(visible.map((model) => model.ns));
    for (const [ns, group] of groups) if (!wanted.has(ns)) dropGroup(ns, group);
    visible.forEach((model) => updateGroup(model, options));
    for (const [place, isHere] of [[shelves, (model) => !model.system], [systemShelves, (model) => model.system]]) putInOrder(place, visible.filter(isHere).map((model) => groups.get(model.ns).root));
    updateLines(models, isOpen, sick.length, options);

    boxes.stage.change(changes);
    boxes.show();
    for (const place of allPlaces()) {
      if (place.cheers) boxes.cheer(place.row);
      place.cheers = false;
    }
    for (const row of help.rows.values()) {
      if (row.cheers) boxes.stage.cheer([row.box]);
      row.cheers = false;
    }
    select();
    ring.check(guide.current());
    if (menuOf && (!menuOf.root.isConnected || menuOf.root.hasAttribute('data-leaving'))) ctx.menu.close(); // it went to the list or to its shelf, or away
    fresh = !kinds.pod.syncs;
  }

  // ---- the gull points, and the clicks on rows and cards ----

  // The row of the problem and its box. A box that is only nearly full stands on a shelf, or behind its "+25".
  function placeOf({ id, card = id, pod }) {
    const row = help.rows.get(card), place = allPlaces().find(({ root: { dataset }, model }) => model.id === card && !('leaving' in dataset));
    return row ? [row.root, row.slot] : place ? [place.root, place.row.boxes.get(pod)?.slot].filter(Boolean) : [];
  }
  function pointTo(entry) {
    if (!entry || entry.way) return ring.clear();
    if (!placeOf(entry).length && !route.q) { // behind "Show more", or on a closed shelf of the system
      if (entry.card && !troubled.has(entry.card)) systemOpen = true; else all = true;
      update(false);
    }
    return ring.show(entry.id, placeOf(entry));
  }

  // The row or the card of an element.
  const thingOf = (target) => {
    const root = target.closest('.overview-item, .overview-place');
    return root && ([...help.rows.values()].find((row) => row.root === root) || allPlaces().find((place) => place.root === root));
  };
  function openMenu(thing) {
    const { model: { name, kind }, menuSel } = thing;
    ctx.menu.open({ anchor: thing.actions, title: [el('strong', null, name), el('span', { class: 'muted' }, ` ${kind}`)], items: objectItems(ctx, menuSel), onClose: () => { menuOf = null; } });
    if (ctx.menu.isOpen()) menuOf = thing; // a second click closes it
  }
  // One listener for all rows and cards. The boxes have their own in boxes.js.
  function onClick({ target, detail }) {
    const button = target.closest('.overview-actions, .overview-row, .overview-open'), thing = button && thingOf(button);
    if (!thing?.sel) return;
    if (button !== thing.actions) nav.go({ sel: thing.sel });
    else if (detail < 2) openMenu(thing);
  }
  // The right button, the menu key, a long press, and "m" of help.js.
  function onMenu(event) {
    const thing = !event.defaultPrevented && thingOf(event.target); // a box was first
    if (!thing?.menuSel || event.target.closest('a')) return;
    event.preventDefault();
    if (thing !== menuOf) openMenu(thing);
  }

  const allPlaces = () => [...groups.values()].flatMap((group) => [...group.places.values()]);

  function select() {
    guide.select(route.sel, isOld(store.status));
    boxes.select([...allPlaces().map((place) => place.row), ...[...help.rows.values()].map((row) => row.own)]);
    for (const { open, model } of allPlaces()) mark(open, isSame(route.sel, selOf(model)));
    for (const { button, entry } of help.rows.values()) mark(button, isSame(route.sel, entry.sel));
  }

  const offStore = store.on((changed) => {
    if (['pod', 'workload', 'service', 'ingress', 'node', 'usage', 'status'].some((kind) => changed.has(kind))) update(isNews());
  });
  const offNav = nav.on((next) => {
    const other = isOtherPick(next, route);
    route = next;
    if (other) { fresh = true; all = false; update(false); } else select();
  });
  page.addEventListener('click', ring.clear, true); // before the gull makes a new one
  page.addEventListener('click', onClick);
  page.addEventListener('contextmenu', onMenu);
  isNews();
  update(false);
  return {
    focusFirst() {
      const row = help.root.querySelector('.overview-row');
      row?.focus();
      return Boolean(row) || focusFirstBox(page);
    },
    destroy() { offStore(); offNav(); clearTimeout(timer); ring.clear(); if (menuOf) ctx.menu.close(); waiting.destroy(); boxes.destroy(); },
  };
}
