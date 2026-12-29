// The overview of design-v2: a list of what needs help, one shelf for each namespace, and single lines for system and nodes.
// A workload is in the list or on a shelf, never in both.
import { explain } from './explain.js';
import { tell, tellNear, tellNode } from './guide.js';
import { HISTORY_KINDS } from './history.js';
import { icon } from './icons.js';
import { appear, glide, motionState } from './motion.js';
import { NO_NODES, nodesText, podCount } from './nodes.js';
import { arrange, choose, createBoxes, createNews, createRow, createWaiting, focusFirstBox, isOtherPick, keyOf, nothingMatches, putInOrder, setText, showMessage } from './boxes.js';
import { actionItems } from './pop-menu.js';
import { boat } from './scene-art.js';
import { gull, scene } from './story-art.js';
import { isOld, isProblem, matches, nodeState, podsOf, podState, STATES, stateText, workloadOf, worst } from './state.js';
import { count, draw, el, longName } from './ui.js';
import { fullest, isNear } from './usage.js';

const SIZE = 42; // px, for all figures of this view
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

// Keeps `troubled` up to date: workload id -> { tone, since }. A workload comes in at once. It goes out only after CALM_MS
// without a problem, so that one that breaks again and again does not travel up and down. since: when it got fine, or null.
// Returns when the next one may go, or null.
export function settle(troubled, cards, stateOf, now) {
  let next = null;
  for (const { id, pods } of cards) {
    const problem = pods.map(stateOf).filter(isProblem), known = troubled.get(id);
    if (problem.length) troubled.set(id, { tone: STATES[worst(problem)].tone, since: null });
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

export function titleText(pods, problems, nodes = 0) {
  if (problems) return pods === 1 ? 'The pod needs help' : `${problems} of ${pods} pods ${problems === 1 ? 'needs' : 'need'} help`;
  if (nodes) return `${count(nodes, 'node')} ${nodes === 1 ? 'needs' : 'need'} help`;
  return pods === 1 ? 'The pod is fine' : pods ? `All ${pods} pods are fine` : 'No pods';
}

// Why a namespace has no shelf.
export function goneText(all, problems) {
  const help = problems === all ? `${all === 1 ? 'needs' : 'need'} help, see above` : `${all === 1 ? 'is' : 'are'} in the list above`;
  return `${all === 1 ? 'Its workload' : `All ${all} workloads`} ${help}`;
}

export const inWords = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names.join(''));

// The menu of a workload on a shelf. read() gives the workload of now, or null if it is gone: then there is no menu.
export function shelfItems(ctx, sel, read) {
  const workload = read(), show = (tab) => () => ctx.nav.go({ sel, tab });
  return workload && [
    { id: 'details', text: 'Details', icon: 'details', run: show('summary') },
    ...(HISTORY_KINDS.includes(workload.kind) ? [{ id: 'history', text: 'History', icon: 'history', run: show('history') }] : []),
    ...actionItems(ctx, workload.kind, read),
  ];
}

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

// One workload on a shelf: its boxes, its name, and one line.
function createPlace(model, { boxes, nav, openMenu }) {
  const stack = el('div', { class: 'overview-boxes', role: 'group' });
  const more = el('a', { class: 'overview-more muted number', hidden: true });
  const open = el('button', { class: 'overview-open', type: 'button', onclick: () => { const sel = selOf(place.model); if (sel) nav.go({ sel }); } }, longName(model.name));
  const actions = el('button', { class: 'button icon-only quiet overview-actions', type: 'button', title: 'Actions', 'aria-label': `Actions of ${model.name}`, 'aria-haspopup': 'menu', onclick: ({ detail }) => { if (detail < 2) openMenu(place); } }, draw(icon('dots')));
  const line = el('p', { class: 'overview-count small muted' });
  const root = el('li', { class: 'overview-place' }, el('div', { class: 'overview-stand' }, stack, more), el('div', { class: 'shelf-line' }), el('div', { class: 'overview-name' }, open, actions), line);
  const place = { root, model, open, actions, row: null, allReady: null, closed: null };
  place.row = createRow(stack, { closed: () => place.closed?.() });

  place.update = (next, options) => {
    const { fresh, live, stateOf, textOf } = options, { row } = place, { shown } = next;
    place.model = next;
    const drawn = fresh ? [] : [...row.boxes.keys()], limit = shown.length > MOST_ON_SHELF ? MOST_ON_SHELF - 1 : MOST_ON_SHELF;
    // What comes or goes is always on the shelf, and never behind the "+25".
    const chosen = choose(shown, stateOf, new Set(drawn), limit, { finished: NEWEST_FINISHED, first: (pod) => ['starting', 'warming', 'leaving'].includes(stateOf(pod)) });
    boxes.fill(row, arrange(drawn, chosen, new Set(shown.map(keyOf))), { ...options, size: SIZE });

    const text = countText(next, stateOf, textOf), rest = shown.length - chosen.length, sel = selOf(next);
    setText(line, text);
    if (open.disabled !== !sel) open.disabled = !sel;
    actions.hidden = !next.workload; // the panel does not know it either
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

// The list "what needs help". A row is one button.
function createHelp(boxes, nav) {
  const list = el('ul', { class: 'overview-help' }), rows = new Map(); // id -> row

  function createRowOf(entry) {
    const slot = el('span', { class: 'overview-figure' }), label = el('span', { class: 'overview-label' }), why = el('span', { class: 'overview-why muted' }), number = el('span', { class: 'overview-number small muted number' });
    const button = el('button', { class: 'overview-row boxes-stop', type: 'button', onclick: () => nav.go({ sel: row.entry.sel }), onpointerenter: () => row.box && boxes.stage.greet(row.box) },
      slot, el('span', { class: 'overview-who' }, el('b', null, longName(entry.name)), el('span', { class: 'muted' }, entry.where)), label, why, number);
    const row = { root: el('li', null, button), button, slot, label, why, number, entry, box: null, tone: null };
    if (entry.state) boxes.stage.add((row.box = { slot, state: entry.state, size: SIZE, still: false }));
    return row;
  }
  function remove(id, row) {
    passFocus(row.root);
    if (row.box) boxes.stage.remove(row.box);
    row.root.remove();
    rows.delete(id);
  }

  return {
    root: list, rows,
    // entries: [{ id, name, where, sel, tone, text, why, number, state, restarts }]. A node has no state, and gets a ship.
    update(entries, live) {
      const wanted = new Set(entries.map((entry) => entry.id)), changes = [], fresh = [];
      for (const [id, row] of rows) if (!wanted.has(id)) remove(id, row);
      for (const entry of entries) {
        const known = rows.get(entry.id), row = known || createRowOf(entry), before = row.entry;
        if (!known) { rows.set(entry.id, row); fresh.push(row); }
        row.entry = entry;
        if (row.box) {
          const from = known ? row.box.state : 'ready', again = known && entry.restarts > before.restarts && ['crash', 'oom'].includes(entry.state);
          if (!known || from !== entry.state || again) {
            row.box.state = entry.state;
            changes.push({ box: row.box, from, to: entry.state, group: list, quiet: !live });
            if (known && live && entry.state === 'ready') row.cheers = true;
          }
        } else if (row.tone !== entry.tone) row.slot.replaceChildren(draw(boat(entry.tone, SIZE)));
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
  const picture = el('div', { class: 'guide-picture' }), title = el('h2', null), text = el('p', null), place = el('span', { class: 'small muted number' });
  const go = el('button', { class: 'button main guide-go', type: 'button', onclick: () => nav.go({ sel: entries.find(({ id }) => id === current).sel, tab: 'summary' }) }, 'Show me what to do');
  const next = el('button', { class: 'button quiet guide-next', type: 'button', onclick: () => step() }, 'Next problem');
  const buttons = el('div', { class: 'guide-buttons' }, go, next, place);
  const bird = draw(gull(88)), caller = el('button', { class: 'guide-gull', type: 'button', onclick: call }, bird);
  // Only a click on the gull speaks. The words above also change with new data, and that would be too much to hear.
  const voice = el('div', { class: 'for-readers', 'aria-live': 'polite' });
  const root = el('section', { class: 'guide', 'aria-label': 'Guide' }, picture, el('div', { class: 'guide-says' }, caller, el('div', { class: 'guide-words' }, title, text, buttons)), voice);
  let entries = [], current = null, drawn = '', followed = null, old = false, hop = null;

  function step() {
    current = entries[(entries.findIndex(({ id }) => id === current) + 1) % entries.length].id;
    show();
  }
  function call() {
    if (entries.length) step();
    voice.replaceChildren(el('p', null, entries.length ? `${title.textContent}. ${text.textContent}` : 'All is well. I see no box that needs help.')); // a fresh element: the same words are read again
    hop?.cancel();
    hop = motionState() === 'on' && !old ? bird.animate([{ transform: 'none' }, { transform: 'translateY(-8px) rotate(-6deg)', offset: .4 }, { transform: 'scale(1.05, .94)', offset: .75 }, { transform: 'none' }], { duration: 420, easing: 'ease-out' }) : null;
    point(entries.find(({ id }) => id === current));
  }
  function show() {
    const entry = entries.find(({ id }) => id === current) || entries[0], story = entry?.story || { scene: 'ready', title: 'All is well', text: 'You have nothing to do. When a box needs help, I show you what happened and what to do.' };
    current = entry?.id ?? null;
    const key = `${current} ${story.scene}`;
    if (key !== drawn) picture.replaceChildren(draw(scene(story.scene))); // else the cartoon goes on
    drawn = key;
    setText(title, story.title);
    setText(text, story.text);
    buttons.hidden = !entry;
    go.hidden = !entry?.sel;
    next.hidden = place.hidden = entries.length < 2;
    setText(place, `${entries.indexOf(entry) + 1} of ${entries.length}`);
    const name = entries.length > 1 ? 'Show me the next problem' : entry ? 'Show me where it is' : 'Is all well?';
    if (caller.title === name) return;
    caller.title = name;
    caller.setAttribute('aria-label', name);
  }
  return {
    root,
    current: () => current,
    update(all) { entries = all.filter(({ story }) => story); show(); },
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
  const boxes = createBoxes(page, ctx), help = createHelp(boxes, nav), ring = createRing(), guide = createGuide(nav, pointTo);
  const title = el('h1', null), showAll = el('button', { class: 'button quiet overview-all', type: 'button', hidden: true, onclick: () => { all = !all; update(false); } });
  const waiting = createWaiting(), shelves = el('div', null), systemShelves = el('div', { id: 'overview-system' });
  const systemText = el('span', { class: 'muted' });
  const systemButton = el('button', { class: 'overview-show', type: 'button', 'aria-controls': 'overview-system', onclick: () => { systemOpen = !systemOpen; update(false); } });
  const system = createLine('System', systemText, systemButton);
  const nodesLine = el('span', { class: 'muted' }), nodesLink = el('a', { class: 'overview-show', 'aria-label': 'Show the nodes' }, 'Show');
  const nodes = createLine('Nodes', nodesLine, nodesLink);
  page.append(title, guide.root, help.root, showAll, waiting.root, shelves, system, systemShelves, nodes);

  const groups = new Map(), troubled = new Map(); // namespace -> its shelf; troubled: see settle()
  let route = nav.get(), fresh = true, all = false, systemOpen = false, timer = null, menuOf = null; // menuOf: the place with the open menu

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
      groups.set(ns, { root: el('section', { class: 'overview-group', 'aria-label': `Namespace ${ns}` }, el('h2', null, longName(ns)), text, shelf), text, shelf, places: new Map() });
    }
    const group = groups.get(ns), wanted = new Map(cards.filter((card) => !troubled.has(card.id)).map((card) => [card.id, card]));
    for (const [id, place] of group.places) if (!wanted.has(id)) retire(group, id, place, options);
    for (const [id, card] of wanted) {
      const place = group.places.get(id) || createPlace(card, { boxes, nav, openMenu });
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
    const { tone, since } = troubled.get(card.id);
    const sel = (card.pods.length > 1 && selOf(card)) || (pod ? { kind: 'pod', ns: pod.ns, name: pod.name } : selOf(card));
    return { id: card.id, name: card.name, where: card.ns, sel, story: pod && tell(card.name, pod, state, store, now), rank: tone === 'bad' ? 1 : 2, tone: since === null ? tone : 'fine', text, why, number, state, restarts: card.pods.reduce((sum, { restarts }) => sum + restarts, 0) };
  }

  // Nodes with a problem are on top of the list: all pods on them have it too.
  const nodeEntry = (node) => {
    const { tone, text } = nodeState(node);
    return { story: tellNode(node, { tone, text }), id: `Node//${node.name}`, name: node.name, where: 'Node', sel: { kind: 'node', ns: '', name: node.name }, rank: tone === 'bad' ? 0 : .5, tone, text, why: tone === 'bad' ? 'The node does not answer' : '', number: '', state: null, restarts: 0 };
  };

  // No problem yet, so it is not in the list. Only the gull tells it, after the problems.
  const nearEntry = (pod) => ({ id: `near/${pod.id}`, card: workloadOf(pod, store).id, pod: keyOf(pod), sel: { kind: 'pod', ns: pod.ns, name: pod.name }, story: tellNear(workloadOf(pod, store).name, fullest(pod, store)) });

  function updateLines(models, open, lostNodes) {
    const cards = models.filter((model) => model.system).flatMap((model) => model.cards), bad = cards.filter((card) => troubled.has(card.id)).length;
    system.hidden = !cards.length || Boolean(route.ns || route.q);
    setText(systemText, `${count(cards.length, 'workload')} in ${inWords(models.filter((model) => model.system).map((model) => model.ns))}, ${bad ? `${bad} in the list above` : 'all fine'}`);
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
    const models = groupsOf(store, route, now), cards = models.flatMap((model) => model.cards), shown = cards.flatMap((card) => card.shown);
    const problems = shown.filter((pod) => isProblem(stateOf(pod))).length, reading = phase === 'loading';
    const textOf = (pod) => stateText(pod, now, store), options = { fresh, live, now, stateOf, textOf };

    const next = settle(troubled, cards, stateOf, now);
    clearTimeout(timer);
    timer = next === null ? null : setTimeout(() => update(false), Math.max(0, next - now) + 50);

    const lost = route.ns || route.q ? [] : [...store.nodes.values()].filter((node) => nodeState(node).tone !== 'fine');
    const entries = [...lost.map(nodeEntry), ...cards.filter((card) => troubled.has(card.id)).map((card) => entryOf(card, options))]
      .sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name, 'en', { numeric: true }) || (a.where < b.where ? -1 : 1));
    const many = entries.length > MOST_ROWS;

    setText(title, reading ? 'Reading the cluster' : titleText(shown.length, problems, lost.length));
    page.classList.toggle('overview-old', old);
    boxes.stage.run(!old);
    const changes = help.update(many && !all ? entries.slice(0, FIRST_ROWS) : entries, live);
    help.root.hidden = !entries.length;
    guide.root.hidden = reading || !shown.length;
    guide.update([...entries, ...shown.filter((pod) => !isProblem(stateOf(pod)) && isNear(pod, store)).map(nearEntry)]);
    showAll.hidden = !many;
    setText(showAll, all ? 'Show less' : `Show all ${entries.length}`);

    waiting.show(!models.length, reading);
    showMessage(waiting.text, reading ? 'reading' : `${route.q} ${route.ns}`, () => (reading ? [] : nothingMatches(ctx)));

    const isOpen = Boolean(systemOpen || route.ns || route.q), visible = models.filter((model) => !model.system || isOpen), wanted = new Set(visible.map((model) => model.ns));
    for (const [ns, group] of groups) if (!wanted.has(ns)) dropGroup(ns, group);
    visible.forEach((model) => updateGroup(model, options));
    for (const [place, isHere] of [[shelves, (model) => !model.system], [systemShelves, (model) => model.system]]) putInOrder(place, visible.filter(isHere).map((model) => groups.get(model.ns).root));
    updateLines(models, isOpen, lost.length);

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
    if (menuOf && (!menuOf.root.isConnected || menuOf.root.hasAttribute('data-leaving'))) ctx.menu.close(); // it went to the list, or away
    fresh = !kinds.pod.syncs;
  }

  // ---- the gull points, and the menu of a shelf ----

  // The row of the problem and its box. A box that is only nearly full stands on a shelf, or behind its "+25".
  function placeOf({ id, card = id, pod }) {
    const row = help.rows.get(card), place = allPlaces().find(({ root: { dataset }, model }) => model.id === card && !('leaving' in dataset));
    return row ? [row.button, row.slot] : place ? [place.root, place.row.boxes.get(pod)?.slot].filter(Boolean) : [];
  }
  function pointTo(entry) {
    if (!entry) return ring.clear();
    if (!placeOf(entry).length) { // behind "Show all", or on a closed shelf of the system
      if (entry.card && !troubled.has(entry.card)) systemOpen = true; else all = true;
      update(false);
    }
    return ring.show(entry.id, placeOf(entry));
  }

  function openMenu(place) {
    const { id, uid, name } = place.model.workload, sel = selOf(place.model);
    const read = () => { const now = store.workloads.get(id); return now?.uid === uid ? now : null; };
    ctx.menu.open({ anchor: place.actions, title: name, items: () => shelfItems(ctx, sel, read), onClose: () => { menuOf = null; } });
    if (ctx.menu.isOpen()) menuOf = place; // a second click closes it
  }

  const allPlaces = () => [...groups.values()].flatMap((group) => [...group.places.values()]);

  function select() {
    guide.select(route.sel, isOld(store.status));
    boxes.select(allPlaces().map((place) => place.row));
    for (const { open, model } of allPlaces()) mark(open, isSame(route.sel, selOf(model)));
    for (const { button, entry } of help.rows.values()) mark(button, isSame(route.sel, entry.sel));
  }

  const offStore = store.on((changed) => {
    if (['pod', 'workload', 'node', 'usage', 'status'].some((kind) => changed.has(kind))) update(isNews());
  });
  const offNav = nav.on((next) => {
    const other = isOtherPick(next, route);
    route = next;
    if (other) { fresh = true; all = false; update(false); } else select();
  });
  page.addEventListener('click', ring.clear, true); // before the gull makes a new one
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
