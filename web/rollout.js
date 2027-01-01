// Which pods of a workload are new and which are old, while Kubernetes replaces them.
import { podsOf } from './state.js';

const KINDS = ['Deployment', 'StatefulSet', 'DaemonSet'];
const ENDED = ['Succeeded', 'Failed']; // Kubernetes does not count these pods, and they never leave alone
// What a Deployment says about a new version until it is complete. A change of the scale does not bring these back.
const UNDER_WAY = ['NewReplicaSetCreated', 'FoundNewReplicaSet', 'ReplicaSetUpdated', 'ProgressDeadlineExceeded'];

// Pods of one version have the same hash. '' if the pod does not say it.
export const podHash = ({ labels }) => labels['pod-template-hash'] || labels['controller-revision-hash'] || '';

export const isStuck = ({ conditions }) => conditions.some((c) => c.type === 'Progressing' && c.status === 'False');
const isUnderWay = ({ conditions }) => conditions.some((c) => c.type === 'Progressing' && UNDER_WAY.includes(c.reason));

const checked = new WeakMap(); // store -> { uid, generation, hash }: the last answer that was sure

const replacing = new WeakMap(); // store -> { uid, generation }: old pods were seen, and not all new ones work yet

// The only hash with the right number of pods. The number can be a moment older than the pods, but the new version always has the youngest pod.
function counted(byHash, same) {
  if (same.length !== 1) return '';
  const youngest = (pods) => Math.max(...pods.map((pod) => Date.parse(pod.created) || 0)), last = youngest(byHash.get(same[0]));
  return [...byHash.values()].every((pods) => youngest(pods) <= last) ? same[0] : '';
}

// The hash of the new pods, or '' if it is not sure. byHash: hash -> pods.
function newHash(workload, byHash, store) {
  const { uid, generation, updated, updateHash } = workload, known = checked.get(store), mine = known?.uid === uid ? known : null;
  if (workload.observedGeneration < generation) return ''; // hash and numbers are about the version before
  // One generation has one new version. So a pod that comes a moment before its number changes nothing.
  if (mine?.generation === generation && (!updateHash || updateHash === mine.hash)) return mine.hash;
  const same = [...byHash.keys()].filter((hash) => byHash.get(hash).length === updated);
  const hash = updateHash && (byHash.get(updateHash)?.length || 0) === updated ? updateHash : counted(byHash, same);
  // Right after a rollback Kubernetes can still name the version before. With equal numbers nobody can see that.
  if (!hash || (mine && mine.generation !== generation && mine.hash === hash && same.length > 1)) return '';
  // Only pods that were seen are a proof. With a Recreate, "0 pods" also fits the version before.
  if (byHash.has(hash) && (updateHash || byHash.size > 1)) checked.set(store, { uid, generation, hash });
  return hash;
}

// null if nothing runs, else { fresh, old, wanted, ready, leaving, sure }.
// fresh and old: pods that stay for now. leaving: old pods that terminate. wanted: how many new pods there will be. ready: how many of them work.
// sure is false if nobody can say which pods are new. Then fresh and old are empty, leaving has all that terminate, and ready is the lowest possible number.
export function rolloutOf(workload, store) {
  if (!KINDS.includes(workload.kind) || !workload.desired) return null;
  const byHash = new Map(), leaving = [];
  let count = 0;
  for (const pod of podsOf(workload.id, store)) {
    if (ENDED.includes(pod.phase)) continue;
    if (pod.phase === 'Terminating') { leaving.push(pod); continue; }
    const hash = podHash(pod);
    if (!byHash.has(hash)) byHash.set(hash, []);
    byHash.get(hash).push(pod);
    count++;
  }
  const wanted = Math.max(0, workload.desired - workload.partition);
  const hash = byHash.has('') || (!count && workload.replicas > 0) ? '' : newHash(workload, byHash, store);
  if (!hash) {
    if (byHash.size < 2 && workload.updated >= workload.replicas) return null;
    const ready = Math.max(0, workload.available - Math.max(0, workload.replicas - workload.updated));
    return { fresh: [], old: [], wanted, ready: Math.min(ready, wanted), leaving, sure: false };
  }
  const fresh = byHash.get(hash) || [], old = [...byHash].filter(([key]) => key !== hash).flatMap(([, pods]) => pods);
  const ready = Math.min(fresh.filter((pod) => pod.ready).length, wanted), oldLeaving = leaving.filter((pod) => podHash(pod) !== hash);
  // Without old pods it is a change of the scale, or a pod that came again. It is more if a Deployment says so, or if this rollout had old pods.
  const { uid, generation } = workload, last = replacing.get(store), had = last?.uid === uid && last.generation === generation;
  const runs = old.length > 0 || (ready < wanted && (oldLeaving.length > 0 || had || isUnderWay(workload)));
  if (old.length || oldLeaving.length) replacing.set(store, { uid, generation });
  else if (had && ready >= wanted) replacing.delete(store);
  return runs ? { fresh, old, wanted, ready, leaving: oldLeaving, sure: true } : null;
}
