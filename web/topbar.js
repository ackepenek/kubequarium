// The top bar of 4.1. Under 800 px the namespace goes into #menu-start,
// and the motion switch, the theme button and the help go into #menu-end.
// mount() returns also focusSearch(), openClusters() and openNamespaces(), for the shortcuts of 3.3.
import { writeLock } from './action-dialog.js';
import { DEMO } from './app.js';
import { icon } from './icons.js';
import { wheel } from './kind-icons.js';
import { motionState, onMotion, play, setMotion } from './motion.js';
import { APP_NAME } from './name.js';
import { clusterList, grayRows, namespaceList } from './picker.js';
import { matches } from './state.js';
import { draw, el, longName, menu, setTheme, theme } from './ui.js';

const LINKS = {
  down: ['off', 'Not connected'], login: ['off', 'Login needed'], stale: ['off', 'Old data'], noanswer: ['off', 'No answer'],
  namespace: ['on', 'Partly live'], loading: ['wait', 'Reading'], partly: ['on', 'Partly live'], live: ['on', 'Live'],
};
const TYPING_MS = 120; // browsers allow only some changes of the address in a short time
const SEARCHED = { workloads: ['workload', 'workloads'], services: ['service', 'services'], events: ['event', 'events'] }; // all other views show pods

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
  if (lock === 'nokey') return [el('h3', null, 'Read-only in this tab'), el('p', null, 'To make changes, open the address from your terminal.')];
  if (lock === 'readonly') {
    const name = /^[\w.:/@-]+$/.test(context) ? context : 'CONTEXT';
    return [el('h3', null, 'This cluster is read-only here'), el('p', null, `${APP_NAME} can only look at it. To allow changes, stop the program and start it with:`), el('code', null, `./kubequarium -allow-write ${name}`)];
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
    el('b', null, longName(clusterName)), draw(icon('chevron')));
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
  function openNamespaces() {
    const content = namespaceList(ctx, (ns) => {
      closeMenu();
      ctx.openNamespace(ns);
      (namespace.isConnected ? namespace : document.getElementById('view')).focus({ preventScroll: true });
    });
    if (openMenu(namespace, content.root)) content.start();
  }

  // search
  const input = el('input', { class: 'input topbar-input', type: 'text', role: 'searchbox', enterkeyhint: 'search', placeholder: 'Search', 'aria-label': 'Search in this view', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', oninput: onType, onkeydown: onSearchKey, onblur: () => { flush(); if (!input.value) openSearch(false); } });
  const found = el('span', { class: 'topbar-found small muted number', 'aria-live': 'polite' }), hint = el('kbd', { class: 'topbar-hint small muted', 'aria-hidden': 'true' }, '/');
  const search = el('div', { class: 'topbar-search', role: 'search' }, draw(icon('search')), input, found, hint,
    el('button', { class: 'button quiet icon-only topbar-end-search', 'aria-label': 'Close the search', title: 'Close the search', onclick: () => { input.value = ''; flush(); openSearch(false); searchButton.focus(); } }, draw(icon('close'))));
  const searchButton = el('button', { class: 'button quiet icon-only topbar-search-button', 'aria-label': 'Search', title: 'Search', onclick: focusSearch }, draw(icon('search')));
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
    found.hidden = !route.q || typing !== null;
    if (found.hidden) return;
    const [kind, map] = SEARCHED[route.view] || ['pod', 'pods'], now = ctx.now();
    const all = [...store[map].values()].filter((object) => matches(kind, object, { ...route, q: '' }, store, now));
    const text = `${all.filter((object) => matches(kind, object, route, store, now)).length} of ${all.length}`;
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
    if (nsName.textContent !== (name || 'All namespaces')) nsName.replaceChildren(longName(name || 'All namespaces'));
    namespace.title = `Namespace ${name || 'All'}`;
    namespace.setAttribute('aria-label', namespace.title);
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

  function arrange() {
    closeMenu();
    const start = document.getElementById('menu-start'), end = document.getElementById('menu-end');
    if (narrow.matches) { start.append(namespace); end.append(motion, themeButton, helpButton); } else { cluster.after(slash, namespace); root.append(motion, themeButton, helpButton); }
  }
  root.append(el('div', { class: 'topbar-brand' }, big.place, el('span', { class: 'topbar-name' }, APP_NAME)), cluster, link, lock, el('div', { class: 'topbar-space' }), search, searchButton);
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
      [namespace, motion, themeButton, helpButton].forEach((node) => node.remove());
    },
  };
}
