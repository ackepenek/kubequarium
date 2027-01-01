import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createDemoSource } from '../../web/demo-source.js';
import { podHash, rolloutOf } from '../../web/rollout.js';
import { isProblem, podsOf, podState, STATES } from '../../web/state.js';

const contract = JSON.parse(readFileSync(new URL('./contract.json', import.meta.url)));

// The demo on a pretend clock. objects has everything that it sent, by kind and id.
function open() {
  let time = Date.parse('2026-01-01T00:00:00Z'), serial = 0, seed = 1;
  const timers = new Map();
  const later = (fn, ms) => { timers.set(++serial, { fn, at: time + ms }); return serial; };
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const objects = { namespace: new Map(), node: new Map(), service: new Map(), ingress: new Map(), event: new Map(), workload: new Map(), pod: new Map(), usage: new Map() };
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
  assert.deepEqual(synced.sort(), ['CronJob', 'DaemonSet', 'Deployment', 'Job', 'StatefulSet', 'event', 'ingress', 'namespace', 'node', 'pod', 'service']);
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

// ---- versions ----

const ofShop = (kind, name) => ({ kind, ns: 'shop', name });
const historyOf = async (demo, object) => { const answer = demo.source.history(object); await demo.run(0.3); return answer; };
const backTo = (demo, object, revision) => {
  const { uid, generation } = demo.workload(`${object.kind}/${object.ns}/${object.name}`);
  return { verb: 'rollback', ...object, revision, uid, generation };
};
const keys = (object) => Object.keys(object).sort();

test('the history has exactly the fields of the contract, and its hashes are on the pods', async () => {
  const demo = open(), [revision] = contract.history.revisions;
  await demo.run(1);
  for (const workload of [...demo.objects.workload.values()].filter((w) => ['Deployment', 'StatefulSet', 'DaemonSet'].includes(w.kind))) {
    const { ok, history } = await historyOf(demo, workload);
    assert.equal(ok, true);
    assert.deepEqual(keys(history), keys(contract.history));
    assert.deepEqual([history.uid, history.generation], [workload.uid, workload.generation]);
    history.revisions.forEach((r, i) => {
      assert.deepEqual(keys(r), keys(revision));
      for (const change of [...r.changes, ...r.undo]) {
        assert.deepEqual(keys(change), keys(revision.changes[0]));
        assert.equal(Boolean(change.from || change.to), ['image', 'resources'].includes(change.what), 'no other values');
      }
      assert.equal(r.current, i === 0);
      assert.equal(r.undo.length > 0, i > 0);
      assert.equal(r.changes.length > 0, i < history.revisions.length - 1);
    });
    assert.ok(demo.pods(workload.id).every((pod) => podHash(pod) === history.revisions[0].hash), workload.id);
    assert.equal(workload.updateHash, workload.kind === 'DaemonSet' ? '' : history.revisions[0].hash);
  }
  const { history } = await historyOf(demo, ofShop('Deployment', 'web'));
  assert.deepEqual(history.revisions.map((r) => r.changes.map((c) => `${c.what} ${c.op} ${c.name}`).join()), ['resources changed memory limit', 'env added PAYMENT_URL', 'image changed ', '']);
  assert.deepEqual([(await historyOf(demo, ofShop('Deployment', 'nope'))).code, (await historyOf(demo, ofShop('CronJob', 'report'))).code], ['gone', 'invalid']);
});

test('going back makes the old version the newest, for pods and images too', async () => {
  for (const [kind, name, count] of [['Deployment', 'web', 4], ['StatefulSet', 'db', 3]]) {
    const demo = open(), object = ofShop(kind, name), id = `${kind}/shop/${name}`;
    demo.tool('Fix everything');
    await demo.run(40);
    const before = (await historyOf(demo, object)).history.revisions, oldest = before.at(-1);
    assert.equal(before.length, count);
    assert.equal((await demo.act(backTo(demo, object, 1))).ok, true);
    await demo.run(40);
    const after = (await historyOf(demo, object)).history.revisions;
    assert.deepEqual(after.map((r) => r.revision), [count + 1, ...before.slice(0, -1).map((r) => r.revision)], 'revision 1 got a new number');
    assert.equal(after[0].hash, oldest.hash);
    assert.ok(finished(demo.workload(id)));
    assert.deepEqual(demo.workload(id).images, oldest.images);
    assert.ok(demo.pods(id).every((p) => p.image === oldest.images[0] && p.memLimitMi === 128 && podHash(p) === oldest.hash));
  }
});

test('going back heals a bad version', async () => {
  const demo = open(), typo = { kind: 'Deployment', ns: 'lab', name: 'typo' };
  await demo.run(1);
  assert.equal(finished(demo.workload('Deployment/lab/typo')), false);
  await demo.act(backTo(demo, typo, 2));
  await demo.run(20);
  assert.ok(finished(demo.workload('Deployment/lab/typo')));
  assert.equal(demo.pods('Deployment/lab/typo')[0].image, 'registry.example/typo:1.4.0');
});

test('a rollback is refused if something else is there now', async () => {
  const demo = open(), web = ofShop('Deployment', 'web');
  await demo.run(1);
  const code = async (changes) => (await demo.act({ ...backTo(demo, web, 1), ...changes })).code;
  assert.equal(await code({ uid: 'x' }), 'conflict');
  assert.equal(await code({ generation: 1 }), 'conflict');
  assert.equal(await code({ revision: 99 }), 'gone');
  assert.equal(await code({ revision: 4 }), 'invalid', 'it runs now');
  assert.equal(await code({ name: 'nope' }), 'gone');
  const seen = backTo(demo, web, 1);
  await demo.act({ verb: 'scale', ...web, replicas: 4 });
  assert.equal((await demo.act(seen)).code, 'conflict', 'also before the page sees the other change');
});

test('restart, trouble and repair are versions', async () => {
  const demo = open(), changes = async (object) => (await historyOf(demo, object)).history.revisions[0].changes.map((c) => c.what);
  await demo.run(1);
  await demo.act({ verb: 'restart', ...ofShop('Deployment', 'web') });
  await demo.run(5);
  assert.deepEqual(await changes(ofShop('Deployment', 'web')), ['restart']);
  demo.tool('Fix everything');
  await demo.run(40);
  for (const [name, what] of [['crash', 'image'], ['hungry', 'resources']]) assert.deepEqual(await changes({ kind: 'Deployment', ns: 'lab', name }), [what]);
  const versions = () => [...demo.objects.workload.values()].filter((w) => w.kind === 'Deployment').map((w) => w.updateHash).join();
  let seen = 0;
  for (let i = 0; i < 8; i++) { // some troubles are a new version, some only break the pods
    const before = versions();
    demo.tool('Cause trouble');
    await demo.run(10);
    if (versions() !== before) seen++;
  }
  assert.ok(seen > 0 && seen < 8, `${seen} new versions`);
});

test('a paused Deployment scales, but replaces nothing until it is resumed', async () => {
  const demo = open(), object = { kind: 'Deployment', ns: 'bank', name: 'checkout' }, id = 'Deployment/bank/checkout';
  const hashes = () => demo.pods(id).filter((p) => p.phase !== 'Terminating').map(podHash);
  const count = (hash) => hashes().filter((h) => h === hash).length;
  await demo.run(1);
  const [old] = hashes();
  await demo.act({ verb: 'restart', ...object });
  await demo.run(1);
  const { updateHash } = demo.workload(id);
  assert.deepEqual([count(old), count(updateHash)], [4, 1]);
  assert.equal((await demo.act({ verb: 'pause', ...object })).ok, true);
  await demo.run(20);
  assert.equal(demo.workload(id).paused, true);
  const held = [count(old), count(updateHash)];
  assert.ok(held[0] > 0 && held[1] > 0, held.join());
  demo.pods(id);
  assert.equal(rolloutOf(demo.workload(id), demo.store).sure, true);
  for (const action of [{ verb: 'restart', ...object }, backTo(demo, object, 1)]) assert.equal((await demo.act(action)).code, 'invalid');
  await demo.act({ verb: 'scale', ...object, replicas: 6 });
  await demo.run(20);
  assert.equal(hashes().length, held[0] + held[1] + 2);
  assert.equal(count(updateHash), held[1]);
  const pod = demo.pods(id).find((p) => podHash(p) === old);
  await demo.act({ verb: 'delete', kind: 'Pod', ns: 'bank', name: pod.name, uid: pod.uid });
  await demo.run(10);
  assert.equal(count(old), held[0] + 2, 'the same version comes again');
  await demo.act({ verb: 'resume', ...object });
  await demo.run(1);
  demo.pods(id);
  assert.ok(rolloutOf(demo.workload(id), demo.store)?.sure, 'the rollout goes on');
  await demo.run(40);
  assert.deepEqual([count(old), count(updateHash)], [0, 6]);
  assert.equal((await demo.act({ verb: 'pause', kind: 'StatefulSet', ns: 'shop', name: 'db' })).code, 'invalid');
});

test('the new pods of a demo rollout are never mixed up with the old ones', async () => {
  for (const [kind, name] of [['Deployment', 'cart'], ['StatefulSet', 'db'], ['DaemonSet', 'log-agent']]) {
    const demo = open(), id = `${kind}/shop/${name}`;
    demo.tool('Fix everything');
    await demo.run(30);
    const before = demo.pods(id).map((p) => p.uid);
    await demo.act({ verb: 'restart', ...ofShop(kind, name) });
    let seen = 0;
    for (let i = 0; i < 100; i++) {
      await demo.run(0.2);
      if (kind === 'DaemonSet' && i % 25 === 0) { const pod = demo.pods(id).find((p) => before.includes(p.uid)); if (pod) await demo.act({ verb: 'delete', kind: 'Pod', ns: 'shop', name: pod.name, uid: pod.uid }); }
      demo.pods(id);
      const rollout = rolloutOf(demo.workload(id), demo.store);
      if (!rollout?.sure) continue;
      seen++;
      assert.ok(rollout.fresh.every((p) => !before.includes(p.uid)) && [...rollout.old, ...rollout.leaving].every((p) => before.includes(p.uid)));
    }
    assert.ok(seen > 5, `${kind}: ${seen}`);
  }
});

test('a node can be closed and opened, and its pods move to other nodes', async () => {
  const { objects, act, run } = open();
  await run(1);
  const node = objects.node.get('node-a'), on = () => [...objects.pod.values()].filter((pod) => pod.node === 'node-a');
  assert.equal((await act({ verb: 'cordon', kind: 'Node', ns: '', name: 'node-a', uid: 'other' })).code, 'conflict');
  assert.equal(node.unschedulable, false);
  assert.equal((await act({ verb: 'cordon', kind: 'Node', ns: '', name: 'node-a', uid: 'demo-node-a' })).ok, true);
  await run(3);
  assert.equal(objects.node.get('node-a').unschedulable, true);
  const pod = on().find(({ ownerKind }) => ownerKind === 'Deployment');
  assert.equal((await act({ verb: 'evict', kind: 'Pod', ns: pod.ns, name: pod.name, uid: pod.uid })).ok, true);
  await run(60);
  assert.ok(!objects.pod.has(pod.id));
  assert.ok(!on().some(({ created }) => Date.parse(created) > Date.parse(pod.created) && Date.parse(created) > Date.parse('2026-01-01T00:00:05Z')), 'no new pod comes to a closed node');
  await act({ verb: 'uncordon', kind: 'Node', ns: '', name: 'node-a', uid: 'demo-node-a' });
  await run(3);
  assert.equal(objects.node.get('node-a').unschedulable, false);
});

test('one budget says no for some time, and then yes', async () => {
  const { objects, act, run } = open();
  await run(1);
  const db = [...objects.pod.values()].find(({ ns, owner }) => ns === 'shop' && owner === 'db'), evict = { verb: 'evict', kind: 'Pod', ns: db.ns, name: db.name, uid: db.uid };
  const first = await act(evict);
  assert.equal(first.code, 'budget');
  assert.ok(first.message);
  await run(20);
  assert.equal((await act(evict)).ok, true);
});
