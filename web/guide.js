// The guide for somebody who does not know Kubernetes: what happened in plain words, which cartoon shows it, and what to do now.
// Like explain.js it says only what Kubernetes told us.
import { explain, factsOf } from './explain.js';
import { nodeState, podsOf, podState, workloadOf } from './state.js';
import { memOfLimit } from './usage.js';
import { isThere, tellService } from './ways.js';

const often = ({ restarts }) => (restarts ? ` It happened ${restarts === 1 ? 'once' : `${restarts} times`}.` : '');
const isMissing = ({ message }) => !message || /not found|non-existent/i.test(message);

const PLAIN = {
  crash: (f) => (f.exitCode === 0
    ? ['goes home too early', `The program ends its work and leaves, but it should stay. Kubernetes calls it back each time.${often(f)}`]
    : ['falls over again and again', `The program starts, then it breaks. Kubernetes picks it up and tries again.${often(f)}`]),
  oom(f) {
    const limit = f.container?.memLimitMi || f.pod.memLimitMi;
    return ['eats more than it may', `It takes more memory than ${limit ? `its limit of ${limit} Mi` : 'it could get'}, so it was stopped.${often(f)}`];
  },
  image: (f) => ['is not in the storehouse', `Kubernetes looks for the package ${f.container?.image || f.pod.image}, but cannot get it. So the program cannot start.`],
  config: (f) => (isMissing(f) ? ['misses a page of its instructions', 'The program needs a page with settings, and this page does not exist. So it cannot start.']
    : ['has a mistake in its instructions', 'Kubernetes does not accept the settings of this program. So it cannot start.']),
  noroom: () => ['finds no place on a ship', 'A ship is a computer (a node). No ship can take this box now, so it hangs on its hook and waits.'],
  notready: () => ['is awake, but cannot work yet', 'The program runs, but it does not pass its health check. So it gets no visitors.'],
  failed: () => ['fell over and stays down', 'The program stopped with a problem, and nobody starts this box again.'],
  unknown: (f) => ['is out of sight', `The ship ${f.pod.node ? `${f.pod.node} ` : ''}does not answer. Nobody knows how this box is doing.`],
};

// { scene, title, text }, or null if the state is no problem. name: how the reader knows it.
export function tell(name, pod, state, store, now) {
  if (!PLAIN[state]) return null;
  const facts = factsOf(pod, state, store, now), [title, text] = PLAIN[state](facts);
  return { scene: state === 'crash' && facts.exitCode === 0 ? 'stops' : state, title: `${name} ${title}`, text };
}

// Before it breaks. most: see fullest() in usage.js.
export const tellNear = (name, most) => ({
  scene: 'near', title: `${name} is almost full`, text: `It uses ${memOfLimit(most)} of memory. At 100 % Kubernetes stops the program and starts it again.`,
});
export const nearMessage = (pod, most) => [
  `The pod ${pod.name} in the namespace ${pod.ns} is close to its memory limit.`, '',
  `- Container ${most.name}: ${memOfLimit(most)}`, '- At 100 % Kubernetes stops it (OOMKilled).', '',
  'What to try:', '- Raise the memory limit, or find out why it needs so much.',
].join('\n');

// What each word of nodeState() means for the boxes on the ship.
const SHIP = 'A ship is a computer (a node) that carries your boxes.';
const MEANS = {
  'No new pods': 'Somebody closed it for new pods (cordon). The pods on it stay and run on.',
  'Low on memory': 'It has little memory left. Kubernetes may stop pods on it (evict) to get some back.',
  'Low on disk': 'Its disk is almost full. Kubernetes may stop pods on it (evict) to free some room.',
  'Too many processes': 'Too many programs run on it. Kubernetes may stop pods on it (evict).',
};
// The own check of the computer still comes in, but it says no.
const isAwake = ({ conditions = [] }) => conditions.some((c) => c.type === 'Ready' && c.status === 'False');

// state: see nodeState().
export function tellNode(node, { tone, text }) {
  const { name } = node;
  if (tone === 'bad' && isAwake(node)) return { scene: 'unknown', title: `The ship ${name} is not ready`, text: `${SHIP} This one says itself that it cannot work now.` };
  if (tone === 'bad') return { scene: 'unknown', title: `The ship ${name} does not answer`, text: `${SHIP} Nobody knows how the boxes on it are doing.` };
  return { scene: text === 'No new pods' ? 'closed' : 'ship', title: `The ship ${name} ${text === 'No new pods' ? 'takes no new boxes' : 'needs a look'}`, text: `${SHIP} ${text.split(', ').map((word) => MEANS[word] || `${word}.`).join(' ')}` };
}

// A way for requests that ends too early: see breaksToTell() in ways.js.
export const tellBreak = ({ code, text, sel }) => ({
  scene: 'way',
  title: code === 'nopods' ? `Nobody works behind ${sel.name}` : `A way from ${sel.name} leads nowhere`,
  text: `${text}. So requests on this way get no answer from a pod.`,
});

const LOG = { id: 'log', title: 'Read its last words', text: 'The log is the diary of the program. The last lines often say what went wrong.', button: 'Read the log' };
const ask = (title, text) => ({ id: 'message', title, text: `${text} This copies a message with all the facts. Send it to them.`, button: 'Copy a message' });
const TELL = ask('Tell the people who made it', 'They can repair the program.');
const RESTART = { id: 'restart', title: 'Try a fresh start', text: 'Kubernetes replaces the boxes with new ones. It asks you first, and it does not always help.', button: 'Restart it' };
const WATCH = { id: 'watch', title: 'Watch it get well', text: 'You are done here. When the problem is solved, the box smiles again by itself.', button: '' };

const STEPS = {
  crash: () => [LOG, TELL, WATCH],
  oom: () => [ask('Ask for more room', 'The people who made it can raise the memory limit, or find out why it needs so much.'), WATCH],
  image: () => [{ id: 'image', title: 'Look at the name', text: 'Is there a typing mistake in the name or in the version?', button: 'Copy the name' }, ask('Ask for the right package', 'The people who made it know the right name, and if the storehouse needs a key.'), WATCH],
  config: (f) => [ask(isMissing(f) ? 'Ask for the missing page' : 'Ask for a correction', 'The people who made it know the right settings.'), WATCH],
  noroom: () => [{ id: 'nodes', title: 'See how full the ships are', text: 'Each ship shows the boxes it carries.', button: 'Show the ships' }, ask('Ask for a place', 'The people who run the cluster can make room, add a ship, or let the box ask for less.'), WATCH],
  notready: (f, own) => [LOG, ...(['Deployment', 'StatefulSet', 'DaemonSet'].includes(own.kind) && own.workload && !own.workload.paused ? [RESTART] : []), TELL, WATCH],
  failed: () => [LOG, TELL],
  unknown: ({ pod }) => [...(pod.node ? [{ id: 'node', title: 'Look at the ship', text: 'See what Kubernetes knows about it.', button: 'Show the ship' }] : []), ask('Call for help', 'The people who run the cluster can check this computer.'), WATCH],
};

// An older version of the workload, see wayBack() in history.js. It is an offer, and never a promise.
const BACK = { id: 'back', title: 'Go back to an older version' };
const backStep = ({ reading, button, differs }) => (reading ? { ...BACK, text: 'Looking for an older version...', button: '' }
  : { ...BACK, text: `${differs} Going back does not always help. You see all changes first, and it asks you before it starts.`, button, other: 'Show other ways' });

// What to do, in order: [{ id, title, text, button, other }]. back: what wayBack() found, or null. other: a second button that goes on without doing the step.
export function stepsOf(pod, state, store, now, back = null) {
  if (!STEPS[state]) return [];
  const steps = STEPS[state](factsOf(pod, state, store, now), workloadOf(pod, store));
  return back && !back.why ? [backStep(back), ...steps] : steps;
}

// The message for somebody who can repair it.
export function messageText(pod, state, store, now) {
  const { title, text, proof, tries } = explain(pod, state, store, now);
  return [`The pod ${pod.name} in the namespace ${pod.ns} needs help: ${title}.`, text, '', ...proof.map((line) => `- ${line}`), '', 'What to try:', ...tries.map((line) => `- ${line}`)].join('\n');
}

// ---- nodes ----

// The workloads with pods on this node: [{ own, here, all, alone }], the ones in danger first. alone: no pod on another node is ready.
export function touchedBy(node, store) {
  const found = new Map();
  for (const pod of store.pods.values()) {
    if (pod.node !== node.name || pod.ownerKind === 'Node' || !isThere(pod)) continue;
    const own = workloadOf(pod, store);
    if (!found.has(own.id)) found.set(own.id, { own, here: 0 });
    found.get(own.id).here++;
  }
  return [...found.values()].map(({ own, here }) => {
    const all = podsOf(own.id, store).filter(isThere); // a DaemonSet has one pod for each node, so its others do not help this node
    return { own, here, all: all.length, alone: own.kind !== 'DaemonSet' && !all.some((pod) => pod.node !== node.name && pod.ready) };
  }).sort((a, b) => b.alone - a.alone || (a.own.name < b.own.name ? -1 : 1));
}

const WATCH_NODE = { ...WATCH, title: 'Watch it come back', text: 'You are done here. When the ship is ready again, this page says so by itself.' };
export function nodeSteps({ tone, text }) {
  if (tone === 'fine') return [];
  if (tone === 'bad') return [ask('Call for help', 'The people who run the cluster can check this computer.'), WATCH_NODE];
  if (text === 'No new pods') return [ask('Ask if it should stay closed', 'Often it is closed on purpose, while somebody works on it. The people who run the cluster can open it again (uncordon).')];
  return [ask('Ask for some room', 'The people who run the cluster can free some room, or add a ship.'), WATCH_NODE];
}

export function nodeMessage(node, store) {
  const state = nodeState(node), touched = touchedBy(node, store);
  const said = node.conditions.filter((c) => (c.type === 'Ready' ? c.status !== 'True' : c.status === 'True')).map((c) => [`${c.type} is ${c.status}`, c.reason, c.message].filter(Boolean).join(', '));
  return [`The node ${node.name} needs a look: ${state.text}.`, node.unschedulable && 'It is closed for new pods (cordon).', '', ...said.map((line) => `- ${line}`),
    touched.length > 0 && `- Workloads with pods on it: ${touched.map(({ own, alone }) => `${own.ns}/${own.name}${alone ? ' (no ready pod on another node)' : ''}`).join(', ')}`].filter((line) => line !== false).join('\n');
}

// ---- services: where the way ends is in ways.js ----

// How many letters are different.
function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) row = row.reduce((next, up, j) => [...next, j ? Math.min(up + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] !== b[j - 1])) : i], []);
  return row[b.length];
}
const isLike = (a, b) => a.toLowerCase() === b.toLowerCase() || (Math.min(a.length, b.length) > 2 && (a.includes(b) || b.includes(a) || distance(a, b) <= (a.length > 5 ? 2 : 1)));

// What a pod has instead of the wanted labels: ['app=cart'], or null if it is just another pod.
function almost(labels, wanted) {
  let same = 0, missing = 0;
  const instead = [];
  for (const [name, value] of wanted) {
    const other = Object.keys(labels).find((key) => labels[key] === value);
    if (labels[name] === value) same++;
    else if (name in labels && !isLike(labels[name], value)) return null;
    else if (name in labels) instead.push(`${name}=${labels[name]}`);
    else if (other) instead.push(`${other}=${value}`);
    else { missing++; instead.push(`no label ${name}`); }
  }
  return missing > 1 || (missing && !same) ? null : instead;
}

const MOST_NEAR = 3;
// Workloads with pods that have nearly the labels that the service wants: [{ own, instead }].
export function nearlyMatching({ ns, selector }, store) {
  const wanted = Object.entries(selector), found = new Map();
  for (const pod of store.pods.values()) {
    const instead = pod.ns === ns && isThere(pod) && almost(pod.labels, wanted);
    if (!instead) continue;
    const own = workloadOf(pod, store);
    if (!found.has(own.id)) found.set(own.id, { own, instead });
  }
  return [...found.values()].sort((a, b) => a.instead.length - b.instead.length || (a.own.name < b.own.name ? -1 : 1)).slice(0, MOST_NEAR);
}

export function serviceMessage(service, store, now) {
  const { title, text, gap, pods } = tellService(service, store), wanted = Object.entries(service.selector).map((entry) => entry.join('=')).join(', ');
  return [`The service ${service.name} in the namespace ${service.ns} has a problem: ${title}.`, text, '', `- It looks for pods with: ${wanted}`,
    ...(gap === 'match' ? nearlyMatching(service, store).map(({ own, instead }) => `- ${own.name} has nearly the same: ${instead.join(', ')}`) : pods.map((pod) => `- ${pod.name}: ${podState(pod, now, store)}`))].join('\n');
}

// The steps that the reader did. Only for this page.
const done = new Map(); // "pod state" -> Set of ids
const keyOf = (pod, state) => `${pod.id} ${state}`;
export const didStep = (pod, state, id) => { const key = keyOf(pod, state); done.set(key, (done.get(key) || new Set()).add(id)); };
// The index of the step to do now.
export function stepNow(pod, state, steps) {
  const did = done.get(keyOf(pod, state)), next = steps.findIndex(({ id }) => !did?.has(id));
  return next < 0 ? steps.length : next;
}
