// The place of the user, kept in the address: #c=CONTEXT&v=pods&ns=shop&q=web&f=problems&sel=pod/shop/web-abc&tab=logs
// The only module that reads the address, and with it the key for changes.

export const VIEW_NAMES = { overview: 'Overview', map: 'Map', workloads: 'Workloads', pods: 'Pods', services: 'Services', configmaps: 'ConfigMaps', nodes: 'Nodes', events: 'Events' };
export const VIEWS = Object.keys(VIEW_NAMES);
export const FINDER_KEY = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform || '') ? '⌘ K' : 'Ctrl K'; // opens finder.js
const SHORT = { context: 'c', view: 'v', ns: 'ns', q: 'q', filter: 'f', sel: 'sel', tab: 'tab' };
const START = { context: '', view: 'overview', ns: '', q: '', filter: '', sel: null, tab: 'summary' };

const encode = (text) => encodeURIComponent(text).replaceAll('%3A', ':');
function decode(text) {
  try { return decodeURIComponent(text); } catch { return text; } // a "%" that somebody typed
}

function parse(hash) {
  const route = { ...START }, unknown = [];
  let key = '', known = 0;
  for (const part of hash.replace(/^#/, '').split('&').filter(Boolean)) {
    const [name, ...rest] = part.split('='), value = rest.join('=');
    const field = Object.keys(SHORT).find((f) => SHORT[f] === name);
    if (field) known++;
    if (name === 'key') key = decode(value);
    else if (field === 'sel') {
      const [kind, ns, object] = value.split('/').map(decode);
      if (kind && object) route.sel = { kind, ns, name: object };
    } else if (field) route[field] = decode(value);
    else unknown.push(part);
  }
  if (!VIEWS.includes(route.view)) route.view = START.view;
  return { route, unknown, key, onlyKey: Boolean(key) && !known };
}

function format(route, unknown = []) {
  const parts = [];
  for (const [field, name] of Object.entries(SHORT)) {
    const value = route[field];
    if (value === START[field]) continue;
    parts.push(`${name}=${field === 'sel' ? [value.kind, value.ns, value.name].map(encode).join('/') : encode(value)}`);
  }
  return `#${[...parts, ...unknown].join('&')}`;
}

// A filter belongs to a view, and a tab to a kind of object.
function merge(route, patch) {
  const next = { ...route, ...patch };
  if (next.view !== route.view && !('filter' in patch)) next.filter = START.filter;
  if (next.sel?.kind !== route.sel?.kind && !('tab' in patch)) next.tab = START.tab;
  return next;
}

export function createNav(win = window) {
  const listeners = new Set();
  let route = { ...START }, unknown = []; // parts that we do not know stay in the address
  let key = '';
  try { key = win.sessionStorage.getItem('key') || ''; } catch { /* no storage: the key lasts for this page */ }

  const write = (replace) => win.history[replace ? 'replaceState' : 'pushState'](null, '', format(route, unknown));
  const tell = () => listeners.forEach((fn) => fn(route));

  function read(atStart) {
    const found = parse(win.location.hash);
    // A pasted "#key=..." names no place. The user stays where he was.
    if (atStart || !found.onlyKey) ({ route, unknown } = found);
    if (!found.key) return;
    key = found.key;
    try { win.sessionStorage.setItem('key', key); } catch { /* as above */ }
    write(true);
  }
  read(true);
  win.addEventListener('hashchange', () => { read(false); tell(); });

  return {
    get: () => route,
    key: () => key,
    // The address of a place, for links.
    href: (patch) => format(merge(route, patch), unknown),
    // The back button undoes a new cluster, a new view and an opened panel. The rest replaces the entry.
    go(patch, { replace } = {}) {
      const old = route;
      route = merge(route, patch);
      if (format(old) === format(route)) return;
      const samePlace = old.context === route.context && old.view === route.view && Boolean(old.sel || !route.sel);
      write(replace ?? samePlace);
      tell();
    },
    on(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
