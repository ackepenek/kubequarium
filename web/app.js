// Starts the app: the frame with the menu, one source for the chosen cluster, and the modules in their places.
import * as dialog from './action-dialog.js';
import { createDemoSource } from './demo-source.js';
import { pageIcon } from './figure.js';
import * as help from './help.js';
import { kindIcon, overviewIcon } from './kind-icons.js';
import * as lists from './lists.js';
import { createLiveSource } from './live-source.js';
import { setMotion } from './motion.js';
import { APP_NAME } from './name.js';
import { createNav } from './nav.js';
import * as nodes from './nodes.js';
import * as notice from './notice.js';
import * as overview from './overview.js';
import * as panel from './panel.js';
import * as picker from './picker.js';
import { createMenu } from './pop-menu.js';
import { isProblem, podState } from './state.js';
import { createStore } from './store.js';
import * as topbar from './topbar.js';
import { announce, applyTheme, count, draw, el } from './ui.js';

export const DEMO = 'demo:'; // the colon keeps it apart from a real context called "demo"

const MENU = [
  { view: 'overview', text: 'Overview', icon: overviewIcon },
  { view: 'workloads', text: 'Workloads', icon: () => kindIcon('Workload', 20) },
  { view: 'pods', text: 'Pods', icon: () => kindIcon('Pod', 20) },
  { view: 'services', text: 'Services', icon: () => kindIcon('Service', 20) },
  { view: 'nodes', text: 'Nodes', icon: () => kindIcon('Node', 20) },
  { view: 'events', text: 'Events', icon: () => kindIcon('Event', 20) },
];
const VIEWS = {
  overview, nodes,
  ...Object.fromEntries(['workloads', 'pods', 'services', 'events'].map((view) => [view, { mount: (root, ctx) => lists.mount(root, ctx, view) }])),
};
const byId = (id) => document.getElementById(id);

const noInfo = (code, message) => ({ namespace: '', contexts: [], kubeconfig: [], pathSeparator: ':', error: { code, message } });
async function fetchInfo() {
  if (location.protocol === 'file:') return noInfo('file', `Start ${APP_NAME} in your terminal to see your own cluster.`);
  try {
    return await (await fetch('/api/info', { signal: AbortSignal.timeout(8000) })).json();
  } catch {
    return noInfo('program', `Too many ${APP_NAME} tabs are open, or the program does not answer.`);
  }
}

const openAnySource = (context, { ns, key, info }) => (context === DEMO ? createDemoSource({}) : createLiveSource(context, { ns, key, info }));

function mountMenu(root, { nav, store }) {
  const items = MENU.map(({ view, text, icon }) => {
    const link = el('a', { title: text, 'aria-label': text }, draw(icon()), el('span', { class: 'text' }, text));
    root.append(el('li', null, link));
    return { view, link };
  });
  let shown = '';
  const show = () => {
    const route = nav.get();
    for (const { view, link } of items) {
      link.href = nav.href({ view });
      if (view === route.view) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
    }
    // On a phone the menu is a row that scrolls. Behind the picker it is hidden and cannot scroll yet.
    const { link } = items.find(({ view }) => view === route.view);
    if (route.view === shown || !link.checkVisibility()) return;
    link.scrollIntoView({ block: 'nearest', inline: 'center' });
    shown = route.view;
  };
  nav.on(show);
  store.on(show); // the first data comes when the menu can be seen
  show();
}

// Tells screen readers about more problems, but not about those that were there at the start.
function announceProblems(store) {
  let before = null, syncs = 0;
  store.on((changed) => {
    if (!changed.has('pod')) return;
    const { pod } = store.status.kinds, now = Date.now();
    const problems = [...store.pods.values()].filter((p) => isProblem(podState(p, now, store))).length;
    const more = problems - before;
    if (pod.synced && pod.syncs === syncs && more > 0) announce(`${count(more, 'more pod')} ${more === 1 ? 'needs' : 'need'} help`);
    before = problems;
    syncs = pod.syncs;
  });
}

// The bench page gives its own loadInfo and openSource.
export function start({ loadInfo = fetchInfo, openSource = openAnySource } = {}) {
  applyTheme();
  let motion = '';
  try { motion = localStorage.getItem('motion'); } catch { /* no storage: motion is on */ }
  setMotion(motion !== 'off');
  document.querySelector('link[rel=icon]').href = pageIcon();

  const nav = createNav(), store = createStore();
  const mounted = {}; // place -> { key, handle }
  let info = null, infoCount = 0;
  let opened = null; // { context, ns, source, stop, serial }
  let refused = false; // this cluster does not list the pods of all namespaces
  let serial = 0;

  const ctx = {
    store, nav,
    source: () => opened?.source ?? null,
    info: () => info,
    loadInfo: load,
    openAction: dialog.open,
    openHelp: () => openHelp(),
    openCluster(context) {
      const same = opened?.context === context;
      if (same) disconnect();
      nav.go(same ? {} : { context, ns: '', q: '', filter: '', sel: null });
      update();
    },
    openNamespace: (ns) => nav.go({ ns }),
    focusFirst() {
      const found = Boolean(mounted.view?.handle.focusFirst?.());
      if (!found) announce('Nothing matches');
      return found;
    },
    now: () => Date.now(),
  };
  ctx.menu = createMenu(ctx);

  async function load() {
    info = null;
    infoCount++;
    update();
    info = await loadInfo();
    infoCount++;
    update();
  }

  function disconnect() {
    if (!opened) return;
    opened.stop();
    opened.source.close();
    opened = null;
    store.clear();
  }

  // The namespace that is read, not the one that is shown: "" reads all.
  function readNs({ context, ns }) {
    if (context === DEMO) return '';
    if (info?.namespace) return ns || info.namespace;
    return refused ? ns : '';
  }

  function connect(context, ns) {
    if (opened?.context !== context) refused = false;
    disconnect();
    const source = openSource(context, { ns, key: nav.key, info });
    opened = { context, ns, source, serial: ++serial };
    opened.stop = source.subscribe((message) => { if (opened?.source === source) store.apply(message); });
  }

  // Mounts a module again only if its key is another one. An empty key leaves the place empty.
  function place(name, key, module) {
    if (mounted[name]?.key === key) return;
    mounted[name]?.handle.destroy();
    delete mounted[name];
    byId(name).replaceChildren();
    if (key) mounted[name] = { key, handle: module.mount(byId(name), ctx) };
  }

  function update() {
    const route = nav.get();
    const known = route.context === DEMO || info?.contexts.some((c) => c.name === route.context);
    // While the list loads again, an open cluster stays open.
    if (!known && (info || opened?.context !== route.context)) disconnect();
    else if (known && (opened?.context !== route.context || opened.ns !== readNs(route))) connect(route.context, readNs(route));

    document.body.dataset.screen = opened ? 'cluster' : 'picker';
    const cluster = opened && `cluster ${opened.serial}`;
    place('picker', opened ? null : `picker ${infoCount}`, picker);
    place('topbar', cluster, topbar);
    place('notice', cluster, notice);
    place('view', cluster && `${cluster} ${route.view}`, VIEWS[route.view]);
    place('panel', cluster, panel);
  }

  store.on((changed) => {
    if (!changed.has('status') || !opened) return;
    document.body.dataset.phase = store.status.phase;
    if (!opened.ns && store.status.kinds.pod.error?.code === 'forbidden') {
      refused = true;
      update();
    }
  });
  nav.on(update);
  byId('skip').addEventListener('click', () => byId(opened ? 'view' : 'picker').focus());
  dialog.mount(byId('dialog'), ctx);
  const openHelp = help.mount(byId('help'), ctx, () => mounted.topbar?.handle);
  mountMenu(byId('menu-items'), ctx);
  announceProblems(store);
  load();
  return ctx;
}
