// The ships of 4.5: the harbour lives here, where nothing competes with it. It stands still.
import { arrange, choose, createBoxes, createNews, createRow, createWaiting, focusFirstBox, isOtherPick, keyOf, nothingMatches, putInOrder, setText, showMessage } from './boxes.js';
import { icon } from './icons.js';
import { swap } from './motion.js';
import { objectItems } from './object-menu.js';
import { cabin, hull, wave } from './scene-art.js';
import { isOld, matches, nodeState, podState } from './state.js';
import { bytes, count, draw, el, longName } from './ui.js';
import { loadOf, NEAR, usageProblem, usedText } from './usage.js';

// The form next to colour and words.
const stateIcon = (node, tone) => (tone === 'bad' ? 'close' : node.unschedulable ? 'lock' : tone === 'warn' ? 'down' : 'check');

export const NO_NODES = 'You may not read nodes. Pods still show the name of their node.';

// "6 of 110 pods". If only one namespace is read, we do not know all pods of the node.
export const podCount = (n, node, ns) => (ns ? `${count(n, 'pod')} in ${ns}` : node.maxPods ? `${n} of ${node.maxPods} pods` : count(n, 'pod'));

export function nodesText(nodes) {
  const states = nodes.map(nodeState), of = (tone) => states.filter((state) => state.tone === tone).length;
  const parts = [of('bad') && `${of('bad')} not ready`, of('warn') && `${of('warn')} with a warning`].filter(Boolean);
  return parts.length ? parts.join(', ') : 'all ready';
}

// deck: the place for the boxes.
export function createShip(deck) {
  const actions = el('button', { class: 'button overview-actions nodes-actions', type: 'button', 'aria-haspopup': 'menu' }, 'Actions', draw(icon('chevron', 12)));
  const parts = { name: el('span', { class: 'nodes-name' }), state: el('span', { class: 'nodes-state small' }), hull: el('div', { class: 'nodes-hull' }), facts: el('p', { class: 'nodes-facts small muted number' }) };
  const water = draw(wave());
  water.classList.add('nodes-wave');
  const ship = el('div', { class: 'nodes-ship' }, draw(cabin()), deck, parts.hull);
  const root = el('article', { class: 'nodes-card' },
    el('header', { class: 'nodes-head' }, parts.name, parts.state, actions),
    el('div', { class: 'nodes-sea' }, ship, water), parts.facts);
  let shown = '';
  return {
    root,
    // load: from 0 to 1. A loaded ship lies deeper in the water.
    update(node, facts, open, load = 0) {
      const { tone, text } = nodeState(node), depth = String(Math.round(load * 10) / 10);
      if (root.dataset.load !== depth) {
        root.dataset.load = depth;
        root.style.setProperty('--load', depth);
      }
      parts.facts.classList.toggle('muted', load < NEAR);
      parts.facts.classList.toggle('tone-warn', load >= NEAR);
      if (!parts.name.firstChild) {
        parts.name.append(el('button', { class: 'nodes-open', type: 'button', onclick: open }, longName(node.name)));
        actions.setAttribute('aria-label', `Actions of ${node.name}`);
      }
      setText(parts.facts, facts);
      if (shown === tone + text) return;
      if (!shown.startsWith(tone)) swap(parts.hull, draw(hull(tone)));
      shown = tone + text;
      root.dataset.tone = tone;
      parts.state.className = `nodes-state small ${tone === 'fine' ? 'muted' : `tone-${tone}`}`;
      parts.state.replaceChildren(draw(icon(stateIcon(node, tone), 12)), text);
    },
  };
}

const SMALL_OVER = 24, MOST_ON_SHIP = 60;

export function mount(root, ctx) {
  const { store, nav } = ctx, isNews = createNews(store);
  const title = el('h1', null), note = el('p', { class: 'muted' });
  const queueText = el('h2', null), queueStack = el('div', { class: 'nodes-queue-stack', role: 'group', 'aria-label': 'Pods without a node' });
  const queue = el('section', { class: 'nodes-queue' }, queueText, queueStack);
  const fleet = el('div', { class: 'nodes-fleet' }), message = el('div', { class: 'nodes-message' }), waiting = createWaiting();
  const page = el('div', { class: 'nodes' }, el('header', { class: 'nodes-title' }, title, note), waiting.root, message, queue, fleet);
  root.append(page);

  const boxes = createBoxes(page, ctx), queueRow = createRow(queueStack, { closed: () => hideQueue() }), ships = new Map(); // node name -> ship
  let route = nav.get(), fresh = true; // fresh: draw from the beginning, without old places

  // The strip goes away after its last box went up.
  function hideQueue() { queue.hidden = !queueRow.boxes.size && !queueRow.leaving.size; }

  function addShip(name) {
    const deck = el('div', { class: 'nodes-deck', role: 'group', 'aria-label': `Pods on ${name}` });
    const more = el('span', { class: 'nodes-more small muted number' });
    const ship = { ...createShip(el('div', { class: 'nodes-deck-place' }, deck, more)), more, row: createRow(deck), size: 0 };
    ships.set(name, ship);
    return ship;
  }
  function dropShip(name, ship) {
    boxes.drop(ship.row);
    ship.root.remove();
    ships.delete(name);
  }

  function fillRow(row, pods, size, limit, options) {
    const drawn = fresh ? new Set() : new Set(row.boxes.keys());
    const chosen = choose(pods, options.stateOf, drawn, limit, { first: (pod) => !options.still(pod) });
    boxes.fill(row, arrange(fresh ? [] : [...row.boxes.keys()], chosen, new Set(pods.map(keyOf))), { size, ...options });
    return pods.length - chosen.length;
  }

  function select() {
    boxes.select([queueRow, ...[...ships.values()].map((ship) => ship.row)]);
    for (const [name, ship] of ships) ship.root.toggleAttribute('data-selected', route.sel?.kind === 'node' && route.sel.name === name);
  }

  function update(live) {
    const { phase, kinds } = store.status, now = ctx.now(), readNs = ctx.source()?.ns || '';
    const states = new Map([...store.pods.values()].map((pod) => [pod, podState(pod, now, store)])), stateOf = (pod) => states.get(pod);
    const pods = [...states.keys()].sort((a, b) => (Date.parse(a.created) || 0) - (Date.parse(b.created) || 0) || (a.name < b.name ? -1 : 1));
    const fits = new Set(pods.filter((pod) => matches('pod', pod, route, store, now)));
    const options = { live, now, stateOf, still: (pod) => !fits.has(pod) };
    const all = [...store.nodes.values()].sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
    const onNode = new Map(all.map((node) => [node.name, []]));
    for (const pod of pods) onNode.get(pod.node)?.push(pod);
    const shown = all.filter((node) => !route.q || matches('node', node, route, store, now) || onNode.get(node.name).some((pod) => fits.has(pod)));
    const forbidden = kinds.node.error?.code === 'forbidden', reading = phase === 'loading' && !all.length;

    setText(title, reading ? 'Reading the cluster' : forbidden ? 'Nodes' : count(all.length, 'node'));
    setText(note, all.length ? [nodesText(all), usageProblem(store)].filter(Boolean).join('. ') : '');
    waiting.show(reading);
    page.classList.toggle('nodes-old', isOld(store.status));
    boxes.stage.run(!isOld(store.status));
    showMessage(message, forbidden ? 'forbidden' : reading || shown.length ? '' : `none ${route.q}`, () => {
      if (forbidden) return [el('p', null, NO_NODES)];
      if (reading || shown.length) return [];
      return route.q ? nothingMatches(ctx) : [el('p', null, 'No nodes in this cluster.')];
    });

    const waits = pods.filter((pod) => !pod.node && ['noroom', 'starting', 'leaving'].includes(stateOf(pod)) && fits.has(pod));
    if (waits.length) setText(queueText, `${count(waits.length, 'pod')} waiting for a node`);
    fillRow(queueRow, waits, 32, MOST_ON_SHIP, options);
    hideQueue();

    for (const [name, ship] of ships) if (!shown.some((node) => node.name === name)) dropShip(name, ship);
    shown.forEach((node) => {
      const ship = ships.get(node.name) || addShip(node.name), own = onNode.get(node.name);
      ship.size = own.length > (ship.size === 20 ? SMALL_OVER * .9 : SMALL_OVER) ? 20 : 32;
      ship.row.stack.toggleAttribute('data-small', ship.size === 20);
      const hidden = fillRow(ship.row, own, ship.size, MOST_ON_SHIP, options);
      setText(ship.more, hidden ? `+${hidden}` : '');
      const load = loadOf(node, store), used = (share) => (load ? `, ${usedText(share)}` : '');
      const facts = [node.version, node.cpu && `${node.cpu} CPU${used(load?.cpu)}`, node.memoryMi && `${bytes(node.memoryMi)}${used(load?.mem)}`, podCount(own.length, node, readNs)].filter(Boolean).join(' · ');
      ship.update(node, facts, () => nav.go({ sel: { kind: 'node', ns: '', name: node.name } }), load?.load);
    });
    putInOrder(fleet, shown.map((node) => ships.get(node.name).root));
    boxes.show();
    select();
    fresh = !kinds.pod.syncs;
  }

  // The menu of a ship: the right button, the menu key, a long press, and "m" of help.js. The boxes have their own.
  function openMenu(event, button) {
    const root = !event.defaultPrevented && event.target.closest('.nodes-card'), name = root && [...ships].find(([, ship]) => ship.root === root)?.[0];
    if (!name) return;
    event.preventDefault();
    ctx.menu.open({ anchor: root.querySelector(button), title: name, items: objectItems(ctx, { kind: 'node', ns: '', name }) });
  }
  page.addEventListener('contextmenu', (event) => openMenu(event, event.target.closest('.nodes-actions') ? '.nodes-actions' : '.nodes-open'));
  // The buttons "Actions" of all ships
  page.addEventListener('click', (event) => { if (event.detail < 2 && event.target.closest('.nodes-actions')) openMenu(event, '.nodes-actions'); });

  const offStore = store.on((changed) => {
    if (['pod', 'node', 'usage', 'status'].some((kind) => changed.has(kind))) update(isNews());
  });
  const offNav = nav.on((next) => {
    const other = isOtherPick(next, route);
    route = next;
    if (other) { fresh = true; update(false); } else select();
  });
  isNews();
  update(false);
  return {
    focusFirst: () => focusFirstBox(page),
    destroy() { offStore(); offNav(); waiting.destroy(); boxes.destroy(); },
  };
}
