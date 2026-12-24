// The cluster picker of 4.2, and the two lists for the menus in the top bar: clusters and namespaces.
import { DEMO } from './app.js';
import { icon } from './icons.js';
import { wheel } from './kind-icons.js';
import { onMotion, play } from './motion.js';
import { APP_NAME } from './name.js';
import { isProblem, podState } from './state.js';
import { announce, draw, el, longName } from './ui.js';

const FILTER_OVER = 8;
const MOST_NAMESPACES = 200;

function clusterRow({ name, cluster, current, writable }, isOpen, choose) {
  return el('li', null, el('button', { class: 'picker-row', 'aria-current': isOpen && 'true', onclick: () => choose(name) },
    el('span', { class: 'picker-names' }, el('b', null, longName(name)), el('span', { class: 'muted small', title: cluster }, cluster)),
    current && el('span', { class: 'picker-tag small' }, 'current in kubectl'),
    el('span', { class: `picker-lock small ${writable ? 'tone-warn' : 'muted'}` }, draw(icon(writable ? 'unlock' : 'lock')), el('span', null, writable ? 'Changes allowed' : 'Read-only'))));
}

const demoRow = (isOpen, choose) => el('button', { class: 'picker-row picker-demo', 'aria-current': isOpen && 'true', onclick: () => choose(DEMO) },
  el('span', { class: 'picker-names' }, el('b', null, 'Demo cluster'), el('span', { class: 'muted small' }, 'Pretend data, safe to break.')));

// Up and Down walk through the filter and the rows.
function walk(event) {
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (!step) return;
  const stops = [...event.currentTarget.querySelectorAll('input, .picker-row')];
  const next = stops[stops.indexOf(document.activeElement) + step];
  event.preventDefault();
  next?.focus();
}

// All contexts of the kubeconfig and the demo. choose(context) is called with the name.
export function clusterList({ contexts }, openContext, choose) {
  const rows = el('ul', { class: 'picker-rows' }), none = el('p', { class: 'picker-none muted', hidden: true }, 'No cluster has this name.');
  const show = (words) => {
    const found = contexts.filter(({ name, cluster }) => words.every((word) => `${name}\n${cluster}`.toLowerCase().includes(word)));
    rows.replaceChildren(...found.map((context) => clusterRow(context, context.name === openContext, choose)));
    none.hidden = found.length > 0 || !contexts.length;
  };
  show([]);
  const filter = contexts.length > FILTER_OVER && el('input', {
    class: 'input picker-filter', type: 'text', placeholder: `Filter ${contexts.length} clusters`, 'aria-label': 'Filter clusters', autocomplete: 'off', spellcheck: 'false',
    oninput: ({ target }) => show(target.value.toLowerCase().split(/\s+/).filter(Boolean)),
    onkeydown: (event) => { if (event.key === 'Enter') rows.querySelector('button')?.click(); },
  });
  return el('div', { class: 'picker-list', onkeydown: walk }, filter, rows, none, demoRow(openContext === DEMO, choose));
}

// The names come from the cluster. If it does not list them, from the objects we see.
function namespacesOf({ store, source, info }) {
  const only = info()?.namespace;
  if (only) return [only];
  const names = new Set(store.namespaces.keys());
  if (!names.size) for (const { ns } of [...store.pods.values(), ...store.workloads.values()]) names.add(ns);
  if (source()?.ns) names.add(source().ns);
  return [...names].sort((a, b) => a.localeCompare(b));
}

function problemsByNamespace({ store, now }) {
  const counts = new Map(), time = now();
  for (const pod of store.pods.values()) if (isProblem(podState(pod, time, store))) counts.set(pod.ns, (counts.get(pod.ns) || 0) + 1);
  return counts;
}

// A combobox: the focus stays in the input, Up and Down move the choice. choose(ns) gets "" for all.
// Call start() when root is in the page.
export function namespaceList(ctx, choose) {
  const { store, nav, info } = ctx;
  let options = [], active = 0;
  const list = el('ul', { class: 'picker-options', id: 'picker-options', role: 'listbox', 'aria-label': 'Namespaces' });
  const more = el('p', { class: 'picker-none small muted', role: 'status' });
  const input = el('input', {
    class: 'input picker-filter', type: 'text', placeholder: 'Find a namespace', 'aria-label': 'Namespace', role: 'combobox', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
    'aria-expanded': 'true', 'aria-controls': 'picker-options', 'aria-autocomplete': 'list', oninput: () => { active = 0; show(); list.scrollTop = 0; }, onkeydown: onKey,
  });

  function show() {
    const text = input.value.trim().toLowerCase(), names = namespacesOf(ctx), counts = problemsByNamespace(ctx);
    const found = names.filter((name) => name.toLowerCase().includes(text));
    options = found.slice(0, MOST_NAMESPACES).map((ns) => ({ ns, text: ns, count: counts.get(ns) }));
    if (!text && !info()?.namespace) options.unshift({ ns: '', text: 'All namespaces', count: [...counts.values()].reduce((sum, n) => sum + n, 0) });
    // The list is not complete if the cluster does not give it. Then every name can be tried.
    if (text && !names.includes(text) && store.status.kinds.namespace.error && !info()?.namespace) options.push({ ns: text, text: `Open "${text}"` });
    active = Math.min(active, Math.max(0, options.length - 1));
    const chosen = nav.get().ns;
    list.replaceChildren(...options.map((option, i) => el('li', {
      class: 'picker-option', id: `picker-option-${i}`, role: 'option', 'aria-selected': String(i === active), 'data-chosen': option.ns === chosen, title: option.text,
      onpointerdown: (event) => event.preventDefault(), onclick: () => choose(option.ns),
    }, el('span', { class: 'picker-check' }, option.ns === chosen && draw(icon('check'))), el('span', { class: 'picker-option-name' }, option.text),
    option.count > 0 && el('span', { class: 'tone-bad small number' }, `${option.count} ${option.count === 1 ? 'needs' : 'need'} help`))));
    const rest = found.length - MOST_NAMESPACES;
    more.textContent = rest > 0 ? `${rest} more. Type a part of the name.` : options.length ? '' : 'No namespace has this name.';
    if (info()?.namespace) more.textContent = `${APP_NAME} was started for this namespace only.`;
    more.hidden = !more.textContent;
    mark();
  }
  function mark() {
    [...list.children].forEach((node, i) => node.setAttribute('aria-selected', String(i === active)));
    if (options.length) input.setAttribute('aria-activedescendant', `picker-option-${active}`); else input.removeAttribute('aria-activedescendant');
  }
  function onKey(event) {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step && options.length) {
      event.preventDefault();
      active = (active + step + options.length) % options.length;
      mark();
      list.children[active].scrollIntoView({ block: 'nearest' });
    } else if (event.key === 'Enter' && !event.isComposing && options[active]) {
      event.preventDefault();
      choose(options[active].ns);
    }
  }

  const root = el('div', { class: 'topbar-menu picker-namespaces', role: 'dialog', 'aria-label': 'Choose a namespace' }, input, list, more);
  return {
    root,
    start() {
      show();
      active = Math.max(0, options.findIndex((option) => option.ns === nav.get().ns));
      mark();
      list.children[active]?.scrollIntoView({ block: 'nearest' });
      input.focus();
      const off = store.on((changed) => { // the menu closes without telling us
        if (!root.isConnected) off(); else if (['pod', 'namespace', 'node'].some((kind) => changed.has(kind))) show();
      });
    },
  };
}

export const grayRows = () => el('div', { class: 'picker-rows', 'aria-hidden': 'true' }, [1, 2, 3].map(() => el('div', { class: 'picker-row picker-gray' }, el('div', { class: 'gray-row' }))));

function message(info, context) {
  if (info.error) {
    return el('div', { class: `picker-message ${info.error.code === 'file' ? '' : 'picker-bad'}`, role: 'alert' },
      el('b', null, { kubeconfig: 'Your kubeconfig cannot be read.', file: 'This file is only the demo.' }[info.error.code] || `${APP_NAME} does not answer.`), el('p', null, info.error.message));
  }
  if (!info.contexts.length) {
    return el('div', { class: 'picker-message' }, el('b', null, 'No cluster found in your kubeconfig.'), el('p', null, 'Start the program with another file:'), el('code', null, './kubequarium -kubeconfig FILE'));
  }
  return context && el('div', { class: 'picker-message picker-warn', role: 'alert' }, el('b', null, `The context ${context} is not in your kubeconfig.`));
}

export function mount(root, ctx) {
  const info = ctx.info(), context = ctx.nav.get().context;
  const sign = draw(wheel(info ? 'on' : 'wait', 96));
  const turn = () => { if (!info) play(sign, 'turn'); };
  // The top bar is new after the choice, so the focus needs a place.
  const choose = (name) => { ctx.openCluster(name); document.getElementById('view').focus({ preventScroll: true }); };

  root.append(el('div', { class: 'picker-column' }, sign,
    el('h1', null, 'Which cluster do you want to see?'),
    el('p', { class: 'muted' }, 'Nothing is contacted before you choose.'),
    info && message(info, context),
    info?.error && info.error.code !== 'file' && el('button', { class: 'button picker-again', onclick: () => ctx.loadInfo() }, 'Try again'),
    info ? clusterList(info, '', choose) : [grayRows(), el('p', { class: 'for-readers' }, 'Reading your kubeconfig')]));
  if (!info) announce('Reading your kubeconfig');
  turn();
  const off = onMotion(turn);
  return { destroy: off };
}
