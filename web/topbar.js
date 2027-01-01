// The top bar of 4.1. Under 800 px it has a second row, with the namespace, the motion switch, the theme button and the help.
// mount() returns also focusSearch(), openClusters() and openNamespaces(), for the shortcuts of 3.3.
import { writeLock } from './action-dialog.js';
import { DEMO } from './app.js';
import { icon } from './icons.js';
import { wheel } from './kind-icons.js';
import { eventGroups } from './lists-columns.js';
import { motionState, onMotion, play, setMotion } from './motion.js';
import { APP_NAME } from './name.js';
import { FINDER_KEY } from './nav.js';
import { clusterList, grayRows, namespaceList } from './picker.js';
import { matches } from './state.js';
import { draw, el, longName, menu, setTheme, theme } from './ui.js';
import { unlockText } from './unlock.js';
import { waysOf } from './ways.js';

const LINKS = {
  down: ['off', 'Not connected'], login: ['off', 'Login needed'], stale: ['off', 'Old data'], noanswer: ['off', 'No answer'],
  namespace: ['on', 'Partly live'], loading: ['wait', 'Reading'], partly: ['on', 'Partly live'], live: ['on', 'Live'],
};
const TYPING_MS = 120; // browsers allow only some changes of the address in a short time
const SEARCHED = { workloads: ['workload', 'workloads'], services: ['service', 'services'], events: ['event', 'events'], configmaps: ['', 'ConfigMaps'] }; // all other views show pods. configmaps.js counts its own rows

// The only wheel of the page. It moves only when the connection changes.
function createWheel(size) {
  const place = el('span', { class: 'topbar-wheel' });
  let link = null, moving = null;
  const turn = () => { moving?.cancel(); moving = link === 'wait' ? play(place.firstChild, 'turn') : null; };
  return {
    place, turn,
    show(next) {
      if (next === link) return;
      const before = link;
      link = next;
      place.replaceChildren(draw(wheel(link, size)));
      turn();
      if (link === 'on' && before === 'wait') play(place.firstChild, 'settle');
      if (link === 'off' && before) play(place.firstChild, 'slip');
    },
  };
}

function lockText(ctx) {
  const lock = writeLock(ctx), { context } = ctx.nav.get();
  if (lock !== 'open') {
    const { title, text, command } = unlockText(lock, context);
    return [el('h3', null, title), el('p', null, text), command && el('code', null, command)].filter(Boolean);
  }
  if (context === DEMO) return [el('h3', null, 'Changes allowed'), el('p', null, 'This cluster is pretend. Nothing real changes.')];
  return [el('h3', null, 'Changes allowed'), el('p', null, 'You can scale, restart and delete pods in this cluster. Each change asks you first.'), el('p', { class: 'muted' }, 'To turn this off, start the program without ', el('span', { class: 'topbar-flag' }, '-allow-write'), '.')];
}

export function mount(root, ctx) {
  const { nav, store } = ctx, { context } = nav.get();
  const narrow = matchMedia('(max-width: 799px)');
  let closeMenu = () => {}, typing = null, destroyed = false;

  function openMenu(anchor, content) {
    closeMenu = menu(anchor, content);
    content.addEventListener('focusout', ({ relatedTarget }) => { if (relatedTarget && !content.contains(relatedTarget)) closeMenu(); });
    return content.isConnected;
  }
  const big = createWheel(32);

  // cluster and namespace
  const clusterName = context === DEMO ? 'Demo cluster' : context;
  const cluster = el('button', { class: 'button quiet topbar-choice topbar-cluster', title: `Cluster ${clusterName}`, 'aria-label': `Cluster ${clusterName}`, 'aria-haspopup': 'dialog', 'aria-expanded': 'false', onclick: openClusters },
    el('b', null, context === DEMO ? el('span', { class: 'topbar-words' }, clusterName) : longName(clusterName)), draw(icon('chevron')));
  function openClusters() {
    const info = ctx.info();
    const list = info ? clusterList(info, context, (name) => {
      closeMenu();
      if (name === context) return cluster.focus();
      ctx.openCluster(name);
      document.getElementById('view').focus({ preventScroll: true }); // this bar is gone now
    }) : grayRows();
    if (openMenu(cluster, el('div', { class: 'topbar-menu topbar-clusters', role: 'dialog', 'aria-label': 'Choose a cluster' }, list))) {
      (list.querySelector('input') || list.querySelector('[aria-current]') || list.querySelector('button'))?.focus();
    }
  }
  const nsName = el('span', { class: 'topbar-ns' }), slash = el('span', { class: 'topbar-slash muted', 'aria-hidden': 'true' }, '/');
  const namespace = el('button', { class: 'button quiet topbar-choice topbar-namespace', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', onclick: openNamespaces }, nsName, draw(icon('chevron')));
  const allNamespaces = el('button', { class: 'button quiet icon-only topbar-all', 'aria-label': 'Show all namespaces', title: 'Show all namespaces', onclick: () => { ctx.openNamespace(''); namespace.focus(); } }, draw(icon('close', 12)));
  const chosen = el('div', { class: 'topbar-chosen' }, namespace, allNamespaces);
  function openNamespaces() {
    const content = namespaceList(ctx, (ns) => {
      closeMenu();
      ctx.openNamespace(ns);
      (namespace.isConnected ? namespace : document.getElementById('view')).focus({ preventScroll: true });
    });
    if (openMenu(namespace, content.root)) content.start();
  }

  // the finder for everything, and the filter of this view
  const finder = el('button', { class: 'button quiet topbar-finder', 'aria-label': 'Find anything', 'aria-haspopup': 'dialog', 'aria-keyshortcuts': 'Control+K Meta+K', title: `Find anything (${FINDER_KEY})`, onclick: () => ctx.openFinder() },
    draw(icon('search')), el('span', null, 'Find', el('span', { class: 'topbar-long' }, ' anything')), el('kbd', { class: 'small muted', 'aria-hidden': 'true' }, FINDER_KEY));
  const input = el('input', { class: 'input topbar-input', type: 'text', role: 'searchbox', enterkeyhint: 'search',autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', oninput: onType, onkeydown: onSearchKey, onblur: () => { flush(); if (!input.value) openSearch(false); } });
  const found = el('span', { class: 'topbar-found small muted number', 'aria-live': 'polite' }), hint = el('kbd', { class: 'topbar-hint small muted', 'aria-hidden': 'true' }, '/');
  const search = el('div', { class: 'topbar-search', role: 'search' }, draw(icon('filter')), input, found, hint,
    el('button', { class: 'button quiet icon-only topbar-end-search', 'aria-label': 'Close the filter', title: 'Close the filter', onclick: () => { input.value = ''; flush(); openSearch(false); searchButton.focus(); } }, draw(icon('close'))));
  const searchButton = el('button', { class: 'button quiet icon-only topbar-search-button', 'aria-label': 'Filter this view', title: 'Filter this view', onclick: focusSearch }, draw(icon('filter')));
  const openSearch = (on) => { root.toggleAttribute('data-search', on); };
  function focusSearch() {
    openSearch(true); // seen only under 800 px
    input.focus();
    input.select();
  }
  function onType() {
    clearTimeout(typing);
    typing = setTimeout(flush, TYPING_MS);
    showFound();
  }
  function flush() {
    clearTimeout(typing);
    typing = null;
    if (destroyed) return; // a removed input loses the focus too
    if (input.value !== nav.get().q) nav.go({ q: input.value });
  }
  function onSearchKey(event) {
    if (event.isComposing) return;
    if (event.key === 'Enter' || event.key === 'ArrowDown') {
      event.preventDefault();
      flush();
      ctx.focusFirst();
    } else if (event.key === 'Escape' && !nav.get().sel) { // an open panel closes first
      event.stopPropagation();
      if (input.value) { input.value = ''; flush(); } else input.blur();
    }
  }
  function showFound() {
    const route = nav.get();
    hint.hidden = Boolean(input.value);
    searchButton.toggleAttribute('data-active', Boolean(route.q));
    found.hidden = !route.q || typing !== null || route.view === 'configmaps';
    if (found.hidden) return;
    const [kind, noun] = SEARCHED[route.view] || ['pod', 'pods'], now = ctx.now(), objects = kind === 'event' ? eventGroups(store) : store[noun]; // the list of events shows groups
    const all = [...objects.values()].filter((object) => matches(kind, object, { ...route, q: '' }, store, now));
    const sum = (name) => waysOf(store, route, now).reduce((n, model) => n + model[name].length, 0);
    const text = route.view === 'map' ? `${sum('ways')} of ${sum('all')}` : `${all.filter((object) => matches(kind, object, route, store, now)).length} of ${all.length}`;
    if (found.textContent !== text) found.textContent = text;
  }

  // connection, lock, motion, theme
  const word = el('span', { role: 'status' });
  const link = el('div', { class: 'topbar-link' }, word);
  const lock = el('button', { class: 'button quiet topbar-lock', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', onclick: openLock });
  function openLock() {
    const text = el('div', { class: 'topbar-menu topbar-why', role: 'dialog', 'aria-label': 'Changes', tabindex: '-1' }, lockText(ctx));
    if (openMenu(lock, text)) text.focus();
  }
  const motion = el('button', { class: 'button quiet icon-only topbar-motion', 'aria-label': 'Motion', onclick: () => { if (motionState() !== 'system') setMotion(motionState() !== 'on'); } });
  const themeButton = el('button', { class: 'button quiet icon-only topbar-theme', 'aria-label': 'Change between light and dark', title: 'Light or dark', onclick: () => setTheme(theme() === 'dark' ? 'light' : 'dark') }, draw(icon('sun')), draw(icon('moon')));

  const helpButton = el('button', { class: 'button quiet icon-only topbar-help', 'aria-label': 'Help', title: 'Help: signs and keyboard', onclick: () => ctx.openHelp() }, draw(icon('help')));

  function showMotion() {
    const state = motionState();
    motion.replaceChildren(draw(icon(state === 'on' ? 'pause' : 'play')));
    motion.setAttribute('aria-pressed', state === 'on');
    motion.setAttribute('aria-disabled', state === 'system'); // it still gets the focus, so its title can be read
    motion.title = state === 'system' ? 'Motion is off, because your system asks for less motion' : state === 'on' ? 'Motion is on. Click to stop it' : 'Motion is off. Click to start it';
    big.turn();
  }
  function showLock() {
    const open = writeLock(ctx) === 'open', text = open ? 'Changes allowed' : 'Read-only';
    if (lock.textContent === text) return;
    lock.replaceChildren(draw(icon(open ? 'unlock' : 'lock')), el('span', null, text));
    lock.toggleAttribute('data-open', open);
    lock.setAttribute('aria-label', text);
    lock.title = `${text}. Click to see why`;
  }
  function showRoute() {
    const route = nav.get(), name = route.ns || ctx.source()?.ns || '';
    if (nsName.textContent !== (name || 'All namespaces')) nsName.replaceChildren(name ? longName(name) : el('span', { class: 'topbar-words' }, 'All namespaces')); // a name loses its middle, words lose their end
    namespace.title = `Namespace ${name || 'All'}`;
    namespace.setAttribute('aria-label', namespace.title);
    root.toggleAttribute('data-namespace', Boolean(name));
    allNamespaces.hidden = !route.ns || Boolean(ctx.source()?.ns); // a cluster that is read by namespace has no "all"
    input.placeholder = `Filter ${route.view === 'map' ? 'ways' : SEARCHED[route.view]?.[1] || 'pods'}`;
    input.setAttribute('aria-label', `${input.placeholder} in this view`);
    if (typing === null && input.value !== route.q) input.value = route.q;
    showFound();
    showLock(); // a pasted key changes it
  }
  function showLink() {
    const [state, text] = LINKS[store.status.phase];
    big.show(state);
    if (word.textContent !== text) word.textContent = text;
    link.dataset.link = state === 'on' && text !== 'Live' ? 'partly' : state;
    big.place.title = `Connection: ${text}`;
  }

  const first = el('div', { class: 'topbar-row' }), second = el('div', { class: 'topbar-row topbar-second' });
  function arrange() {
    closeMenu();
    if (narrow.matches) second.append(chosen, motion, themeButton, helpButton); else { cluster.after(slash, chosen); first.append(motion, themeButton, helpButton); }
  }
  first.append(el('div', { class: 'topbar-brand' }, big.place, el('span', { class: 'topbar-name' }, APP_NAME)), cluster, link, lock, el('div', { class: 'topbar-space' }), finder, search, searchButton);
  root.append(first, second);
  arrange();
  showLink();
  showMotion();
  showRoute();
  if (nav.get().q) openSearch(true);

  narrow.addEventListener('change', arrange);
  const offs = [nav.on(showRoute), onMotion(showMotion), store.on((changed) => { if (changed.has('status')) showLink(); showFound(); })];
  return {
    focusSearch, openClusters, openNamespaces,
    destroy() {
      destroyed = true;
      clearTimeout(typing);
      closeMenu();
      narrow.removeEventListener('change', arrange);
      offs.forEach((off) => off());
      openSearch(false);
      root.removeAttribute('data-namespace');
    },
  };
}
