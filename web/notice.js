// The bars and full views of 4.10. Old data is never shown as live data.
// A full view sets data-full on the root: then #view is hidden.
import { wheel } from './kind-icons.js';
import { APP_NAME } from './name.js';
import { announce, draw, el } from './ui.js';

// Which data a view needs. The names are the words of the bar.
const WORKLOADS = { 'workload/Deployment': 'Deployments', 'workload/StatefulSet': 'StatefulSets', 'workload/DaemonSet': 'DaemonSets', 'workload/Job': 'Jobs', 'workload/CronJob': 'CronJobs' };
const NEEDS = {
  overview: { ...WORKLOADS, node: 'nodes' }, map: { service: 'services' }, workloads: WORKLOADS, pods: {}, services: { service: 'services' }, configmaps: {}, nodes: { node: 'nodes' }, events: { event: 'events' },
};

function clock(date) {
  const today = date.toDateString() === new Date().toDateString();
  return date.toLocaleString([], { ...(!today && { day: 'numeric', month: 'short' }), hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
}

const bar = (tone, title, help, detail) => el('div', { class: `notice-bar notice-${tone}` }, el('p', null, el('b', null, title), help && ` ${help}`), detail && el('span', { class: 'notice-detail', title: detail }, detail));

function brokenKinds({ kinds }, view) {
  const errors = new Map(); // text -> names. One wrong right often hits more than one kind.
  for (const [entry, name] of Object.entries(NEEDS[view])) {
    const { error } = kinds[entry];
    if (error) errors.set(error.text, [...(errors.get(error.text) || []), name]);
  }
  const names = [...errors.values()].flat();
  return names.length ? bar('warn', `${APP_NAME} cannot read ${names.join(', ').replace(/, ([^,]+)$/, ' and $1')}.`, '', [...errors.keys()].join(' ')) : null;
}

export function mount(root, ctx) {
  const { store, nav } = ctx;
  const bars = el('div', { role: 'status' }), full = el('div', { class: 'notice-full' }), tools = el('div', { class: 'notice-tools', role: 'group', 'aria-label': 'Try changes' });
  root.append(bars, full, tools);
  let shown = null;

  const again = () => el('button', { class: 'button main', onclick: () => ctx.openCluster(nav.get().context) }, 'Try again');
  const other = () => el('button', { class: 'button', onclick: () => nav.go({ context: '', ns: '', q: '', filter: '', sel: null }) }, 'Choose another cluster');
  const page = (link, title, ...content) => el('section', { class: 'notice-page' }, draw(wheel(link, 96)), el('h1', null, title), ...content);
  const errorText = (error) => error && el('pre', { class: 'notice-error' }, error.text);

  function namespaceQuestion() {
    const read = ctx.source().ns;
    const input = el('input', { class: 'input', name: 'ns', 'aria-label': 'Namespace', placeholder: 'Namespace', required: true, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', list: 'notice-names' });
    const choose = (event) => {
      event.preventDefault();
      const ns = input.value.trim();
      if (!ns) return;
      if (ns === read) ctx.openCluster(nav.get().context); else ctx.openNamespace(ns);
    };
    return page('on', read ? `You may not read pods in ${read}.` : 'You may not read all namespaces here.',
      el('p', null, read ? 'Which other namespace do you want?' : 'Which one do you want?'),
      el('form', { class: 'notice-form', onsubmit: choose }, input, el('datalist', { id: 'notice-names' }, [...store.namespaces.keys()].sort().map((value) => el('option', { value }))), el('button', { class: 'button main' }, 'Show')),
      errorText(store.status.kinds.pod.error));
  }
  function onlyOne() {
    const ns = ctx.info()?.namespace;
    return page('on', ns ? `${APP_NAME} was started for the namespace ${ns} only.` : 'This namespace cannot be shown.',
      ns ? el('button', { class: 'button main', onclick: () => ctx.openNamespace(ns) }, `Show ${ns}`) : errorText(store.status.kinds.pod.error));
  }

  // Returns [bar, full view]. With data of an earlier moment there is a bar, without data a full view.
  function build() {
    const { phase, kinds, since } = store.status, hasOldData = kinds.pod.syncs > 0;
    const error = Object.values(kinds).find((kind) => kind.error?.code === (phase === 'login' ? 'unauthorized' : kinds.pod.error?.code))?.error;
    const was = since && hasOldData ? ` This is how it was at ${clock(since)}.` : '';
    if (phase === 'down') {
      const title = `${APP_NAME} does not run any more.`, help = 'Start it again in your terminal.';
      return hasOldData ? [bar('bad', title, help + was)] : [null, page('off', title, el('p', null, `${help} This page connects again by itself.`))];
    }
    if (phase === 'login') {
      const title = 'Your login for this cluster does not work.', help = 'Log in again in your terminal, then try again.';
      if (!hasOldData) return [null, page('off', title, el('p', null, help), errorText(error), el('div', { class: 'notice-buttons' }, again(), other()))];
      const line = bar('bad', title, help + was, error?.text);
      line.append(again());
      return [line];
    }
    if (phase === 'stale') return [bar('bad', 'The cluster does not answer.', was.trim(), error?.text)];
    if (phase === 'noanswer') {
      return [null, page('off', error?.code === 'other' ? `${APP_NAME} cannot open this cluster.` : 'The cluster does not answer.', errorText(error), el('div', { class: 'notice-buttons' }, again(), other()))];
    }
    if (phase === 'namespace') return [null, kinds.pod.error.code === 'outside' ? onlyOne() : namespaceQuestion()];
    return [brokenKinds(store.status, nav.get().view)];
  }

  function show() {
    if (!ctx.source()) return;
    // The same state is not drawn again, so an input keeps its text and nothing is read out twice.
    const { phase, kinds, since } = store.status;
    const now = JSON.stringify([phase, since, nav.get().view, kinds.pod.syncs > 0, Object.values(kinds).map((kind) => kind.error)]);
    if (now === shown) return;
    shown = now;
    const [line, view] = build();
    bars.replaceChildren(...(line ? [line] : []));
    full.replaceChildren(...(view ? [view] : []));
    root.toggleAttribute('data-full', Boolean(view));
    if (!view) return;
    announce(view.querySelector('h1').textContent);
    if (document.activeElement === document.body) view.querySelector('input')?.focus();
  }

  const list = ctx.source().tools;
  tools.hidden = !list.length;
  tools.append(el('span', { class: 'muted small' }, 'Try it:'), ...list.map(({ label, run }) => el('button', { class: 'button', onclick: () => run() }, label)));

  show();
  const offs = [store.on((changed) => { if (changed.has('status')) show(); }), nav.on(show)];
  return {
    destroy() {
      offs.forEach((off) => off());
      root.toggleAttribute('data-full', false);
    },
  };
}
