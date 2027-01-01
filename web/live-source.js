// A real cluster, read through the local program.
// key is a function. open(url) gives an EventSource. open, fetch and later can be faked in tests.
import { APP_NAME } from './name.js';

const RETRY_MS = 3000;
const PATIENCE_MS = 8000; // the browser allows 6 streams for all tabs, the next one waits without an error
const ANSWER_MS = 15_000;
const SILENT = `Too many ${APP_NAME} tabs are open, or the program does not answer.`;

export function createLiveSource(context, {
  ns = '', key = () => '', info = null,
  open = (url) => new EventSource(url), fetch = globalThis.fetch.bind(globalThis), later = setTimeout,
} = {}) {
  const stops = new Set();
  const address = (path, query) => `/api/${path}?${new URLSearchParams({ context, ...query })}`;

  // Keeps one event stream open until stop(). A browser gives up after some errors, so we try again ourselves.
  function listen(url, { onUp, onMessage, onDown, onSilent = () => {}, again = () => true }) {
    let stream, patience, retry, stopped = false;
    function connect() {
      stream = open(url);
      patience = later(() => { if (!stopped) onSilent(); }, PATIENCE_MS);
      stream.onopen = () => { clearTimeout(patience); if (!stopped) onUp(); };
      stream.onmessage = ({ data }) => { if (!stopped) onMessage(JSON.parse(data)); };
      stream.onerror = () => {
        clearTimeout(patience);
        stream.close();
        if (stopped) return;
        onDown();
        if (again()) retry = later(() => { if (!stopped) connect(); }, RETRY_MS);
      };
    }
    function stop() {
      stopped = true;
      clearTimeout(patience);
      clearTimeout(retry);
      stream.close();
      stops.delete(stop);
    }
    stops.add(stop);
    connect();
    return stop;
  }

  // Sends one request and never throws. read(body) makes the result of a good answer, or null if it is not one.
  async function ask(url, request, read) {
    const lost = { ok: false, code: 'timeout', message: '' };
    const abort = new AbortController();
    let timer;
    const tooLate = new Promise((resolve) => { timer = later(() => { resolve(lost); abort.abort(); }, ANSWER_MS); });
    const answer = async () => {
      const response = await fetch(url, { ...request, signal: abort.signal });
      const text = await response.text();
      let body = null;
      try { body = JSON.parse(text); } catch { /* not from our code */ }
      if (response.ok) return read(body) || lost;
      if (body?.code) return { ok: false, code: body.code, message: body.message || '' };
      return response.status < 500 ? { ok: false, code: 'invalid', message: text.trim().slice(0, 200) || `HTTP ${response.status}` } : lost;
    };
    try {
      return await Promise.race([answer(), tooLate]);
    } catch {
      return lost;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    name: context,
    demo: false,
    writable: Boolean(info?.contexts.find((c) => c.name === context)?.writable),
    ns,
    tools: [],

    subscribe: (fn) => listen(address('watch', ns ? { ns } : {}), {
      onUp: () => fn({ kind: 'link', type: 'UP' }),
      onMessage: fn,
      onDown: () => fn({ kind: 'link', type: 'DOWN' }),
      onSilent: () => fn({ kind: 'cluster', type: 'ERROR', object: { code: 'other', text: SILENT } }),
    }),

    logs({ ns: podNs, pod, container, previous }, fn) {
      let wasOpen = false;
      return listen(address('log', { ns: podNs, pod, container, ...(previous && { previous: 1 }) }), {
        onUp: () => { wasOpen = true; fn({ reset: true }); },
        onMessage: fn,
        onDown: () => { if (!previous) fn({ container: '', code: 'lost' }); },
        onSilent: () => fn({ container: '', note: SILENT, code: 'other' }),
        again: () => !previous || !wasOpen, // the last run is finished: it is read one time
      });
    },

    // One try only. If the answer gets lost, nobody knows if the change happened: that is always "timeout".
    act: (action) => ask(address('action'), {
      method: 'POST', body: JSON.stringify(action), headers: { 'Content-Type': 'application/json', 'X-Kubequarium-Key': key() },
    }, (body) => (body?.ok ? { ok: true, generation: body.generation ?? null } : null)),

    history: ({ kind, ns: objectNs, name }) => ask(address('history', { kind, ns: objectNs, name }), {},
      (body) => (Array.isArray(body?.revisions) ? { ok: true, history: body } : null)),

    // values: also what can be a password. The program asks for the key then.
    object: ({ kind, ns: objectNs, name }, values = false) => ask(address('object', { kind, ...(objectNs && { ns: objectNs }), name, ...(values && { values: 1 }) }),
      values ? { headers: { 'X-Kubequarium-Key': key() } } : {}, (body) => (typeof body?.yaml === 'string' ? { ok: true, object: body } : null)),

    configMaps: ({ ns: only = '' } = {}) => ask(address('configmaps', only ? { ns: only } : {}), {},
      (body) => (Array.isArray(body?.items) ? { ok: true, list: body } : null)),

    // A change that is already on its way still gets its answer.
    close() { [...stops].forEach((stop) => stop()); },
  };
}
