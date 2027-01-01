// All data of one cluster, and the state of the connection. A source sends messages, modules listen.
import { nextCheck } from './state.js';

const EVERY_MS = 100;
const MAPS = { namespace: 'namespaces', node: 'nodes', workload: 'workloads', service: 'services', event: 'events', ingress: 'ingresses', pod: 'pods' };
const WORKLOADS = ['Deployment', 'StatefulSet', 'DaemonSet', 'Job', 'CronJob'];
// Each entry syncs and fails by itself. Workloads come from five sources.
const ENTRIES = [...Object.keys(MAPS).filter((kind) => kind !== 'workload'), ...WORKLOADS.map((kind) => `workload/${kind}`)];

// Only the map needs these. Without them the rest of the page is complete, so they never make it wait or look broken.
const EXTRA = ['ingress'];

const entryOf = (kind, source) => (kind === 'workload' ? `workload/${source}` : kind);

// The first match wins. See 4.10 of docs/design.md.
function phaseOf(kinds, down) {
  const entries = Object.values(kinds), pods = kinds.pod;
  if (down) return 'down';
  if (entries.some((e) => e.error?.code === 'unauthorized')) return 'login';
  if (['unreachable', 'other'].includes(pods.error?.code)) return pods.syncs ? 'stale' : 'noanswer';
  if (['forbidden', 'outside'].includes(pods.error?.code)) return 'namespace';
  const needed = Object.entries(kinds).filter(([entry]) => !EXTRA.includes(entry)).map(([, e]) => e);
  if (needed.some((e) => !e.synced && !e.error)) return 'loading';
  return needed.some((e) => e.error) ? 'partly' : 'live';
}

export function createStore() {
  const listeners = new Set(), changed = new Set();
  const store = { version: 0, status: null, usage: null, apply, clear, on }; // usage comes from Metrics Server. It is extra, so it has no part in the status
  for (const name of Object.values(MAPS)) store[name] = new Map();
  let seen, down; // seen: entry -> ids since the last link UP, until SYNCED
  let flushTimer = null, checkTimer = null, lastFlush = 0;
  reset();

  function reset() {
    down = false;
    seen = Object.fromEntries(ENTRIES.map((entry) => [entry, new Set()]));
    store.status = { phase: 'loading', since: null, kinds: Object.fromEntries(ENTRIES.map((entry) => [entry, { synced: false, syncs: 0, error: null }])) };
  }

  function touch(...kinds) {
    kinds.forEach((kind) => changed.add(kind));
    store.version++;
    flushTimer ??= setTimeout(flush, Math.max(0, lastFlush + EVERY_MS - Date.now()));
  }

  function flush() {
    clearTimeout(flushTimer);
    flushTimer = null;
    lastFlush = Date.now();
    const now = new Set(changed);
    changed.clear();
    if (now.has('pod')) planCheck();
    listeners.forEach((fn) => fn(now));
  }

  // A crash loop ends, or a grace time runs out, without a message.
  function planCheck() {
    clearTimeout(checkTimer);
    const now = Date.now();
    let next = Infinity;
    for (const pod of store.pods.values()) next = Math.min(next, nextCheck(pod, now) ?? Infinity);
    if (next < Infinity) checkTimer = setTimeout(() => touch('pod'), Math.min(next - now, 60_000)); // also if the clock of the cluster is wrong
  }

  function setEntry(entry, change) {
    store.status.kinds[entry] = { ...store.status.kinds[entry], ...change };
  }

  function setStatus() {
    const { kinds, since } = store.status, phase = phaseOf(kinds, down);
    const old = ['down', 'login', 'stale'].includes(phase);
    store.status = { phase, since: old ? since || new Date() : null, kinds: { ...kinds } };
    touch('status');
  }

  function set(kind, object) {
    const map = store[MAPS[kind]], before = map.get(object.id);
    map.set(object.id, object);
    seen[entryOf(kind, object.kind)]?.add(object.id);
    touch(kind);
    if (kind === 'node' && before?.ready !== object.ready) touch('pod'); // a lost node changes the state of its pods
  }

  function remove(kind, id) {
    if (!store[MAPS[kind]].delete(id)) return;
    touch(kind);
    if (kind === 'node') touch('pod');
  }

  // Each connection sends everything again. What did not come until SYNCED is gone.
  function synced(kind, source) {
    const entry = entryOf(kind, source);
    for (const [id, object] of store[MAPS[kind]]) {
      if (seen[entry] && entryOf(kind, object.kind) === entry && !seen[entry].has(id)) remove(kind, id);
    }
    delete seen[entry];
    setEntry(entry, { synced: true, syncs: store.status.kinds[entry].syncs + 1, error: null });
    setStatus();
  }

  function apply({ kind, type, object, source }) {
    if (kind === 'usage') { store.usage = object; touch('usage'); }
    else if (type === 'SET') set(kind, object);
    else if (type === 'DELETED') remove(kind, object.id);
    else if (type === 'SYNCED') synced(kind, source);
    else {
      if (kind === 'link') {
        down = type === 'DOWN';
        if (!down) for (const entry of ENTRIES) { seen[entry] = new Set(); setEntry(entry, { synced: false, error: null }); }
      } else {
        const error = type === 'ERROR' ? object : null;
        for (const entry of kind === 'cluster' ? ENTRIES : [entryOf(kind, source)]) setEntry(entry, { error });
      }
      setStatus();
    }
  }

  // For a change of the cluster. It tells the listeners at once, so nothing old stays on the screen.
  function clear() {
    clearTimeout(checkTimer);
    for (const name of Object.values(MAPS)) store[name].clear();
    store.usage = null;
    reset();
    touch(...Object.keys(MAPS), 'usage', 'status');
    flush();
  }

  function on(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  return store;
}
