// The map: Ingress, Service and pods of a namespace, and where a way breaks. A lighthouse, a pier and boxes, with ropes between them.
// It shows only what the settings say. The rules are in ways.js, the boxes are those of boxes.js.
import { arrange, choose, createBoxes, createNews, createRow, createWaiting, isOtherPick, keyOf, putInOrder, setText, showMessage } from './boxes.js';
import { warningSign } from './figure.js';
import { foundElsewhere } from './finder.js';
import { icon } from './icons.js';
import { kindIcon } from './kind-icons.js';
import { lighthouse, parcel, pier, ropeOf, ropesSvg } from './map-art.js';
import { motionState } from './motion.js';
import { objectItems } from './object-menu.js';
import { wave } from './scene-art.js';
import { isOld, podState } from './state.js';
import { patchChildren } from './patch.js';
import { announce, count, draw, el } from './ui.js';
import { hasTls, hostText, isRead, partsOf, pathText, portsText, waysOf, wayText } from './ways.js';

const BOX = 44; // px
const MOST_BOXES = 4, MOST_RULES = 5;
const MOST_WAYS = 8, FIRST_WAYS = 6; // more than 8 ways in a namespace: 6 and a button
const MOST_SHOWN = 3; // so many parcels run, one after the other
const POINT_MS = 90; // the pointer only passes by

// ---- pure parts, tested in test/web/ways.test.js ----

// models: see waysOf().
export function titleOf(models, { ns, canSee = true }) {
  const broken = models.reduce((sum, model) => sum + model.broken, 0), spaces = models.filter((model) => model.broken).length, all = models.reduce((sum, model) => sum + model.all.length, 0);
  if (!all) return ns ? `No services in ${ns}` : 'No services in this cluster';
  if (broken) return `${count(broken, 'broken way')} in ${ns || (spaces === 1 ? models.find((model) => model.broken).ns : `${spaces} namespaces`)}`;
  return canSee ? `No broken way${ns ? ` in ${ns}` : ''}` : `The ways${ns ? ` in ${ns}` : ''}, as far as they can be read`;
}

// The ways that are drawn. In one namespace all of them, in all namespaces only the broken, the found and the chosen ones.
export function drawnWays({ ways, all }, { ns, q, sel }, isOpen) {
  const isChosen = (way) => Boolean(partsOf(way, sel)), wanted = ns || q ? ways : ways.filter(({ breaks }) => breaks.length);
  const cut = wanted.length > MOST_WAYS && !isOpen ? wanted.slice(0, FIRST_WAYS) : wanted, chosen = all.filter((way) => isChosen(way) && !cut.includes(way));
  return { ways: [...cut, ...chosen], more: wanted.length > MOST_WAYS ? wanted.length - FIRST_WAYS : 0 };
}

// Why there are no lighthouses, or ''.
export function ingressNote(store) {
  const { synced, syncs, error } = store.status.kinds.ingress;
  if (['forbidden', 'outside'].includes(error?.code)) return 'You may not read Ingresses here, so the map starts at the services.';
  if (error && !syncs) return 'The Ingresses could not be read, so the map starts at the services.';
  return synced || syncs ? '' : 'Reading the Ingresses...';
}

// ---- parts of a way ----

const mark = (node, on) => { if (on) node.setAttribute('aria-current', 'true'); else node.removeAttribute('aria-current'); };
const ring = (part) => el('span', { class: 'map-ring', 'data-ring': part });
const nameOf = (name) => el('span', { class: 'map-name', title: name }, name); // no hash at its end, so the start is the important part
const muted = (text, more = '') => el('span', { class: `muted ${more}` }, text);

// The words are drawn again only when they are other ones, so that a button in them keeps the focus.
function fillWords(card, content, key = JSON.stringify(content.map((node) => node && (node.outerHTML ?? node)))) {
  if (card.key === key) return;
  card.key = key;
  card.words.replaceChildren(...content.filter(Boolean));
}

function createCard(kind, name, part) {
  const open = el('button', { class: 'map-open boxes-stop', type: 'button', 'aria-keyshortcuts': 'M' }, nameOf(name), draw(icon('chevron', 12)));
  const art = el('span', { class: 'map-picture' }), words = el('div', { class: 'map-words' }), wrong = { key: '', words: el('div', { class: 'map-words map-wrong' }) };
  return { kind, open, art, words, wrong, key: '', look: null, root: el('div', { class: `map-card map-${kind}`, 'data-part': part }, art, el('div', { class: 'map-text' }, open, words), wrong.words) };
}
function setArt(card, look, svg) {
  if (card.look === look) return;
  card.look = look;
  card.art.replaceChildren(draw(svg()));
}

const lock = () => el('span', { class: 'map-tls', title: 'With TLS' }, draw(icon('lock', 12)), el('span', { class: 'for-readers' }, 'with TLS'));
const helpButton = ({ sel }) => el('button', { class: 'button map-help', type: 'button', 'data-sel': JSON.stringify(sel) }, 'Show me what to do');
const breakLine = (text) => el('p', { class: 'map-break' }, draw(warningSign()), el('span', null, text));

// A lighthouse with one line for each path. A rope starts at each line.
function updateHouse(card, ingress, way) {
  const links = way.links.filter((link) => link.ingress === ingress.id), broken = links.filter(({ code }) => code), hosts = new Set(links.map(({ rule }) => rule.host));
  const drawn = links.length > MOST_RULES ? [...new Set([...broken, ...links])].slice(0, MOST_RULES - 1).sort((a, b) => links.indexOf(a) - links.indexOf(b)) : links;
  const one = hosts.size === 1 ? links[0].rule.host : null, rest = links.length - drawn.length;
  card.sel = { kind: 'ingress', ns: ingress.ns, name: ingress.name };
  card.drawn = new Set(drawn.map(({ id }) => id));
  card.open.setAttribute('aria-label', `${ingress.name}, Ingress, ${count(links.length, 'path')}`);
  setArt(card, String(links.length > broken.length), () => lighthouse(links.length > broken.length));
  const host = (name) => el('span', { class: 'map-host', title: hostText({ host: name }) }, hostText({ host: name }));
  fillWords(card, [
    one !== null ? el('p', { class: 'map-line-of muted' }, host(one), hasTls(ingress, one) && lock()) : null,
    !links.length ? el('p', { class: 'muted' }, 'It has no rules, so it leads nowhere') : null,
    ...drawn.map((link) => el('p', { class: 'map-rule', 'data-part': `link ${link.id}` },
      el('span', { class: 'map-path', title: `${hostText(link.rule)} ${pathText(link.rule)}` }, one === null && [host(link.rule.host), hasTls(ingress, link.rule.host) && lock()], el('span', null, pathText(link.rule))),
      el('span', { class: 'map-leads muted' }, `to ${link.name || 'something else'}`), ring(`link ${link.id}`))),
    rest > 0 ? el('p', { class: 'muted small' }, `and ${count(rest, 'more path')}`) : null,
  ]);
}

// What stands on the pier: type, address and ports, and what is wrong with the way to it.
function updatePier(card, stop, way) {
  const { service, state } = stop, isMissing = state === 'missing', isHidden = !service && !isMissing;
  const wrong = way.breaks.filter(({ code, stop: id }) => id === stop.id && (code === 'noservice' || code === 'noport'));
  const outside = service?.external.join(', ');
  card.sel = service ? { kind: 'service', ns: stop.ns, name: stop.name } : null;
  if (card.open.disabled === Boolean(service)) card.open.disabled = !service;
  card.root.toggleAttribute('data-broken', wrong.length > 0);
  card.root.toggleAttribute('data-ghost', !service);
  card.open.setAttribute('aria-label', `${stop.name}, Service, ${[...wrong.map(({ text }) => text), stop.text].filter(Boolean).join(', ')}`);
  setArt(card, isMissing ? 'missing' : isHidden ? 'hidden' : '', () => pier(isMissing ? 'missing' : isHidden ? 'hidden' : ''));
  fillWords(card, [
    service && el('p', { class: 'muted map-ports', title: portsText(service) }, service.ports.length ? `${service.ports.length === 1 ? 'Port' : 'Ports'} ${service.ports.map(({ port }) => port).join(', ')}` : service.type),
    outside && el('p', { class: 'muted map-outside', title: outside }, `${service.type === 'ExternalName' ? 'Goes to' : 'Also at'} ${outside}`),
    !service && el('p', { class: 'muted' }, isMissing ? 'Nothing is here' : stop.text),
  ]);
  fillWords(card.wrong, wrong.length ? [...wrong.map(({ text }) => breakLine(text)), helpButton(wrong[0])] : []);
  card.root.toggleAttribute('data-alone', !way.links.some((link) => link.stop === stop.id));
}

// ---- the view ----

export function mount(root, ctx) {
  const { store, nav } = ctx, isPodNews = createNews(store);
  const page = el('div', { class: 'map' });
  root.append(page);
  const boxes = createBoxes(page, ctx), waiting = createWaiting();
  const title = el('h1', null), note = el('p', { class: 'map-note' }, 'How a request finds its pods. This is what the settings say, the traffic is not measured.'), missing = el('p', { class: 'map-refused', hidden: true });
  const matchLine = el('span', { role: 'status' }), match = el('div', { class: 'overview-match', hidden: true }, matchLine, el('button', { class: 'button quiet', type: 'button', onclick: () => nav.go({ q: '' }) }, 'Clear search'));
  const tiles = el('ul', { class: 'map-tiles' }), fineTiles = el('ul', { class: 'map-tiles' }), fine = el('section', { class: 'map-fine', 'aria-label': 'Namespaces without a broken way' }, el('h2', null, 'No broken way'), fineTiles), calm =el('div', { class: 'map-calm', hidden: true });
  const head = (kind, plain, text) => el('div', null, draw(kindIcon(kind, 24)), el('div', null, el('b', null, plain), muted(kind === 'Pod' ? 'Pods' : kind, 'small'), el('p', { class: 'small muted' }, text)));
  const heads = el('div', { class: 'map-heads' }, head('Ingress', 'Lighthouse', 'shows requests from outside the way in'), head('Service', 'Pier', 'one fixed place in front of the pods'), head('Pod', 'Boxes', 'do the work and give the answer'));
  const harbour = el('div', { class: 'map-harbour' });
  page.append(title, note, missing, match, tiles, calm, waiting.root, heads, harbour, fine);

  const groups = new Map(), opened = new Set(); // namespace -> its part of the page. opened: namespaces with all their ways
  let route = nav.get(), fresh = true, models = [], syncs = '', menuOf = null;
  let pointed = null, pointTimer = null, tour = null; // pointed: the thing under the pointer or with the focus. tour: the parcels that run now

  // ---- one way ----

  function createStop(stop) {
    const stack = el('div', { class: 'map-boxes', role: 'group' }), more = el('a', { class: 'overview-more muted number', hidden: true }), words = el('div', { class: 'map-words' });
    const stand = el('div', { class: 'map-stand' }, stack, more), empty = el('span', { class: 'map-nobody', hidden: true, 'aria-hidden': 'true' }, '?');
    const card = createCard('pier', stop.name, null), quay = el('div', { class: 'map-card map-quay' }, ring(`in ${stop.id}`), empty, stand, words);
    card.root.append(ring(`stop ${stop.id}`), ring(`out ${stop.id}`));
    return { card, quay, stack, more, stand, empty, words, key: '', row: createRow(stack), root: el('div', { class: 'map-stop', 'data-part': `stop ${stop.id}` }, card.root, quay) };
  }

  function updateStop(place, stop, way, options) {
    const { live, stateOf } = options, { row, quay, more, empty, card } = place, { sel } = route;
    updatePier(card, stop, way);
    const drawn = options.fresh ? [] : [...row.boxes.keys()], limit = stop.pods.length > MOST_BOXES ? MOST_BOXES - 1 : MOST_BOXES;
    const isChosen = (pod) => sel?.kind === 'pod' && sel.ns === pod.ns && sel.name === pod.name;
    const chosen = choose(stop.pods, stateOf, new Set(drawn), limit, { first: (pod) => isChosen(pod) || ['starting', 'warming'].includes(stateOf(pod)) });
    boxes.fill(row, arrange(drawn, chosen, new Set(stop.pods.map(keyOf))), { ...options, live, size: BOX });
    const rest = stop.pods.length - chosen.length, isMissing = stop.state === 'missing' || !stop.service, own = way.breaks.find(({ stop: id, code }) => id === stop.id && code === stop.code), on = chosen.find(isChosen);
    quay.hidden = isMissing;
    quay.toggleAttribute('data-broken', Boolean(stop.code));
    quay.toggleAttribute('data-ghost', !stop.pods.length);
    quay.dataset.state = stop.state;
    empty.hidden = stop.pods.length > 0;
    setText(empty, stop.state === 'asleep' ? 'z' : '?');
    place.stand.hidden = !stop.pods.length;
    place.stack.setAttribute('aria-label', `Pods of ${stop.name}`);
    more.hidden = !rest;
    if (rest) {
      setText(more, `+${rest}`);
      more.title = `Show the details of ${stop.name}, with all ${stop.pods.length} pods`;
      more.setAttribute('aria-label', more.title);
      more.href = nav.href({ sel: { kind: 'service', ns: stop.ns, name: stop.name } });
    }
    fillWords(place, stop.code ? [breakLine(stop.text), helpButton(own)] : [el('p', { class: 'muted' }, stop.text),
      on?.node && el('p', { class: 'map-ship' }, draw(kindIcon('Node', 16)), el('span', null, 'on the ship ', el('a', { href: nav.href({ sel: { kind: 'node', ns: '', name: on.node }, tab: 'summary' }) }, on.node)))]);
  }

  function createWay() {
    const houses = el('div', { class: 'map-houses' }), stops = el('div', { class: 'map-stops' }), none = el('p', { class: 'map-none small muted' }, 'No Ingress points here');
    return { root: el('li', { class: 'map-way' }, houses, stops), houses, stops, none, cards: new Map(), places: new Map(), model: null };
  }

  function updateWay(way, model, options) {
    way.model = model;
    const { cards, places } = way, wanted = new Set(model.ingresses.map(({ id }) => id)), stopIds = new Set(model.stops.map(({ id }) => id));
    for (const [id, card] of cards) if (!wanted.has(id)) { card.root.remove(); cards.delete(id); }
    for (const [id, place] of places) if (!stopIds.has(id)) { boxes.drop(place.row); place.root.remove(); places.delete(id); }
    for (const ingress of model.ingresses) {
      if (!cards.has(ingress.id)) cards.set(ingress.id, createCard('house', ingress.name, `ingress ${ingress.id}`));
      updateHouse(cards.get(ingress.id), ingress, model);
    }
    for (const stop of model.stops) {
      if (!places.has(stop.id)) places.set(stop.id, createStop(stop));
      updateStop(places.get(stop.id), stop, model, options);
    }
    putInOrder(way.houses, model.ingresses.length ? model.ingresses.map(({ id }) => cards.get(id).root) : [way.none]);
    if (model.ingresses.length) way.none.remove();
    putInOrder(way.stops, model.stops.map(({ id }) => places.get(id).root));
    way.root.toggleAttribute('data-broken', model.breaks.length > 0);
  }
  const dropWay = (group, id, way) => {
    if (way.root.contains(document.activeElement)) document.getElementById('view').focus({ preventScroll: true });
    for (const place of way.places.values()) boxes.drop(place.row);
    way.root.remove();
    group.ways.delete(id);
  };

  // ---- one namespace ----

  const resized = new ResizeObserver((entries) => entries.forEach(({ target }) => { const group = [...groups.values()].find(({ scene }) => scene === target); if (group) drawRopes(group); }));

  function createGroup(ns) {
    const list = el('ul', { class: 'map-ways' }), scene = el('div', { class: 'map-scene' }, list);
    const more = el('button', { class: 'button map-more', type: 'button', hidden: true, onclick: () => { if (!opened.delete(ns)) opened.add(ns); update(false); } });
    const name = el('h2', null, draw(kindIcon('Namespace', 24)), el('a', { title: `Show only ${ns}` }, nameOf(ns)));
    resized.observe(scene);
    return { ns, root: el('section', { class: 'map-group', 'aria-label': `Namespace ${ns}` }, name, scene, more, el('div', { class: 'map-water' }, draw(wave()))), name, list, scene, more, ropes: null, runs: new Map(), layout: '', ways: new Map() };
  }

  function updateGroup(model, options) {
    const { ns } = model, isOpen = opened.has(ns), { ways, more } = drawnWays(model, route, isOpen);
    if (!groups.has(ns)) groups.set(ns, createGroup(ns));
    const group = groups.get(ns), wanted = new Set(ways.map(({ id }) => id));
    for (const [id, way] of group.ways) if (!wanted.has(id)) dropWay(group, id, way);
    for (const way of ways) {
      if (!group.ways.has(way.id)) group.ways.set(way.id, createWay());
      updateWay(group.ways.get(way.id), way, options);
    }
    putInOrder(group.list, ways.map(({ id }) => group.ways.get(id).root));
    group.name.hidden = Boolean(route.ns);
    group.name.querySelector('a').href = nav.href({ ns, q: '' });
    group.root.classList.toggle('map-only-services', !ways.some(({ ingresses }) => ingresses.length));
    group.more.hidden = !more;
    const hidden = isOpen ? 0 : model.ways.slice(FIRST_WAYS).filter(({ breaks }) => breaks.length).length;
    setText(group.more, isOpen ? 'Show less' : `Show ${more} more${hidden ? `, ${hidden} of them broken` : ''}`);
  }
  function dropGroup(ns, group) {
    for (const [id, way] of group.ways) dropWay(group, id, way);
    resized.unobserve(group.scene);
    group.root.remove();
    groups.delete(ns);
  }

  // ---- ropes: measured only when the layout or the data changed ----

  // Without the moves of animations.
  function spotOf(node, scene) {
    let x = node.offsetWidth / 2, y = node.offsetHeight / 2;
    for (let at = node; at && at !== scene; at = at.offsetParent) { x += at.offsetLeft; y += at.offsetTop; }
    return [x, y];
  }

  function wantedRopes(group) {
    const ropes = [];
    for (const { model, cards } of group.ways.values()) {
      const isDrawn = (link) => cards.get(link.ingress).drawn.has(link.id);
      for (const link of model.links.filter(isDrawn)) ropes.push({ part: `link ${link.id}`, from: `link ${link.id}`, to: `stop ${link.stop}`, state: link.state });
      for (const stop of model.stops) if (stop.service) ropes.push({ part: `stop ${stop.id}`, from: `out ${stop.id}`, to: `in ${stop.id}`, state: stop.state });
    }
    return ropes;
  }

  // changed: the ropes that broke or healed just now may move once.
  function drawRopes(group, live = false) {
    const { scene } = group, rings = new Map([...scene.querySelectorAll('[data-ring]')].map((node) => [node.dataset.ring, node]));
    if (!rings.size || ![...rings.values()].some((node) => node.offsetWidth)) { group.ropes?.remove(); group.ropes = null; group.layout = ''; group.runs.clear(); return; } // the narrow list has no ropes
    const ropes = wantedRopes(group).map((rope) => {
      const from = spotOf(rings.get(rope.from), scene), to = spotOf(rings.get(rope.to), scene);
      return { ...rope, ...ropeOf(from, to, rope.state === 'broken') };
    });
    const layout = JSON.stringify([scene.clientWidth, scene.clientHeight, ropes]);
    if (layout === group.layout) return;
    const before = group.runs, svg = draw(ropesSvg(ropes, scene.clientWidth, scene.clientHeight));
    ropes.forEach((rope, i) => { svg.children[i].dataset.part = rope.part; });
    group.ropes?.remove();
    scene.prepend(svg);
    Object.assign(group, { ropes: svg, layout, runs: new Map(ropes.map((rope) => [rope.part, rope])) });
    light();
    if (!live || motionState() !== 'on') return;
    const changed = ropes.map((rope, i) => ({ rope, node: svg.children[i], was: before.get(rope.part)?.state })).filter(({ rope, was }) => was && was !== rope.state && [was, rope.state].includes('broken'));
    changed.slice(0, 2).forEach(({ rope, node }) => (rope.state === 'broken' ? snap(node) : tie(node)));
  }

  function snap(node) {
    node.querySelector('.map-snap').animate([{ transform: 'scale(0)' }, { transform: 'scale(1.6)', offset: .5 }, { transform: 'none' }], { duration: 600, easing: 'ease-out' });
  }
  function tie(node) {
    const cord = node.querySelector('.map-cord'), length = cord.getTotalLength();
    cord.animate([{ strokeDasharray: `${length} ${length}`, strokeDashoffset: length }, { strokeDasharray: `${length} ${length}`, strokeDashoffset: 0 }], { duration: 700, easing: 'ease-out' });
  }

  // ---- bright and pale ----

  const allWays = () => [...groups.values()].flatMap((group) => [...group.ways.values()].map((way) => ({ group, way })));

  // The way of what the user points to, else that of the chosen object. Only the opacity changes.
  function light() {
    const sel = pointed || tour?.sel || route.sel, lit = sel && allWays().map(({ way }) => partsOf(way.model, sel)).filter(Boolean), on = new Set(lit?.flatMap((parts) => [...parts]));
    page.classList.toggle('map-lit', on.size > 0);
    for (const node of page.querySelectorAll('[data-part]')) node.toggleAttribute('data-on', on.has(node.dataset.part));
  }

  // What an element stands for: { sel, name, kind, anchor }, or null.
  function thingOf(target) {
    const card = target.closest?.('.map-card'), found = card && allWays().flatMap(({ way }) => [...way.cards.values(), ...[...way.places.values()].map((place) => place.card)]).find((one) => one.root === card);
    return found?.sel ? { sel: found.sel, name: found.sel.name, kind: found.kind === 'house' ? 'Ingress' : 'Service', anchor: found.open } : null;
  }
  function selAt(target) {
    const thing = thingOf(target), quay = !thing && target.closest?.('.map-quay')?.closest('.map-stop')?.dataset.part.slice(5);
    return thing ? thing.sel : quay ? { kind: 'service', ns: quay.slice(0, quay.indexOf('/')), name: quay.slice(quay.indexOf('/') + 1) } : null;
  }
  function onPoint({ target, type }) {
    const next = type === 'pointerover' || target.matches(':focus-visible') ? selAt(target) : null;
    clearTimeout(pointTimer);
    if (JSON.stringify(next) === JSON.stringify(pointed)) return;
    pointTimer = setTimeout(() => { pointed = next; light(); }, POINT_MS);
  }
  function onLeave() { clearTimeout(pointTimer); if (pointed) pointTimer = setTimeout(() => { pointed = null; light(); }, POINT_MS); }

  // ---- a parcel runs along the way, once ----

  function stopTour() {
    tour?.stop();
    tour = null;
  }

  function showWay(sel) {
    const found = allWays().find(({ way }) => partsOf(way.model, sel));
    if (!found) return;
    stopTour();
    const { group, way: { model } } = found, parts = partsOf(model, sel);
    announce(wayText(model, parts));
    const own = { sel, isOn: true, move: null, crate: null };
    own.stop = () => { own.isOn = false; own.move?.cancel(); own.crate?.remove(); };
    tour = own;
    light();
    const stops = model.stops.filter(({ id }) => parts.has(`stop ${id}`)), runs = stops.flatMap((stop) => legsOf(model, stop, parts, group)).slice(0, MOST_SHOWN);
    run(own, group, runs).then(() => { if (tour === own) { own.stop(); tour = null; light(); } });
  }
  // The ropes of one run: from the lighthouse to the pier, then to the boxes. It ends at a break.
  function legsOf({ links }, stop, parts, group) {
    const own = links.filter((link) => link.stop === stop.id && parts.has(`link ${link.id}`) && group.runs.has(`link ${link.id}`)), first = own.find(({ code }) => code) || own[0];
    const legs = [first && group.runs.get(`link ${first.id}`), first?.code ? null : group.runs.get(`stop ${stop.id}`)].filter(Boolean);
    return legs.length ? [legs] : [];
  }

  async function run(own, group, runs) {
    if (motionState() !== 'on' || !runs.length) { await new Promise((done) => { setTimeout(done, 1500); }); return; }
    boxes.stage.run(false); // one thing moves at a time
    own.crate = el('span', { class: 'map-parcel' }, draw(parcel()));
    group.scene.append(own.crate);
    const play = (node, frames, options) => { own.move = node.animate(frames, { fill: 'forwards', ...options }); return own.move.finished.catch(() => { own.isOn = false; }); };
    for (const legs of runs) {
      for (const leg of legs) {
        if (!own.isOn) break;
        own.crate.getAnimations().forEach((animation) => animation.cancel());
        own.crate.style.offsetPath = `path("${leg.run}")`;
        await play(own.crate, [{ offsetDistance: '0%', opacity: 1 }, { offsetDistance: '100%', opacity: 1 }], { duration: leg.state === 'broken' ? 700 : 900, easing: 'ease-in-out' });
        if (own.isOn && leg.state === 'broken') await play(own.crate, [{ offsetDistance: '100%', translate: '0 0', rotate: '0deg', opacity: 1 }, { offsetDistance: '100%', translate: '8px 26px', rotate: '50deg', opacity: 1, offset: .7 }, { offsetDistance: '100%', translate: '10px 40px', rotate: '70deg', opacity: 0 }], { duration: 750, easing: 'ease-in' });
      }
    }
    if (tour === own) boxes.stage.run(!isOld(store.status));
  }

  // ---- tiles: one for each namespace ----

  function tileOf({ ns, all, broken }) {
    const houses = all.reduce((sum, way) => sum + way.ingresses.length, 0), piers = all.reduce((sum, way) => sum + way.stops.filter(({ service }) => service).length, 0);
    return el('li', { 'data-key': ns }, el('a', { class: `map-tile boxes-stop${broken ? ' map-tile-broken' : ''}`, href: nav.href({ ns, sel: null }) },
      el('b', null, nameOf(ns)), broken > 0 && el('span', { class: 'map-tile-state' }, draw(warningSign()), count(broken, 'broken way')),
      el('span', { class: 'map-tile-count small muted number' },
        isRead(store, 'ingress') && el('span', { title: `${houses} ${houses === 1 ? 'Ingress' : 'Ingresses'}` }, draw(kindIcon('Ingress', 16)), String(houses)),
        el('span', { title: count(piers, 'service') }, draw(kindIcon('Service', 16)), String(piers)))));
  }
  // The broken ones are on top. The others come after the drawing, so that a break is the first thing to see.
  function drawTiles() {
    const list = route.ns ? [] : models.filter(({ all }) => all.length), broken = list.filter((model) => model.broken), others = list.filter((model) => !model.broken);
    tiles.hidden = !broken.length;
    fine.hidden = !others.length;
    patchChildren(tiles, broken.map(tileOf));
    patchChildren(fineTiles, others.map(tileOf));
    setText(fine.firstElementChild, !isRead(store, 'pod') ? 'Not all is known here' : broken.length ? 'No broken way' : 'Choose a namespace');
  }

  // ---- everything ----

  function isNews() {
    const { kinds } = store.status, now = ['pod', 'service', 'ingress'].map((kind) => kinds[kind].syncs).join(), isSame = now === syncs;
    syncs = now;
    return isPodNews() && isSame;
  }

  function update(live) {
    const now = ctx.now(), old = isOld(store.status), reading = store.status.phase === 'loading' && !(store.status.kinds.service.syncs && store.status.kinds.pod.syncs);
    const states = new Map(), stateOf = (pod) => { if (!states.has(pod)) states.set(pod, podState(pod, now, store)); return states.get(pod); };
    models = reading ? [] : waysOf(store, route, now);
    const options = { fresh, live: live && !fresh, now, stateOf }, all = models.reduce((sum, model) => sum + model.all.length, 0), found = models.reduce((sum, model) => sum + model.ways.length, 0);
    const text = ingressNote(store), canRead = isRead(store, 'service') || !store.status.kinds.service.error;

    page.classList.toggle('map-old', old);
    if (!tour) boxes.stage.run(!old);
    setText(title, reading ? 'Reading the cluster' : canRead ? titleOf(models, { ns: route.ns, canSee: isRead(store, 'pod') }) : 'No map without services');
    note.hidden = reading || !all;
    missing.hidden = reading || !text || !canRead; // without services there is no map at all, and that has its own words
    setText(missing, text);
    match.hidden = !route.q || reading || !found;
    if (!match.hidden) setText(matchLine, `${count(found, 'way')} ${found === 1 ? 'matches' : 'match'} "${route.q}"`);
    drawTiles();

    const visible = models.filter((model) => drawnWays(model, route, true).ways.length), wanted = new Set(visible.map(({ ns }) => ns));
    for (const [ns, group] of groups) if (!wanted.has(ns)) dropGroup(ns, group);
    for (const model of visible) updateGroup(model, options);
    putInOrder(harbour, visible.map(({ ns }) => groups.get(ns).root));
    heads.hidden = !visible.length;
    heads.classList.toggle('map-only-services', visible.every(({ ns }) => groups.get(ns).root.classList.contains('map-only-services')));

    calm.hidden = reading || visible.length > 0 || !all;
    if (!calm.hidden) showMessage(calm, `${route.q} ${route.ns}`, () => (route.q ? [el('p', null, `No way matches "${route.q}".`), foundElsewhere(ctx, 'map', route.q), el('button', { class: 'button', type: 'button', onclick: () => nav.go({ q: '' }) }, 'Clear search')].filter(Boolean)
      : [draw(lighthouse(true)), el('p', null, 'Nothing is broken, so only the namespaces are here. Choose one to see its ways.')]));
    waiting.show(reading || !all, reading);
    showMessage(waiting.text, reading ? 'reading' : `${route.ns} ${canRead}`, () => (reading ? [] : [el('p', null, canRead ? `There is no Ingress and no Service${route.ns ? ` in ${route.ns}` : ''}. Pods can run without them.` : 'You may not read Services here, so nobody can draw the ways.')]));

    boxes.show();
    for (const group of groups.values()) drawRopes(group, options.live);
    select();
    if (menuOf && !menuOf.isConnected) ctx.menu.close();
    fresh = false;
  }

  function select() {
    const { sel } = route, isChosen = (card) => Boolean(sel && card.sel) && card.sel.kind === sel.kind && card.sel.ns === sel.ns && card.sel.name === sel.name;
    for (const { way } of allWays()) for (const card of [...way.cards.values(), ...[...way.places.values()].map((place) => place.card)]) {
      const on = isChosen(card);
      mark(card.open, on);
      card.root.toggleAttribute('data-chosen', on);
    }
    boxes.select(allWays().flatMap(({ way }) => [...way.places.values()].map((place) => place.row)));
    light();
  }

  // ---- clicks and keys. The boxes have their own in boxes.js ----

  function openMenu({ sel, name, kind, anchor }) {
    const items = objectItems(ctx, sel);
    ctx.menu.open({
      anchor, title: [el('strong', null, name), muted(` ${kind}`)], onClose: () => { menuOf = null; },
      items: () => { const own = items(); return own && [{ id: 'way', text: 'Show the way', icon: 'way', run: () => showWay(sel) }, ...own]; },
    });
    if (ctx.menu.isOpen()) menuOf = anchor;
  }
  function onClick(event) {
    const { target, detail } = event, help = target.closest('.map-help'), button = target.closest('.map-open'), thing = button && thingOf(button);
    if (help) return nav.go({ sel: JSON.parse(help.dataset.sel), tab: 'summary' });
    if (!thing) return undefined;
    if (detail === 1) { if (thing.anchor !== menuOf) showWay(thing.sel); return openMenu(thing); } // a second slow click only closes the menu
    ctx.menu.close();
    return nav.go({ sel: thing.sel, tab: 'summary' }); // Enter, and the second click of a double click
  }
  function onMenu(event) {
    const thing = !event.defaultPrevented && !event.target.closest('a') && thingOf(event.target);
    if (!thing) return;
    event.preventDefault();
    if (thing.anchor !== menuOf) openMenu(thing);
  }

  const offStore = store.on((changed) => {
    if (['pod', 'workload', 'service', 'ingress', 'node', 'usage', 'status'].some((kind) => changed.has(kind))) update(isNews());
  });
  const offNav = nav.on((next) => {
    if (next.view !== 'map') return;
    const other = isOtherPick(next, route), chosen = JSON.stringify(next.sel) !== JSON.stringify(route.sel);
    route = next;
    if (other) { fresh = true; stopTour(); pointed = null; }
    if (other || chosen) update(false);
    if (chosen) page.querySelector('.map-card[data-chosen]')?.scrollIntoView({ block: 'nearest' });
  });
  const listeners = { pointerover: onPoint, pointerleave: onLeave, focusin: onPoint, focusout: onLeave, click: onClick, contextmenu: onMenu };
  for (const [name, fn] of Object.entries(listeners)) page.addEventListener(name, fn);
  isNews();
  update(false);

  return {
    focusFirst() {
      const first = harbour.querySelector('.map-open:not(:disabled)') || page.querySelector('.map-tile');
      first?.focus();
      return Boolean(first);
    },
    destroy() { offStore(); offNav(); clearTimeout(pointTimer); stopTour(); if (menuOf) ctx.menu.close(); resized.disconnect(); waiting.destroy(); boxes.destroy(); },
  };
}
