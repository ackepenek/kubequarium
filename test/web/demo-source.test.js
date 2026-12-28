import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createDemoSource } from '../../web/demo-source.js';
import { isProblem, podsOf, podState, STATES } from '../../web/state.js';

const contract = JSON.parse(readFileSync(new URL('./contract.json', import.meta.url)));

// The demo on a pretend clock. objects has everything that it sent, by kind and id.
function open() {
  let time = Date.parse('2026-01-01T00:00:00Z'), serial = 0, seed = 1;
  const timers = new Map();
  const later = (fn, ms) => { timers.set(++serial, { fn, at: time + ms }); return serial; };
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const objects = { namespace: new Map(), node: new Map(), service: new Map(), event: new Map(), workload: new Map(), pod: new Map(), usage: new Map() };
  const messages = [];
  const source = createDemoSource({ later, random, now: () => time });
  const stop = source.subscribe((message) => {
    messages.push(message);
    if (message.type === 'SET') objects[message.kind].set(message.object.id, message.object);
    if (message.type === 'DELETED') objects[message.kind].delete(message.object.id);
  });
  const run = async (seconds) => {
    for (const end = time + seconds * 1000; ;) {
      const next = [...timers].filter(([, t]) => t.at <= end).sort(([a, s], [b, t]) => s.at - t.at || a - b)[0];
      if (!next) { time = end; return; }
      timers.delete(next[0]);
      time = Math.max(time, next[1].at);
      next[1].fn();
      await null;
    }
  };
  const store = { version: 0, pods: objects.pod, workloads: objects.workload, services: objects.service, nodes: objects.node };
  return {
    source, stop, messages, objects, run, timers, store,
    states: () => { store.version++; return [...objects.pod.values()].map((pod) => podState(pod, time, store)); },
    pods: (id) => { store.version++; return podsOf(id, store); },
    workload: (id) => objects.workload.get(id),
    act: async (action) => { const answer = source.act(action); await run(0.3); return answer; },
    tool: (label) => source.tools.find((t) => t.label === label).run(),
  };
}

const finished = (w) => w.updated === w.desired && w.replicas === w.desired && w.available === w.desired;

test('the demo starts with every pod state', async () => {
  const demo = open();
  assert.equal(demo.messages.length, 0, 'nothing comes before subscribe returns');
  await demo.run(0);
  assert.deepEqual(Object.keys(STATES).filter((state) => !demo.states().includes(state)), []);
  assert.deepEqual(demo.messages[0], { kind: 'link', type: 'UP' });
  const synced = demo.messages.filter((m) => m.type === 'SYNCED').map((m) => m.source || m.kind);
  assert.deepEqual(synced.sort(), ['CronJob', 'DaemonSet', 'Deployment', 'Job', 'StatefulSet', 'event', 'namespace', 'node', 'pod', 'service']);
});

test('every object has the fields of the contract', async () => {
  const demo = open();
  await demo.run(120);
  for (const { kind, type, object } of demo.messages.filter((m) => m.type === 'SET')) {
    assert.deepEqual(Object.keys(object).sort(), Object.keys(contract[kind]).sort(), `${kind} ${type} ${object.id}`);
    if (kind === 'pod') for (const c of object.containers) assert.deepEqual(Object.keys(c).sort(), Object.keys(contract.pod.containers[0]).sort());
  }
});

test('scale adds and removes pods', async () => {
  const demo = open(), id = 'Deployment/bank/checkout';
  await demo.run(5);
  const before = demo.workload(id).generation;
  assert.deepEqual(await demo.act({ verb: 'scale', kind: 'Deployment', ns: 'bank', name: 'checkout', replicas: 7 }), { ok: true, generation: before + 1 });
  assert.equal(demo.workload(id).generation, before, 'the old object is still there after the answer');
  await demo.run(10);
  assert.equal(demo.workload(id).generation, before + 1);
  assert.equal(demo.pods(id).length, 7);
  assert.ok(finished(demo.workload(id)));
  await demo.act({ verb: 'scale', kind: 'Deployment', ns: 'bank', name: 'checkout', replicas: 0 });
  await demo.run(10);
  assert.equal(demo.pods(id).length, 0);
});

for (const [kind, name] of [['Deployment', 'cart'], ['StatefulSet', 'db']]) {
  test(`restart replaces each pod of a ${kind}, and never all at once`, async () => {
    const demo = open(), id = `${kind}/shop/${name}`;
    demo.tool('Fix everything');
    await demo.run(20);
    const old = demo.pods(id).map((p) => p.uid), { desired } = demo.workload(id);
    assert.equal((await demo.act({ verb: 'restart', kind, ns: 'shop', name })).ok, true);
    let least = Infinity;
    for (let i = 0; i < 60; i++) { await demo.run(0.5); least = Math.min(least, demo.workload(id).ready); }
    assert.ok(finished(demo.workload(id)), JSON.stringify(demo.workload(id)));
    assert.equal(least, kind === 'Deployment' ? desired : desired - 1);
    assert.equal(demo.pods(id).length, desired);
    assert.ok(demo.pods(id).every((p) => !old.includes(p.uid)));
  });
}

test('OnDelete: a restart changes nothing until a pod is deleted', async () => {
  const demo = open(), id = 'DaemonSet/shop/log-agent';
  await demo.run(1);
  await demo.act({ verb: 'restart', kind: 'DaemonSet', ns: 'shop', name: 'log-agent' });
  await demo.run(10);
  assert.equal(demo.workload(id).updated, 0);
  const pod = demo.pods(id).find((p) => p.ready);
  await demo.act({ verb: 'delete', kind: 'Pod', ns: 'shop', name: pod.name, uid: pod.uid });
  await demo.run(10);
  assert.equal(demo.workload(id).updated, 1);
});

test('a deleted pod comes again only if it has a workload', async () => {
  const demo = open();
  await demo.run(1);
  const kill = ({ ns, name, uid }) => demo.act({ verb: 'delete', kind: 'Pod', ns, name, uid });
  const [db] = demo.pods('StatefulSet/shop/db');
  assert.equal((await kill({ ...db, uid: 'another' })).code, 'conflict');
  assert.deepEqual(await kill(db), { ok: true, generation: null });
  await kill(demo.objects.pod.get('shop/debug-shell'));
  await demo.run(10);
  assert.notEqual(demo.objects.pod.get(db.id).uid, db.uid);
  assert.equal(demo.objects.pod.has('shop/debug-shell'), false);
  assert.equal((await kill(demo.objects.pod.get('shop/debug-shell') || { ns: 'shop', name: 'debug-shell', uid: 'x' })).code, 'gone');
});

test('wrong actions are refused', async () => {
  const demo = open();
  await demo.run(1);
  const code = async (action) => (await demo.act({ ns: 'shop', name: 'web', kind: 'Deployment', ...action })).code;
  assert.equal(await code({ verb: 'scale', replicas: 501 }), 'invalid');
  assert.equal(await code({ verb: 'scale', replicas: 1, kind: 'DaemonSet', name: 'log-agent' }), 'invalid');
  assert.equal(await code({ verb: 'drain' }), 'invalid');
  assert.equal(await code({ verb: 'restart', name: 'nope' }), 'gone');
});

test('the tools break the cluster and repair it', async () => {
  const demo = open();
  const problems = () => demo.states().filter(isProblem).length;
  await demo.run(0);
  demo.tool('Fix everything');
  await demo.run(50);
  assert.equal(problems(), 0, demo.states().join());
  assert.ok([...demo.objects.node.values()].every((n) => n.ready && !n.unschedulable));
  for (let i = 0; i < 12; i++) { // more often than there are workloads to break
    demo.tool('Cause trouble');
    await demo.run(40);
    if (i === 0) assert.ok(problems() > 0);
  }
  for (let i = 0; i < 6; i++) demo.tool('Stop a node');
  await demo.run(5);
  assert.ok(demo.states().includes('unknown'));
  assert.equal([...demo.objects.node.values()].filter((n) => n.ready).length, 1, 'one node always stays');
  demo.tool('Fix everything');
  await demo.run(60);
  assert.equal(problems(), 0, demo.states().join());
  for (const w of demo.objects.workload.values()) if (w.kind === 'Deployment') assert.ok(finished(w), w.id);
});

test('logs', async () => {
  const demo = open();
  await demo.run(1);
  const read = async (id, previous = false) => {
    const lines = [], stop = demo.source.logs({ ns: demo.pods(id)[0].ns, pod: demo.pods(id)[0].name, container: 'app', previous }, (line) => lines.push(line));
    assert.equal(lines.length, 0);
    await demo.run(3.1);
    stop();
    const count = lines.length;
    await demo.run(3);
    assert.equal(lines.length, count, 'silent after stop');
    assert.deepEqual(lines[0], { reset: true });
    return lines.slice(1);
  };
  assert.ok((await read('Deployment/shop/cart')).length > 41);
  const crashed = await read('Deployment/lab/crash');
  assert.deepEqual([crashed.at(-2).line, crashed.at(-1).end], ['fatal: cannot start', { exitCode: 3 }]);
  assert.deepEqual((await read('Deployment/lab/crash', true)).at(-1).end, { exitCode: 3 });
  assert.equal((await read('Deployment/lab/typo'))[0].code, 'notstarted');
  assert.equal((await read('Deployment/shop/cart', true))[0].code, 'other');
});

test('a closed demo is silent, and it does not grow without end', async () => {
  const demo = open();
  await demo.run(3600);
  assert.ok(demo.objects.event.size <= 150);
  assert.ok(demo.objects.pod.size < 40, `${demo.objects.pod.size} pods`);
  demo.source.close();
  const count = demo.messages.length;
  await demo.run(100);
  assert.equal(demo.messages.length, count);
});
