// Package D: what the panel says about each kind. Every function gives new elements for the data of now,
// and patch.js changes only what is different. env is { store, nav, now, old, showLog(container), openAction(action), refresh(),
// historyOf(workload): what is known of its history, null if the object is gone, menuOf: the row with the open menu }.
import { explain } from './explain.js';
import { figure } from './figure.js';
import {
  didStep, messageText, nearlyMatching, nearMessage, nodeMessage, nodeSteps, serviceMessage, stepNow, stepsOf, tell, tellNear, tellNode, touchedBy,
} from './guide.js';
import { configMapSummary } from './configmaps.js';
import { wayBack } from './history.js';
import { icon } from './icons.js';
import { kindIcon } from './kind-icons.js';
import { APP_NAME } from './name.js';
import { bang, canOpen, longKindLabel, podsText, selOf, servicePods } from './lists-columns.js';
import { isProblem, nodeState, podsOf, podsOfService, podState, servicesOf, STATES, workloadOf, worst } from './state.js';
import { rolloutBox } from './rollout-view.js';
import { gaugeBar, rope } from './scene-art.js';
import { cartoon } from './story.js';
import { gull } from './story-art.js';
import { age, bytes, copy, draw, el, longName, stateLabel, toast } from './ui.js';
import { containersOf, cpuOfLimit, fullest, isNear, loadOf, memOfLimit, NEAR, usageProblem, usedText } from './usage.js';
import { ingressSummary } from './ingress-view.js';
import { ingressesOf, isRead, tellService } from './ways.js';

const MAX_PODS = 60; // more are in the Pods list
const MAX_TOUCHED = 8, MAX_ROPED = 6;

const muted = (text) => el('span', { class: 'muted' }, text);
const ago = (time, now) => (time ? `${age(time, now)} ago` : '');
const section = (key, title, ...content) => el('section', { class: 'panel-section', 'data-key': key }, el('h3', null, title), ...content);
const fact = (title, ...value) => (value.flat().some(Boolean) ? el('div', { class: 'panel-fact', 'data-key': title }, el('dt', null, title), el('dd', null, value.flat())) : null);
const facts = (...items) => el('dl', { class: 'panel-facts', 'data-key': 'facts' }, items.filter(Boolean));
const link = (kind, object, { nav }) => (canOpen(kind)
  ? el('a', { class: 'panel-link', href: nav.href({ sel: selOf(kind, object) }) }, longKindLabel(kind, object.name)) : longKindLabel(kind, object.name));

// ---- problem ----

// What the button of a step does.
const DO = {
  log: (pod, state, { nav }) => nav.go({ sel: selOf('Pod', pod), tab: 'logs' }),
  node: (pod, state, { nav }) => nav.go({ sel: selOf('Node', { name: pod.node }), tab: 'summary' }),
  nodes: (pod, state, { nav }) => nav.go({ view: 'nodes' }),
  message: (pod, state, { store, now }) => copyText(messageText(pod, state, store, now), 'Copied. Paste it in a message to them.'),
  image: (pod, state, { store, now }) => copyText(explain(pod, state, store, now).short, 'Copied the name'),
  restart(pod, state, { store, openAction }) {
    const { kind, workload } = workloadOf(pod, store);
    openAction(actionsOf(kind, workload).find(({ action }) => action.verb === 'restart').action);
  },
};
async function copyText(text, words) {
  const done = await copy(text);
  toast(done ? words : 'Could not copy. Your browser does not allow it.', done ? 'fine' : 'warn');
  return done;
}

// One step is open. Its button does the work, then the next step opens. about: a pod, or { id } of something else. run(id) gives false if it did not work.
// An older version is an offer: it stays open until the reader wants another way, and it is never checked off.
function stepList(about, state, steps, run, env) {
  const at = stepNow(about, state, steps);
  return el('ol', { class: 'panel-tries panel-steps', 'aria-label': 'What to try' }, steps.map((step, i) => {
    const when = i < at ? 'past' : i === at ? 'now' : 'later';
    const isOffer = step.id === 'back';
    const go = () => { didStep(about, state, step.id); env.refresh(); };
    const act = async () => { if (await run(step.id) !== false && !isOffer) go(); };
    // The key has all that changes the button, because a kept button keeps its listener.
    return el('li', { class: `panel-${when}`, 'data-key': `${about.id} ${state} ${step.id} ${when} ${step.key || step.button}`, 'aria-current': when === 'now' && 'step' },
      el('span', { class: 'panel-sign' }, when === 'now' ? draw(gull(44)) : el('b', { 'aria-hidden': 'true' }, when === 'past' && !isOffer ? draw(icon('check')) : String(i + 1))),
      el('div', null, el('strong', null, step.title), when === 'now' && el('p', null, step.text),
        when !== 'later' && step.button && el('button', { class: when === 'now' ? 'button main' : 'panel-again', type: 'button', onclick: act }, when === 'now' || isOffer ? step.button : 'Do it again'),
        when === 'now' && step.other && el('button', { class: 'button panel-other', type: 'button', onclick: go }, step.other)));
  }));
}

// Stands above the log of a pod with a problem.
export function logHint(pod, env) {
  const state = podState(pod, env.now, env.store);
  if (!stepsOf(pod, state, env.store, env.now).some(({ id }) => id === 'log')) return null;
  return el('div', { class: 'panel-hint plays', 'data-key': 'hint' }, draw(gull(40)), el('p', null, 'Look at the last lines. Words like "error", "failed" or "missing" show the way.'),
    el('button', { class: 'button', type: 'button', onclick: () => { didStep(pod, state, 'log'); env.nav.go({ tab: 'summary' }); } }, 'Next step'));
}

// others: how many pods of the same workload have a problem, for the panel of a workload.
// The plain story and the steps. The words of Kubernetes are in proofBox.
function problemBox(pod, env, others = 0) {
  const { store, now } = env, state = podState(pod, now, store), text = explain(pod, state, store, now), own = workloadOf(pod, store), story = tell(own.name, pod, state, store, now);
  if (!text) return null;
  const back = env.historyOf && !env.old ? wayBack(pod, state, own.workload, env.historyOf) : null;
  const run = (id) => (id === 'back' ? env.openAction(back.action) : DO[id](pod, state, env));
  return el('section', { class: 'panel-problem', 'data-key': 'problem' },
    el('div', { class: `panel-story${env.old ? '' : ' plays'}`, 'data-key': `story ${pod.id} ${story.scene}` }, ...cartoon(story.scene)),
    el('h3', { class: `tone-${STATES[state].tone}` }, text.title),
    others > 0 && el('p', { class: 'panel-which' }, `${others} ${others === 1 ? 'pod needs' : 'pods need'} help. This is about `, link('Pod', pod, env)),
    el('p', null, el('strong', null, `${story.title}.`), ` ${story.text}`),
    back?.why && el('p', { class: 'muted', 'data-key': 'no way back' }, `No way back to an older version: ${back.why}`),
    stepList(pod, state, withKey(stepsOf(pod, state, store, now, back), back), run, env));
}
// A kept button keeps its listener, so the step for an older version is a new one when the action is another one.
const withKey = (steps, back) => steps.map((step) => (step.id === 'back' && back.action ? { ...step, key: `${back.action.uid} ${back.action.generation} ${back.action.revision}` } : step));
const closed = (key, title, note, ...content) => el('details', { class: 'panel-section', 'data-key': key }, el('summary', null, el('h3', null, title), note), ...content);
function proofBox(pod, { store, now }) {
  const told = explain(pod, podState(pod, now, store), store, now);
  return told && closed('proof', 'Facts for experts', null, el('p', null, told.text), el('ul', { class: 'panel-proof' }, told.proof.map((line) => el('li', null, line))),
    el('ul', { class: 'panel-expert' }, told.tries.map((line) => el('li', null, line))));
}

// ---- CPU and memory ----

// share: from 0 to 1, or null for no limit. The words say the same as the bar.
function gauge(title, text, share, warns = true) {
  const near = warns && share >= NEAR;
  return el('div', { class: `panel-gauge${near ? ' panel-near' : ''}`, 'data-key': title },
    el('span', { class: 'muted' }, title), el('span', { class: `number${near ? ' tone-warn' : ''}` }, text),
    share !== null && draw(gaugeBar(share)));
}

function usageBox(pod, { store }) {
  const list = containersOf(pod, store), why = usageProblem(store);
  if (!list.length) return why && section('usage', 'CPU and memory', el('p', { class: 'muted' }, why));
  // Much CPU makes a program slow, but Kubernetes does not stop it. So it is no warning.
  return section('usage', 'CPU and memory', list.map((c) => el('div', { class: 'panel-use', 'data-key': c.name }, list.length > 1 && el('strong', null, c.name),
    gauge('Memory', memOfLimit(c), c.share), gauge('CPU', cpuOfLimit(c), c.cpuLimitM ? c.cpuM / c.cpuLimitM : null, false))));
}

// The pod still runs, but not for long if it goes on like this.
function nearBox(pod, env) {
  const { store } = env;
  if (!isNear(pod, store)) return null;
  const story = tellNear(workloadOf(pod, store).name, fullest(pod, store));
  // The button may be kept while the numbers change, so it reads them when somebody clicks.
  const send = () => { const most = fullest(pod, store); if (most) copyText(nearMessage(pod, most), 'Copied. Paste it in a message to them.'); };
  return el('section', { class: 'panel-problem', 'data-key': 'near' },
    el('div', { class: `panel-story${env.old ? '' : ' plays'}`, 'data-key': `story ${pod.id} near` }, ...cartoon(story.scene)),
    el('h3', { class: 'tone-warn' }, 'Close to its memory limit'), el('p', null, story.text),
    el('p', null, 'The people who made it can raise the limit, or find out why it needs so much.'),
    el('button', { class: 'button main', type: 'button', 'data-key': `send ${pod.id}`, onclick: send }, 'Copy a message'));
}

// ---- conditions, labels, events ----

const MUST_BE_TRUE = ['Ready', 'ContainersReady', 'PodScheduled', 'Initialized', 'Available', 'Progressing', 'Complete'];
const isBad = ({ type, status }) => (MUST_BE_TRUE.includes(type) ? status !== 'True' : status === 'True' && /Pressure$|Unavailable$|^Failed$|Failure$/.test(type));
const inWords = { True: 'Yes', False: 'No', Unknown: 'Unknown' };

function conditions(list, now) {
  if (!list.length) return null;
  const bad = list.filter(isBad).length;
  return closed('conditions', 'Conditions', bad > 0 ? el('span', { class: 'tone-bad' }, `${bad} not met`) : muted('All met'), el('table', { class: 'panel-conditions' },
    el('thead', null, el('tr', null, ['Name', 'Value', 'Reason', 'Since'].map((title) => el('th', { scope: 'col' }, title)))),
    el('tbody', null, list.map((c) => el('tr', { 'data-key': c.type },
      el('td', null, c.type),
      el('td', null, el('span', { class: 'panel-value', title: c.status }, inWords[c.status] || c.status, isBad(c) && bang('This is a problem'))),
      el('td', null, c.reason || muted('None'), isBad(c) && c.message && el('p', { class: 'muted small' }, c.message)),
      el('td', { class: 'number' }, age(c.since, now)))))));
}

function labels(all) {
  const entries = Object.entries(all);
  return entries.length > 0 && closed('labels', 'Labels', muted(String(entries.length)), pairs(entries));
}
const pairs = (entries) => el('ul', { class: 'panel-pairs' }, entries.map(([name, value]) => el('li', { 'data-key': name }, el('code', null, `${name}=${value}`))));

// A Deployment makes ReplicaSets called NAME-HASH, and their events say why there are no pods.
function eventsOf(kind, object, store) {
  const names = new Set([`${kind}/${object.name}`]);
  if (kind !== 'Pod' && kind !== 'Node' && kind !== 'Service') podsOf(object.id, store).forEach((pod) => names.add(`Pod/${pod.name}`));
  if (kind === 'CronJob') for (const w of store.workloads.values()) if (w.kind === 'Job' && w.ns === object.ns && w.owner === object.name) names.add(`Job/${w.name}`);
  const isSet = (event) => kind === 'Deployment' && event.kind === 'ReplicaSet' && event.name.startsWith(`${object.name}-`) && !event.name.slice(object.name.length + 1).includes('-');
  return [...store.events.values()]
    .filter((event) => (kind === 'Node' || event.ns === object.ns) && (names.has(`${event.kind}/${event.name}`) || isSet(event)))
    .sort((a, b) => (Date.parse(b.time) || 0) - (Date.parse(a.time) || 0) || (a.id < b.id ? -1 : 1));
}
export const eventCount = (kind, object, store) => eventsOf(kind, object, store).length;

export function eventsTab(kind, object, env) {
  const events = eventsOf(kind, object, env.store), { error, synced } = env.store.status.kinds.event;
  if (!events.length) {
    const text = error?.code === 'forbidden' ? 'You may not read events in this cluster.' : error ? `The events could not be read. ${error.text}`
      : synced ? 'No recent events. Kubernetes usually forgets them after one hour.' : 'Reading the events...';
    return [el('p', { class: 'panel-empty muted', 'data-key': 'empty' }, text)];
  }
  return [el('ul', { class: 'panel-events', 'data-key': 'events' }, events.map((event) => el('li', { 'data-key': event.id },
    el('div', { class: 'panel-event' },
      event.warning ? bang('Warning') : el('span', { class: 'panel-dot', 'aria-hidden': 'true' }),
      el('strong', { class: event.warning && 'tone-warn' }, event.reason),
      event.count > 1 && el('span', { class: 'muted number' }, `${event.count} times`),
      el('span', { class: 'panel-when muted number', title: event.time && new Date(event.time).toLocaleString('en-GB') }, ago(event.time, env.now))),
    event.name !== object.name && el('div', { class: 'panel-from' }, link(event.kind, event, env)),
    el('p', null, event.message))))];
}

// ---- pods of something ----

function podList(pods, env, query, ns) {
  const { store, nav, now, menuOf } = env;
  if (!pods.length) return null;
  return section('pods', `Pods (${pods.length})`,
    el('ul', { class: 'panel-pods' }, pods.slice(0, MAX_PODS).map((pod) => el('li', { 'data-key': pod.id, 'data-menu': `pod/${pod.id}` },
      draw(figure(podState(pod, now, store), 32)),
      el('div', { class: 'panel-pod' }, el('a', { class: 'panel-link', href: nav.href({ sel: selOf('Pod', pod), tab: 'summary' }) }, longName(pod.name)), stateLabel(pod, store, now)),
      el('a', { class: 'panel-logs', href: nav.href({ sel: selOf('Pod', pod), tab: 'logs' }), 'aria-label': `Logs of ${pod.name}` }, 'Logs'),
      // The panel has the one listener for these buttons.
      el('button', { class: 'button panel-row-actions', type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': menuOf === `pod/${pod.id}` && 'true', 'aria-label': `Actions of ${pod.name}`, title: `Actions of ${pod.name}` }, 'Actions', draw(icon('chevron', 12)))))),
    pods.length > MAX_PODS && el('a', { class: 'button', 'data-key': 'all', href: nav.href({ view: 'pods', ns, q: query, filter: '' }) }, `Show all ${pods.length} pods`));
}

// ---- pod ----

function containerRow(container, pod, env) {
  const c = container, { now } = env;
  const sidecar = c.init && c.restartPolicy === 'Always';
  const stopped = c.state === 'terminated' || c.state === 'waiting' && c.lastExitCode !== null;
  const bad = (c.state === 'terminated' && c.exitCode !== 0) || (c.state === 'waiting' && !['', 'ContainerCreating', 'PodInitializing'].includes(c.reason));
  const words = {
    running: `Running${c.startedAt ? ` for ${age(c.startedAt, now)}` : ''}${c.ready || c.init ? '' : ', not ready'}`,
    waiting: `Waiting${c.reason ? `, ${c.reason}` : ''}`,
    terminated: `Stopped with exit code ${c.exitCode}${c.reason ? `, ${c.reason}` : ''}`,
  }[c.state];
  // With one container the state of the pod says it already.
  const alone = pod.containers.length === 1, isProblemPod = isProblem(podState(pod, now, env.store));
  return el('li', { class: 'panel-container', 'data-key': c.name },
    el('div', { class: 'panel-line' }, el('strong', null, c.name), c.init && el('span', { class: 'panel-tag' }, sidecar ? 'sidecar' : 'init'),
      !alone && el('span', { class: bad ? 'tone-bad' : c.state === 'running' && !c.ready && !c.init ? 'tone-warn' : 'muted' }, words),
      (c.state === 'running' || stopped) && el('button', { class: 'panel-logs', 'aria-label': `Logs of ${c.name}`, onclick: () => env.showLog(c.name) }, 'Logs')),
    el('code', { class: 'panel-image' }, c.image),
    !alone && c.state === 'waiting' && c.message && el('p', { class: 'panel-said' }, c.message),
    el('p', { class: 'muted small number' }, [
      !alone && `${c.restarts} ${c.restarts === 1 ? 'restart' : 'restarts'}`,
      !(alone && isProblemPod) && c.lastExitCode !== null && `last stop: exit code ${c.lastExitCode}${c.lastReason ? `, ${c.lastReason}` : ''}${c.lastFinishedAt ? `, ${ago(c.lastFinishedAt, now)}` : ''}`,
      c.memLimitMi ? `memory limit ${bytes(c.memLimitMi)}` : 'no memory limit',
    ].filter(Boolean).join(' · ')));
}

function podSummary(pod, env) {
  const { store, now } = env, own = workloadOf(pod, store), services = servicesOf(pod, store), state = podState(pod, now, store), problem = isProblem(state);
  const ready = pod.conditions.find((c) => c.type === 'Ready');
  return [
    problemBox(pod, env) || nearBox(pod, env),
    facts(
      !problem && fact('State', stateLabel(pod, store, now)),
      fact(ready?.status === 'True' ? 'Ready for' : 'Not ready for', ready?.since && pod.phase !== 'Succeeded' && age(ready.since, now)),
      fact('Workload', own.kind === 'Pod' ? muted(pod.ownerKind === 'Node' ? 'None, the node manages it' : 'None') : link(own.kind, own, env)),
      fact('Node', pod.node ? link('Node', { name: pod.node }, env) : muted('None')),
      !['crash', 'oom'].includes(state) && fact('Restarts', String(pod.restarts)),
      fact('Pod IP', pod.ip || muted('None')),
      fact('Age', age(pod.created, now)),
      fact('Services', services.map((service) => link('Service', service, env))),
    ),
    usageBox(pod, env),
    section('containers', 'Containers', el('ul', { class: 'panel-containers' }, pod.containers.map((c) => containerRow(c, pod, env)))),
    problem && proofBox(pod, env),
    conditions(pod.conditions, now),
    labels(pod.labels),
  ];
}

// ---- workload ----

function workloadSummary(workload, env) {
  const { store, now } = env, pods = podsOf(workload.id, store), { kind } = workload;
  const states = pods.map((pod) => podState(pod, now, store)), first = worst(states);
  const trouble = first && isProblem(first) ? pods[states.indexOf(first)] : null;
  const live = rolloutBox(workload, env), count = podsText(workload, env), runs = kind === 'Job' || kind === 'CronJob';
  return [
    trouble && problemBox(trouble, env, states.filter(isProblem).length),
    live,
    workload.paused && !live && el('p', { class: 'panel-note', 'data-key': 'paused' }, `This ${kind.toLowerCase()} is paused. Changes wait until somebody resumes it.`),
    facts(
      (kind !== 'CronJob' || workload.active || workload.suspended) && fact(runs ? 'State' : 'Pods', el('span', { class: count.tone && `tone-${count.tone}` }, count.text)),
      !runs && fact('Updated', `${workload.updated} of ${workload.desired}`),
      !runs && fact('Available', `${workload.available} of ${workload.desired}`),
      !runs && fact('Strategy', workload.strategy),
      fact('Schedule', workload.schedule && el('code', null, workload.schedule)),
      kind === 'CronJob' && fact('Last run', ago(workload.lastRun, now) || 'Never'),
      kind === 'Job' && fact('Finished runs', `${workload.succeeded} good, ${workload.failed} failed`),
      fact('Belongs to', workload.owner && link('CronJob', { ns: workload.ns, name: workload.owner }, env)),
      fact('Age', age(workload.created, now)),
    ),
    podList(pods, env, workload.name, workload.ns) || section('pods', 'Pods', el('p', { class: 'muted' }, runs ? 'Kubernetes has no pods of it now.' : workload.desired ? 'There are no pods. The events can say why.' : 'It is scaled to 0.')),
    section('images', workload.images.length === 1 ? 'Image' : 'Images', el('ul', { class: 'panel-pairs' }, workload.images.map((image) => el('li', null, el('code', null, image))))),
    trouble && proofBox(trouble, env),
    conditions(workload.conditions, now),
  ];
}

// ---- service ----

function ropeRow({ gap, pods }, { store, now }) {
  const shown = pods.slice(0, MAX_ROPED);
  return el('div', { class: `panel-way${gap ? ' panel-broken' : ''}`, 'data-key': 'way', 'aria-hidden': 'true' },
    draw(kindIcon('Service', 40)), draw(rope(Boolean(gap))),
    el('div', { class: 'panel-way-boxes' }, shown.length ? shown.map((pod) => el('span', { 'data-key': pod.id, title: pod.name }, draw(figure(podState(pod, now, store), 40)))) : el('span', { class: 'panel-no-box' }, '?'),
      pods.length > shown.length && el('span', { class: 'muted number', 'data-key': 'more' }, `+${pods.length - shown.length}`)));
}

function nearList(service, env) {
  const near = nearlyMatching(service, env.store), wanted = Object.entries(service.selector).map((entry) => entry.join('='));
  return el('dl', { class: 'panel-facts', 'data-key': 'near' },
    fact('It looks for', wanted.map((text) => el('code', null, text))),
    fact('Nearly the same', near.map(({ own, instead }) => el('div', { class: 'panel-near-one' }, link(own.kind, own, env), instead.map((text) => el('code', null, text))))));
}

// The way from the service to its pods, on top of the panel. It says where it ends.
function wayBox(service, way, env) {
  const { store, now, nav } = env;
  if (!way.gap) return el('section', { class: 'panel-section', 'data-key': 'way' }, ropeRow(way, env), el('p', null, way.text));
  const bad = way.gap === 'ready' && way.pods[way.pods.map((pod) => podState(pod, now, store)).indexOf(worst(way.pods.map((pod) => podState(pod, now, store))))];
  const own = bad ? workloadOf(bad, store) : way.workload && { ...way.workload, workload: way.workload }, to = own && (own.workload ? selOf(own.kind, own) : selOf('Pod', bad));
  const send = () => copyText(serviceMessage(service, store, now), 'Copied. Paste it in a message to them.');
  const story = bad && tell(own.name, bad, podState(bad, now, store), store, now);
  return el('section', { class: 'panel-problem', 'data-key': 'problem' }, ropeRow(way, env),
    el('h3', { class: way.gap === 'asleep' ? 'tone-calm' : 'tone-bad' }, way.title), el('p', null, way.text, story && ` ${story.title}.`),
    way.gap === 'match' && nearList(service, env),
    el('div', { class: 'panel-next' },
      to && el('a', { class: 'button main', href: nav.href({ sel: to, tab: 'summary' }) }, bad ? 'Show me what to do' : `Open ${own.name} to scale it`),
      el('button', { class: `button${to ? '' : ' main'}`, type: 'button', 'data-key': `send ${service.id} ${way.gap}`, onclick: send }, 'Copy a message')));
}

const portLine = ({ name, port, target, nodePort, protocol }) => el('li', { 'data-key': `${port}/${protocol}` },
  el('code', null, `${port} to ${target}, ${protocol}`), (name || nodePort > 0) && muted([' ', name, name && nodePort > 0 && ', ', nodePort > 0 && `port ${nodePort} on each node`].filter(Boolean).join('')));

function serviceSummary(service, env) {
  const { store } = env, pods = podsOfService(service, store), selector = Object.entries(service.selector);
  const count = servicePods(service, store), way = isRead(store, 'pod') ? tellService(service, store) : null;
  return [
    !selector.length && el('p', { class: 'panel-note', 'data-key': 'note' }, 'This service has no selector, so Kubequarium cannot see its pods.'),
    way && wayBox(service, way, env),
    facts(
      fact('Type', service.type), selector.length > 0 && fact('Pods', el('span', { class: count.tone && `tone-${count.tone}` }, count.text)),
      fact('Used by', ingressesOf(service, store).map((ingress) => link('Ingress', ingress, env))),
      fact('Cluster IP', service.clusterIP === 'None' ? 'None (headless)' : service.clusterIP),
      fact('External', service.external.join(', ')), fact('Age', age(service.created, env.now)),
    ),
    service.ports.length > 0 && section('ports', 'Ports', el('ul', { class: 'panel-ports' }, service.ports.map(portLine))),
    way?.gap !== 'match' && selector.length > 0 && section('selector', 'Selector', pairs(selector)),
    podList(pods, env, '', service.ns),
  ];
}

// ---- node ----

function touchedLine({ own, here, all, alone }, state, env) {
  return el('li', { 'data-key': own.id, 'data-menu': own.workload && `${own.kind.toLowerCase()}/${own.ns}/${own.name}` }, link(own.kind, own, env),
    el('span', { class: 'muted number' }, own.kind === 'Pod' ? '' : `${here} of ${all} ${all === 1 ? 'pod' : 'pods'} here`),
    alone && state.tone === 'bad' && el('span', { class: 'tone-warn' }, 'No ready pod on another node'));
}

// What the condition means, what to do, and who is touched.
function nodeProblem(node, state, env) {
  const steps = nodeSteps(state), touched = touchedBy(node, env.store);
  if (!steps.length) return [];
  const story = tellNode(node, state), left = touched.length - MAX_TOUCHED;
  const send = () => copyText(nodeMessage(node, env.store), 'Copied. Paste it in a message to them.');
  return [
    el('section', { class: 'panel-problem', 'data-key': 'problem' },
      el('div', { class: `panel-story${env.old ? '' : ' plays'}`, 'data-key': `story ${story.scene}` }, ...cartoon(story.scene)),
      el('h3', { class: `tone-${state.tone}` }, state.text), el('p', null, el('strong', null, `${story.title}.`), ` ${story.text}`),
      stepList({ id: `node/${node.name}` }, state.text, steps, send, env)),
    section('touched', `Workloads with pods here (${touched.length})`, touched.length ? el('ul', { class: 'panel-touched' }, touched.slice(0, MAX_TOUCHED).map((one) => touchedLine(one, state, env))) : el('p', { class: 'muted' }, 'None.'),
      left > 0 && el('p', { class: 'muted' }, `And ${left} more. All their pods are in the list below.`)),
  ];
}

function nodeSummary(node, env) {
  const { store, now } = env, state = nodeState(node), load = loadOf(node, store), why = usageProblem(store), pods = [...store.pods.values()].filter((pod) => pod.node === node.name);
  const sorted = pods.map((pod) => ({ pod, bad: isProblem(podState(pod, now, store)) })).sort((a, b) => b.bad - a.bad || (a.pod.name < b.pod.name ? -1 : 1)).map(({ pod }) => pod);
  return [
    ...nodeProblem(node, state, env),
    facts(
      state.tone === 'fine' && fact('State', el('span', { class: 'tone-fine' }, state.text)), fact('Version', node.version),
      fact('CPU', `${node.cpu} cores`), fact('Memory', bytes(node.memoryMi)), fact('Pods', `${pods.length} of ${node.maxPods}`), fact('Age', age(node.created, now)),
    ),
    (load || why) && section('usage', 'CPU and memory', load ? [gauge('Memory', usedText(load.mem), load.mem), gauge('CPU', usedText(load.cpu), load.cpu)] : el('p', { class: 'muted' }, why)),
    conditions(node.conditions, now),
    podList(sorted, env, node.name, ''),
  ];
}

export function summaryTab(kind, object, env) {
  const make = { Pod: podSummary, Service: serviceSummary, Node: nodeSummary, Ingress: ingressSummary, ConfigMap: configMapSummary }[kind] || workloadSummary;
  return make(object, env);
}

// ---- actions ----

// What the program was started for, for actionsOf: { only } is its one namespace, { read } the one that is read now. "" is all.
export const scopeOf = (ctx) => ({ only: ctx.info?.()?.namespace || '', read: ctx.source()?.ns || '' });

function nodeActions({ name, unschedulable }, { only, read }) {
  const action = (verb) => ({ verb, kind: 'Node', ns: '', name });
  const outside = only ? `${APP_NAME} was started for the namespace ${only} only, and a node belongs to all.` : '';
  return [
    unschedulable ? { text: 'Uncordon', hint: 'Open it for new pods', reason: outside, action: action('uncordon') } : { text: 'Cordon', hint: 'Close it for new pods', reason: outside, action: action('cordon') },
    { text: 'Drain', hint: 'Close it, and move its pods away', reason: outside || (read ? `Only the pods of ${read} are read, so nobody knows what else is on this node.` : ''), action: action('drain') },
  ];
}

// [{ text, hint, action, reason }]. reason: why it is not possible now. hint: the plain words for a word of Kubernetes. The dangerous one is the last.
export function actionsOf(kind, object, scope = { only: '', read: '' }) {
  const { ns, name, uid } = object;
  if (kind === 'Node') return nodeActions(object, scope);
  if (kind === 'Pod') {
    const reason = object.ownerKind === 'Node' ? 'The node manages this pod.' : object.phase === 'Terminating' ? 'It is already leaving.' : '';
    return [{ text: 'Delete pod', reason, action: { verb: 'delete', kind, ns, name, uid } }];
  }
  const scale = { text: 'Scale', reason: '', action: { verb: 'scale', kind, ns, name, replicas: object.desired } };
  const restart = { text: 'Restart', reason: object.paused ? `This ${kind.toLowerCase()} is paused.` : '', action: { verb: 'restart', kind, ns, name } };
  const pause = { text: object.paused ? 'Resume' : 'Pause', reason: '', action: { verb: object.paused ? 'resume' : 'pause', kind, ns, name } };
  return { Deployment: [scale, restart, pause], StatefulSet: [scale, restart], DaemonSet: [restart] }[kind] || [];
}
