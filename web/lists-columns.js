// Package D: what the four lists show. Each column has
//   value(object, env)  what it is sorted by. env is { store, now, route }
//   text(object, env)   what the reader sees, if that is not the value. A cell is drawn again only when it changes
//   cell(object, env)   the elements, if text is not enough
import { figure, warningSign } from './figure.js';
import { kindIcon } from './kind-icons.js';
import { isProblem, podsOf, podsOfService, podState, rawReason, STATES, stateText, workloadOf, worst } from './state.js';
import { age, count, draw, el, kindLabel, longName, stateLabel } from './ui.js';
import { cores, isNear, memText, totalOf } from './usage.js';

const TONES = Object.keys(STATES);
const stateRank = (state) => (state ? ['bad', 'warn', 'wait', 'fine', 'calm'].indexOf(STATES[state].tone) * 100 + TONES.indexOf(state) : 999);

export const selOf = (kind, { ns, name }) => ({ kind: kind.toLowerCase(), ns: kind === 'Node' ? '' : ns, name });
const OPENS = ['Pod', 'Deployment', 'StatefulSet', 'DaemonSet', 'Job', 'CronJob', 'Service', 'Node'];
export const canOpen = (kind) => OPENS.includes(kind);

export const longKindLabel = (kind, name) => el('span', { class: 'kind-label' }, draw(kindIcon(kind, 16)), longName(name));

// ---- workloads ----

const worstOf = (workload, { store, now }) => worst(podsOf(workload.id, store).map((pod) => podState(pod, now, store)));
const hasCondition = (workload, type) => workload.conditions.some((c) => c.type === type && c.status === 'True');

// { text, tone } for the column Pods and for the panel.
export function podsText(workload, { store, now }) {
  const { kind, desired, ready, active, succeeded, failed, suspended, lastRun } = workload;
  const state = worstOf(workload, { store, now }), tone = state && isProblem(state) ? STATES[state].tone : '';
  if (kind === 'CronJob') {
    if (suspended) return { text: 'Suspended', tone };
    if (active) return { text: `${active} running`, tone };
    return { text: lastRun ? `Ran ${age(lastRun, now)} ago` : 'No jobs yet', tone };
  }
  if (kind === 'Job') {
    if (hasCondition(workload, 'Failed') || (failed && !active && !succeeded)) return { text: 'Failed', tone: 'bad' };
    if (hasCondition(workload, 'Complete') || (succeeded && !active)) return { text: 'Finished', tone: '' };
    if (suspended) return { text: 'Suspended', tone };
    return { text: active ? `${active} running` : 'No pods yet', tone };
  }
  if (!desired) return { text: kind === 'DaemonSet' ? 'No node fits' : 'Scaled to 0', tone };
  return { text: `${ready} of ${desired} ready`, tone: tone || (podsOf(workload.id, store).length ? '' : 'warn') };
}

const toned = ({ text, tone }) => el('span', { class: tone && `tone-${tone}`, title: text }, text);

// ---- services ----

// The pods behind a service, in words.
export function servicePods(service, store) {
  if (!Object.keys(service.selector).length) return { text: 'No selector', tone: 'calm', ready: -1 };
  const pods = podsOfService(service, store), ready = pods.filter((pod) => pod.ready).length;
  if (!pods.length) return { text: 'None', tone: 'warn', ready };
  return ready ? { text: `${ready} ready`, tone: '', ready } : { text: `0 of ${pods.length} ready`, tone: 'warn', ready };
}

const addressOf = ({ clusterIP, external }) => external[0] || (clusterIP === 'None' ? 'None (headless)' : clusterIP);
const portText = ({ port, nodePort, protocol }) => `${port}${nodePort ? `:${nodePort}` : ''}${protocol === 'TCP' ? '' : `/${protocol}`}`;

// ---- columns ----

const created = (object) => -(Date.parse(object.created) || 0); // the youngest first
const AGE = { key: 'age', title: 'Age', value: created, text: (o, { now }) => age(o.created, now), number: true };
const NAMESPACE = { key: 'ns', title: 'Namespace', value: (o) => o.ns };
const stateIcon = (stateOf) => ({
  key: 'icon', title: 'State', hideTitle: true, value: (o, env) => stateRank(stateOf(o, env)), text: (o, env) => stateOf(o, env) || '',
  cell: (o, env) => { const state = stateOf(o, env); return state && draw(figure(state, 20)); },
});
const podStateOf = (pod, { store, now }) => podState(pod, now, store);

function podWorkload(pod, store) {
  const own = workloadOf(pod, store);
  return { ...own, text: own.kind !== 'Pod' ? own.name : pod.ownerKind === 'Node' ? 'Static pod' : 'None' };
}

// A link inside a row is no tab stop: the list is only one.
const rowLink = (kind, object, content) => (canOpen(kind) ? el('a', { class: 'lists-link', tabindex: '-1', 'data-sel': JSON.stringify(selOf(kind, object)) }, content) : content);
const muted = (text) => el('span', { class: 'muted' }, text);

const isBad = (state) => Boolean(state && isProblem(state));
const problemsFirst = (stateOf) => (o, env) => (isBad(stateOf(o, env)) ? 0 : 1);

export const LISTS = {
  workloads: {
    title: 'Workloads', kind: 'workload', map: 'workloads', noun: 'workloads',
    filters: [['', 'All'], ['problems', 'Problems'], ['deployment', 'Deployments'], ['statefulset', 'StatefulSets'], ['daemonset', 'DaemonSets'], ['job', 'Jobs'], ['cronjob', 'CronJobs']],
    rules: [['apps', 'deployments, statefulsets, daemonsets'], ['batch', 'jobs, cronjobs']],
    first: problemsFirst(worstOf),
    sel: (o) => selOf(o.kind, o),
    columns: [
      stateIcon(worstOf),
      { key: 'name', title: 'Name', value: (o) => o.name },
      { key: 'kind', title: 'Kind', value: (o) => o.kind, cell: (o) => kindLabel(o.kind, o.kind) },
      NAMESPACE,
      { key: 'pods', title: 'Pods', value: (o, env) => podsText(o, env).text, cell: (o, env) => toned(podsText(o, env)) },
      { key: 'images', title: 'Images', value: (o) => o.images.join(', '), cell: (o) => longName(o.images.join(', ')) },
      AGE,
    ],
  },
  pods: {
    title: 'Pods', kind: 'pod', map: 'pods', noun: 'pods',
    filters: [['', 'All'], ['problems', 'Problems'], ['notready', 'Not ready'], ['finished', 'Finished']],
    rules: [['', 'pods']],
    first: problemsFirst(podStateOf),
    sel: (o) => selOf('Pod', o),
    columns: [
      stateIcon(podStateOf),
      { key: 'name', title: 'Name', value: (o) => o.name },
      NAMESPACE, // only on a phone: else it stands before the name
      { key: 'state', title: 'State', value: (o, env) => stateRank(podStateOf(o, env)), text: (o, { store, now }) => `${stateText(o, now, store)} ${rawReason(o, now)}`, cell: (o, { store, now }) => stateLabel(o, store, now) },
      { key: 'restarts', title: 'Restarts', value: (o) => o.restarts, number: true },
      { key: 'cpu', title: 'CPU', number: true, value: (o, { store }) => totalOf(o, store)?.cpuM ?? -1, text: (o, { store }) => { const total = totalOf(o, store); return total ? cores(total.cpuM).replace('under ', '< ') : ''; } },
      {
        key: 'memory', title: 'Memory', number: true, value: (o, { store }) => totalOf(o, store)?.memMi ?? -1,
        text: (o, { store }) => { const total = totalOf(o, store); return total ? `${memText(total.memMi)}${isNear(o, store) ? ' near' : ''}` : ''; },
        cell: (o, { store }) => {
          const total = totalOf(o, store), near = isNear(o, store);
          return total && el('span', { class: near && 'tone-warn' }, memText(total.memMi), near && bang('Close to its memory limit'));
        },
      },
      {
        key: 'workload', title: 'Workload', value: (o, { store }) => podWorkload(o, store).text,
        cell: (o, { store }) => { const own = podWorkload(o, store); return own.kind === 'Pod' ? muted(own.text) : rowLink(own.kind, own, longName(own.name)); },
      },
      { key: 'node', title: 'Node', value: (o) => o.node, cell: (o) => (o.node ? rowLink('Node', { name: o.node }, longName(o.node)) : muted('None')) },
      AGE,
    ],
  },
  services: {
    title: 'Services', kind: 'service', map: 'services', noun: 'services',
    filters: [], rules: [['', 'services']],
    first: () => 0,
    sel: (o) => selOf('Service', o),
    columns: [
      { key: 'name', title: 'Name', value: (o) => o.name },
      NAMESPACE,
      { key: 'type', title: 'Type', value: (o) => o.type },
      { key: 'address', title: 'Address', value: addressOf },
      { key: 'ports', title: 'Ports', value: (o) => o.ports.map(portText).join(', ') || 'None' },
      { key: 'pods', title: 'Pods', value: (o, { store }) => servicePods(o, store).ready, text: (o, { store }) => servicePods(o, store).text, cell: (o, { store }) => toned(servicePods(o, store)) },
    ],
  },
  events: {
    title: 'Events', kind: 'event', map: 'events', noun: 'events',
    filters: [['', 'All'], ['warnings', 'Warnings']],
    rules: [['', 'events']],
    first: (o) => -(Date.parse(o.time) || 0),
    sel: (o) => (canOpen(o.kind) ? selOf(o.kind, o) : null),
    tab: 'events',
    columns: [
      { key: 'icon', title: 'Warning', hideTitle: true, value: (o) => (o.warning ? 0 : 1), text: (o) => (o.warning ? 'Warning' : ''), cell: (o) => o.warning && bang('Warning') },
      { key: 'age', title: 'Age', value: (o) => -(Date.parse(o.time) || 0), text: (o, { now }) => age(o.time, now), number: true },
      { key: 'name', title: 'Object', value: (o) => o.name },
      { key: 'reason', title: 'Reason', value: (o) => o.reason, cell: (o) => el('span', { class: o.warning && 'tone-warn', title: o.reason }, o.reason) },
      {
        key: 'message', title: 'Message', value: (o) => o.message, text: (o) => `${o.reason} ${o.count} ${o.message}`,
        cell: (o) => el('span', { class: 'lists-said', title: o.message },
          el('span', { class: `lists-why ${o.warning ? 'tone-warn' : ''}` }, `${o.reason}${o.count > 1 ? `, ${count(o.count, 'time')}` : ''}: `), o.message),
      },
      { key: 'count', title: 'Count', value: (o) => o.count, number: true },
    ],
  },
};

// A sign with a form, so that a warning is not only a colour.
export const bang = (text) => el('span', { class: 'lists-bang', role: 'img', 'aria-label': text, title: text }, draw(warningSign()));

const compare = (a, b) => (typeof a === 'number' ? a - b : a.localeCompare(b, 'en', { numeric: true }));

// sort is { key, down } or null for the first order of the list.
export function sortObjects(objects, { columns, first }, sort, env) {
  const column = sort && columns.find((c) => c.key === sort.key);
  const value = column ? column.value : first, sign = sort?.down ? -1 : 1;
  return objects.map((object) => ({ object, value: value(object, env) }))
    .sort((a, b) => sign * compare(a.value, b.value) || compare(a.object.name, b.object.name) || compare(a.object.id, b.object.id))
    .map(({ object }) => object);
}
