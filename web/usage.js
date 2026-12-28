// What pods and nodes use now, from Metrics Server. Only pure functions. store.usage is null until the first answer.
import { bytes } from './ui.js';

export const NEAR = .9; // from here on a container is close to its limit
const MISSING = 'CPU and memory are not shown, because this cluster has no Metrics Server.';

const percent = (share) => `${Math.round(share * 100)} %`;
export const cores = (m) => (m > 0 && m < 10 ? 'under 0.01' : String(+(m / 1000).toFixed(2)));
export const cpuText = (m) => `${cores(m)} CPU`;
export const memText = (mi) => bytes(mi) || 'under 1 Mi';

// Why there is nothing to see, or ''.
export function usageProblem({ usage }) {
  if (!usage?.error) return '';
  if (usage.error.code === 'missing') return MISSING;
  return usage.error.code === 'forbidden' ? 'You may not read CPU and memory in this cluster.' : 'CPU and memory could not be read just now.';
}

// [{ name, cpuM, memMi, cpuLimitM, memLimitMi, share }] of the containers that run. share: of the memory limit, or null.
export function containersOf(pod, { usage }) {
  const measured = usage?.pods[pod.id];
  if (!measured) return [];
  return pod.containers.filter((c) => c.state === 'running' && measured[c.name]).map(({ name, cpuLimitM, memLimitMi }) => {
    const { cpuM, memMi } = measured[name];
    return { name, cpuM, memMi, cpuLimitM, memLimitMi, share: memLimitMi ? memMi / memLimitMi : null };
  });
}

// { cpuM, memMi } of the whole pod, or null.
export function totalOf(pod, store) {
  const list = containersOf(pod, store);
  return list.length ? list.reduce((sum, c) => ({ cpuM: sum.cpuM + c.cpuM, memMi: sum.memMi + c.memMi }), { cpuM: 0, memMi: 0 }) : null;
}

// Kubernetes stops a container at its own limit, so the fullest container counts, not the sum. null: nothing measured, or no limit.
export function fullest(pod, store) {
  return containersOf(pod, store).filter((c) => c.share !== null).sort((a, b) => b.share - a.share)[0] || null;
}
export const isNear = (pod, store) => (fullest(pod, store)?.share ?? 0) >= NEAR;

export const memOfLimit = ({ memMi, memLimitMi, share }) => (share === null ? `${memText(memMi)}, no limit` : `${memText(memMi)} of ${memText(memLimitMi)} (${percent(share)})`);
export const cpuOfLimit = ({ cpuM, cpuLimitM }) => (cpuLimitM ? `${cores(cpuM)} of ${cpuText(cpuLimitM)} (${percent(cpuM / cpuLimitM)})` : `${cpuText(cpuM)}, no limit`);

// { cpu, mem, load } as shares of the whole node, or null. load is the larger one: it decides how deep the ship lies.
export function loadOf(node, { usage }) {
  const used = usage?.nodes[node.name];
  if (!used || !node.cpu || !node.memoryMi || !node.ready) return null;
  const cpu = used.cpuM / 1000 / node.cpu, mem = used.memMi / node.memoryMi;
  return { cpu, mem, load: Math.min(1, Math.max(cpu, mem)) };
}
export const usedText = (share) => `${percent(share)} used`;
