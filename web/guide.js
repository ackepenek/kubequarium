// The guide for somebody who does not know Kubernetes: what happened in plain words, which cartoon shows it, and what to do now.
// Like explain.js it says only what Kubernetes told us.
import { explain, factsOf } from './explain.js';
import { workloadOf } from './state.js';
import { memOfLimit } from './usage.js';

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

export const tellNode =({ name }, { tone, text }) => (tone === 'bad'
  ? { scene: 'unknown', title: `The ship ${name} does not answer`, text: 'A ship is a computer (a node) that carries your boxes. Nobody knows how the boxes on it are doing.' }
  : { scene: 'ship', title: `The ship ${name} needs a look`, text: `A ship is a computer (a node) that carries your boxes. Kubernetes says about it: ${text}.` });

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

// What to do, in order: [{ id, title, text, button }].
export const stepsOf = (pod, state, store, now) => (STEPS[state] ? STEPS[state](factsOf(pod, state, store, now), workloadOf(pod, store)) : []);

// The message for somebody who can repair it.
export function messageText(pod, state, store, now) {
  const { title, text, proof, tries } = explain(pod, state, store, now);
  return [`The pod ${pod.name} in the namespace ${pod.ns} needs help: ${title}.`, text, '', ...proof.map((line) => `- ${line}`), '', 'What to try:', ...tries.map((line) => `- ${line}`)].join('\n');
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
