// The texts for a pod with a problem (4.9). They say only what Kubernetes told us, never a guess.
import { culprit, isProblem, rawReason, stateText, workloadOf } from './state.js';

const times = (n) => (n === 1 ? '1 time' : `${n} times`);
const sentence = (text) => (!text || /[.!?]$/.test(text) ? text : `${text}.`);
// A container that waits has the code of its last run. That explains a loop, but not a pod that failed for another reason.
function exitCodeOf(container, pod, state) {
  if (!container) return pod.exitCode;
  if (container.state === 'terminated') return container.exitCode;
  return state === 'failed' ? null : container.lastExitCode;
}
const isSidecar = (container) => Boolean(container?.init) && container.restartPolicy === 'Always';
const isAlone = (pod) => pod.ownerKind === 'Pod' || pod.ownerKind === 'Node';

const restarted = ({ restarts }) => (restarts ? ` It has restarted ${times(restarts)}.` : '');

const TEXTS = {
  crash(facts) {
    const { pod, container, exitCode, owner } = facts;
    if (exitCode !== 0) {
      return [
        `The program starts, stops with ${exitCode === null ? 'an error' : `exit code ${exitCode}`}, and Kubernetes starts it again.${restarted(facts)}`,
        'Read the log of the last run.', `Check the last change of ${owner}.`,
      ];
    }
    const text = `The program ends without an error, and Kubernetes starts it again.${restarted(facts)}`;
    const probe = 'If events show "Liveness probe failed", check that probe.';
    if (isSidecar(container)) return [text, 'A sidecar container needs a program that keeps running.', probe];
    return [text, `A ${isAlone(pod) ? 'pod with the restart policy Always' : pod.ownerKind} needs a program that keeps running. For work that ends, use a Job.`, probe];
  },
  oom(facts) {
    const { pod, container } = facts;
    const limit = container?.memLimitMi || pod.memLimitMi;
    return [`The program used more memory than ${limit ? `its limit of ${limit} Mi` : 'it could get'}, so it was stopped.${restarted(facts)}`, 'Raise the memory limit, or find out why it needs more.'];
  },
  image: ({ pod, container }) => [`The node cannot download the image ${container?.image || pod.image}.`, 'Check the name and the version.', 'If the registry is private, check the pull secret.'],
  config({ message }) {
    // Kubernetes uses the same reason for other wrong settings, as a user that is not allowed.
    if (message && !/not found|non-existent/i.test(message)) return [`The settings of the container are not valid: ${message}`, 'Correct this setting.'];
    return [`The pod needs a ConfigMap or Secret that does not exist${message && `: ${message}`}`, 'Create it, or correct the name.'];
  },
  noroom: ({ message }) => [message ? `No node can take this pod: ${message}` : 'No node can take this pod.', 'Lower its requests, free some room, or add a node.'],
  notready: () => ['The program runs, but its readiness check fails. Services do not send traffic to it.', 'Read the log.', 'Check the readiness probe.'],
  failed: ({ exitCode, message, reason }) => [exitCode ? `The program stopped with exit code ${exitCode}.` : `The pod failed: ${message || reason || 'Kubernetes gives no reason'}`, 'Read the log.'],
  unknown: ({ pod }) => [`The node ${pod.node ? `${pod.node} ` : ''}does not answer, so the real state is not known.`, 'Check the node.'],
};

// The same in a few words, for one line in the overview.
const often = ({ restarts }) => (restarts ? `, restarted ${times(restarts)}` : '');
const firstSentence = (text) => text.split(/\. |\n/)[0].replace(/\.$/, '');
const SHORT = {
  crash: (facts) => (facts.exitCode === 0 ? 'Ends without an error' : facts.exitCode === null ? 'Stops with an error' : `Exit code ${facts.exitCode}`) + often(facts),
  oom({ pod, container }) {
    const limit = container?.memLimitMi || pod.memLimitMi;
    return limit ? `Used more than its limit of ${limit} Mi` : 'Used more memory than it could get';
  },
  image: ({ pod, container }) => container?.image || pod.image,
  config: ({ message }) => firstSentence(message) || 'A ConfigMap or Secret does not exist',
  noroom({ message }) {
    const all = message.match(/^0\/(\d+) nodes/)?.[1], lacks = [...message.matchAll(/(\d+) Insufficient (cpu|memory)/g)];
    if (all && lacks.length === 1 && lacks[0][1] === all) return `Not enough ${lacks[0][2] === 'cpu' ? 'CPU' : 'memory'} on ${all} ${all === '1' ? 'node' : 'nodes'}`;
    return firstSentence(message) || 'No node can take this pod';
  },
  notready: () => 'Readiness check fails',
  failed: ({ exitCode, message, reason }) => (exitCode ? `Exit code ${exitCode}` : firstSentence(message) || reason || 'Kubernetes gives no reason'),
  unknown: ({ pod }) => `The node ${pod.node ? `${pod.node} ` : ''}does not answer`,
};

function nodeProof(pod, store) {
  const ready = store.nodes.get(pod.node)?.conditions.find((c) => c.type === 'Ready');
  return ready && ready.status !== 'True' ? [ready.reason && `Reason: ${ready.reason}`, ready.message && `Message: ${ready.message}`] : [];
}

// What Kubernetes told us about a pod with a problem.
export function factsOf(pod, state, store, now) {
  const container = culprit(pod, now);
  return {
    pod, container,
    exitCode: exitCodeOf(container, pod, state),
    restarts: container?.restarts ?? pod.restarts,
    message: pod.message || container?.message || '',
    reason: rawReason(pod, now) || container?.reason || '',
    owner: isAlone(pod) ? 'this pod' : workloadOf(pod, store).name,
  };
}

// Returns { title, short, text, proof: [string], tries: [string] }, or null if the state is no problem.
export function explain(pod, state, store, now = Date.now()) {
  if (!isProblem(state)) return null;
  const stopped = ['crash', 'oom', 'failed'].includes(state), facts = factsOf(pod, state, store, now), { container } = facts;
  const [text, ...tries] = TEXTS[state](facts);
  const proof = [
    facts.reason && `Reason: ${facts.reason}`,
    pod.containers.length > 1 && container && `Container: ${container.name}`,
    stopped && facts.exitCode !== null && `Exit code: ${facts.exitCode}`,
    facts.restarts > 0 && `Restarts: ${facts.restarts}`,
    facts.message && `Message: ${facts.message}`,
    ...(state === 'unknown' ? nodeProof(pod, store) : []),
  ];
  return { title: stateText(pod, now, store), short: SHORT[state](facts), text: sentence(text), proof: proof.filter(Boolean), tries };
}
