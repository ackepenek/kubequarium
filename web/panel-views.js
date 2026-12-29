// Package D: what the panel says about each kind. Every function gives new elements for the data of now,
// and patch.js changes only what is different. env is { store, nav, now, old, showLog(container), openAction(action), refresh() }.
import { explain } from './explain.js';
import { figure } from './figure.js';
import { didStep, messageText, nearMessage, stepNow, stepsOf, tell, tellNear } from './guide.js';
import { icon } from './icons.js';
import { bang, canOpen, longKindLabel, podsText, selOf, servicePods } from './lists-columns.js';
import { isProblem, nodeState, podsOf, podsOfService, podState, servicesOf, STATES, workloadOf, worst } from './state.js';
import { rolloutBox } from './rollout-view.js';
import { gaugeBar } from './scene-art.js';
import { gull, scene } from './story-art.js';
import { age, bytes, copy, draw, el, longName, stateLabel, toast } from './ui.js';
import { containersOf, cpuOfLimit, fullest, isNear, loadOf, memOfLimit, NEAR, usageProblem, usedText } from './usage.js';

const MAX_PODS = 60; // more are in the Pods list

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

// One step is open. Its button does the work, then the next step opens.
function stepList(pod, state, env) {
  const steps = stepsOf(pod, state, env.store, env.now), at = stepNow(pod, state, steps);
  return el('ol', { class: 'panel-tries panel-steps', 'aria-label': 'What to try' }, steps.map((step, i) => {
    const when = i < at ? 'past' : i === at ? 'now' : 'later';
    const act = async () => {
      if (await DO[step.id](pod, state, env) === false) return;
      didStep(pod, state, step.id);
      env.refresh();
    };
    // The key has all that changes the button, because a kept button keeps its listener.
    return el('li', { class: `panel-${when}`, 'data-key': `${pod.id} ${state} ${step.id} ${when}`, 'aria-current': when === 'now' && 'step' },
      el('span', { class: 'panel-sign' }, when === 'now' ? draw(gull(44)) : el('b', { 'aria-hidden': 'true' }, when === 'past' ? draw(icon('check')) : String(i + 1))),
      el('div', null, el('strong', null, step.title), when === 'now' && el('p', null, step.text),
        when !== 'later' && step.button && el('button', { class: when === 'now' ? 'button main' : 'panel-again', type: 'button', onclick: act }, when === 'now' ? step.button : 'Do it again')));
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
  const { store, now } = env, state = podState(pod, now, store), text = explain(pod, state, store, now), story = tell(workloadOf(pod, store).name, pod, state, store, now);
  if (!text) return null;
  return el('section', { class: 'panel-problem', 'data-key': 'problem' },
    el('div', { class: `panel-story${env.old ? '' : ' plays'}`, 'data-key': `story ${pod.id} ${story.scene}` }, draw(scene(story.scene))),
    el('h3', { class: `tone-${STATES[state].tone}` }, text.title),
    others > 0 && el('p', { class: 'panel-which' }, `${others} ${others === 1 ? 'pod needs' : 'pods need'} help. This is about `, link('Pod', pod, env)),
    el('p', null, el('strong', null, `${story.title}.`), ` ${story.text}`),
    stepList(pod, state, env));
}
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
    el('div', { class: `panel-story${env.old ? '' : ' plays'}`, 'data-key': `story ${pod.id} near` }, draw(scene(story.scene))),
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
  const { store, nav, now } = env;
  if (!pods.length) return null;
  return section('pods', `Pods (${pods.length})`,
    el('ul', { class: 'panel-pods' }, pods.slice(0, MAX_PODS).map((pod) => el('li', { 'data-key': pod.id },
      draw(figure(podState(pod, now, store), 32)),
      el('div', { class: 'panel-pod' }, el('a', { class: 'panel-link', href: nav.href({ sel: selOf('Pod', pod), tab: 'summary' }) }, longName(pod.name)), stateLabel(pod, store, now)),
      el('a', { class: 'panel-logs', href: nav.href({ sel: selOf('Pod', pod), tab: 'logs' }), 'aria-label': `Logs of ${pod.name}` }, 'Logs')))),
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

// ---- service, node ----

const portLine = ({ name, port, target, nodePort, protocol }) => el('li', { 'data-key': `${port}/${protocol}` },
  el('code', null, `${port} to ${target}, ${protocol}`), (name || nodePort > 0) && muted([' ', name, name && nodePort > 0 && ', ', nodePort > 0 && `port ${nodePort} on each node`].filter(Boolean).join('')));

function serviceSummary(service, env) {
  const { store } = env, pods = podsOfService(service, store), selector = Object.entries(service.selector);
  const count = servicePods(service, store);
  return [
    !selector.length && el('p', { class: 'panel-note', 'data-key': 'note' }, 'This service has no selector, so Kubequarium cannot see its pods.'),
    selector.length > 0 && !pods.length && store.status.kinds.pod.synced && el('section', { class: 'panel-problem', 'data-key': 'problem' },
      el('h3', { class: 'tone-warn' }, 'No pod matches this selector'), el('p', null, 'Requests to this service get no answer.'),
      el('ul', { class: 'panel-tries', 'aria-label': 'What to try' }, el('li', null, 'Compare the selector below with the labels of your pods.'))),
    facts(
      fact('Type', service.type), selector.length > 0 && fact('Pods', el('span', { class: count.tone && `tone-${count.tone}` }, count.text)),
      fact('Cluster IP', service.clusterIP === 'None' ? 'None (headless)' : service.clusterIP),
      fact('External', service.external.join(', ')), fact('Age', age(service.created, env.now)),
    ),
    service.ports.length > 0 && section('ports', 'Ports', el('ul', { class: 'panel-ports' }, service.ports.map(portLine))),
    selector.length > 0 && section('selector', 'Selector', pairs(selector)),
    podList(pods, env, '', service.ns),
  ];
}

function nodeSummary(node, env) {
  const { store, now } = env, state = nodeState(node), load = loadOf(node, store), why = usageProblem(store), pods = [...store.pods.values()].filter((pod) => pod.node === node.name);
  const sorted = pods.map((pod) => ({ pod, bad: isProblem(podState(pod, now, store)) })).sort((a, b) => b.bad - a.bad || (a.pod.name < b.pod.name ? -1 : 1)).map(({ pod }) => pod);
  return [
    facts(
      fact('State', el('span', { class: `tone-${state.tone}` }, state.text)), fact('Version', node.version),
      fact('CPU', `${node.cpu} cores`), fact('Memory', bytes(node.memoryMi)), fact('Pods', `${pods.length} of ${node.maxPods}`), fact('Age', age(node.created, now)),
    ),
    (load || why) && section('usage', 'CPU and memory', load ? [gauge('Memory', usedText(load.mem), load.mem), gauge('CPU', usedText(load.cpu), load.cpu)] : el('p', { class: 'muted' }, why)),
    conditions(node.conditions, now),
    podList(sorted, env, node.name, ''),
  ];
}

export function summaryTab(kind, object, env) {
  const make = { Pod: podSummary, Service: serviceSummary, Node: nodeSummary }[kind] || workloadSummary;
  return make(object, env);
}

// ---- actions ----

// [{ text, action, reason }]. reason: why it is not possible now.
export function actionsOf(kind, object) {
  const { ns, name, uid } = object;
  if (kind === 'Pod') {
    const reason = object.ownerKind === 'Node' ? 'The node manages this pod.' : object.phase === 'Terminating' ? 'It is already leaving.' : '';
    return [{ text: 'Delete pod', reason, action: { verb: 'delete', kind, ns, name, uid } }];
  }
  const scale = { text: 'Scale', reason: '', action: { verb: 'scale', kind, ns, name, replicas: object.desired } };
  const restart = { text: 'Restart', reason: object.paused ? `This ${kind.toLowerCase()} is paused.` : '', action: { verb: 'restart', kind, ns, name } };
  const pause = { text: object.paused ? 'Resume' : 'Pause', reason: '', action: { verb: object.paused ? 'resume' : 'pause', kind, ns, name } };
  return { Deployment: [scale, restart, pause], StatefulSet: [scale, restart], DaemonSet: [restart] }[kind] || [];
}
