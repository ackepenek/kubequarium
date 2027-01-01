// How a request reaches the pods: Ingress, Service, pods, and where that way breaks. Only pure functions.
// The map, the panel, the list of services and the finder all use these rules, so there is no second set of them.
import { APP_NAME } from './name.js';
import { matches, podsOf, podsOfService } from './state.js'; // state.js uses isBroken() for a filter: both only inside functions

export const isThere = (pod) => pod.phase !== 'Terminating' && pod.phase !== 'Succeeded';

// The list was read, and it may be read. Old data still counts: the page shows that it is old.
export function isRead(store, kind) {
  const { syncs, error } = store.status.kinds[kind];
  return syncs > 0 && !['forbidden', 'outside'].includes(error?.code);
}

// ---- from a service to its pods ----

const findsPods = ({ type, selector }) => type !== 'ExternalName' && Object.keys(selector).length > 0;
const isAsleep = (service, store) => (w) => w.ns === service.ns && w.desired === 0 && ['Deployment', 'StatefulSet'].includes(w.kind) && !podsOf(w.id, store).length
  && Object.entries(service.selector).every(([name, value]) => w.selector[name] === value);

// Where the way from the service to its pods ends: { gap, title, text, pods, ready }, or null if nobody can know it.
// gap: '' for none, 'match', 'asleep' (with workload) or 'ready'.
export function tellService(service, store) {
  if (!findsPods(service)) return null;
  const pods = podsOfService(service, store).filter(isThere), ready = pods.filter((pod) => pod.ready).length, all = pods.length;
  const say = (gap, title, text, more) => ({ gap, title, text, pods, ready, ...more });
  if (!all) {
    const workload = [...store.workloads.values()].find(isAsleep(service, store));
    if (workload) return say('asleep', 'Its workload is scaled to 0', `${workload.name} has no pods now, so requests to this service get no answer.`, { workload });
    return say('match', 'No pod matches this selector', `Requests to this service get no answer. No pod in ${service.ns} has the labels that it looks for.`);
  }
  if (service.notReadyToo) return say('', '', `Requests go to ${all === 1 ? 'its pod' : `all ${all} pods`}, also if they are not ready.`);
  if (!ready) return say('ready', 'No pod behind it is ready', 'Requests to it fail now.');
  return say('', '', ready === all ? `Requests go to ${all === 1 ? '1 ready pod' : `${all} ready pods`}.` : `Requests go to ${ready} of ${all} pods. The others are not ready.`);
}

// Scaled to 0 is no break: somebody did it on purpose.
export const isBroken = (service, store) => isRead(store, 'pod') && ['match', 'ready'].includes(tellService(service, store)?.gap);

const NO_SIGHT = `${APP_NAME} cannot see where this goes`;

// The end of the way, for the map: { state, code, text, pods, ready }. state: fine, broken, asleep, hidden or unknown.
function endOf(service, store) {
  const { name } = service, end = (state, code, text, { pods = [], ready = 0 } = {}) => ({ state, code, text, pods, ready });
  if (!findsPods(service)) return end('hidden', '', NO_SIGHT);
  if (!isRead(store, 'pod')) return end('unknown', '', 'Not known: the pods are not read');
  const told = tellService(service, store), { gap, pods, ready, workload } = told;
  if (gap === 'match') return end('broken', 'nopods', `No pod matches the selector of ${name}`);
  if (gap === 'ready') return end('broken', 'notready', `No pod of ${name} is ready`, told);
  if (gap === 'asleep') return end('asleep', '', `${name} has 0 pods because ${workload.name} is scaled to 0`);
  return end('fine', '', `${ready} of ${pods.length} ready`, told);
}

// ---- from an ingress to its services ----

const hasPort = ({ ports }, port) => !port || ports.some((p) => String(p.port) === port || p.name === port);
export const portsText = ({ ports }) => ports.map(({ name, port }) => (name ? `${port} (${name})` : String(port))).join(', ');

// Where one rule of an ingress leads: { id, rule, service, name, state, code, text }. service: the object, or null.
// state is about this part of the way only. The way from the service to its pods has its own.
export function linksOf(ingress, store) {
  return ingress.rules.map((rule, i) => {
    const name = rule.service, service = store.services.get(`${ingress.ns}/${name}`) || null;
    const link = (state, code, text) => ({ id: `${ingress.id} ${i}`, ingress: ingress.id, rule, name, service, state, code, text });
    if (rule.resource) return link('hidden', '', NO_SIGHT);
    if (!isRead(store, 'service')) return link('unknown', '', 'Not known: the services are not read');
    if (!service) return link('broken', 'noservice', `Service ${name} does not exist`);
    if (service.type !== 'ExternalName' && !hasPort(service, rule.port)) return link('broken', 'noport', `Service ${name} has no port ${rule.port}`);
    return link('fine', '', '');
  });
}

// The first break of a rule, from the ingress to the pods: { code, text }, or null.
export function breakOfLink(link, store) {
  if (link.code) return { code: link.code, text: link.text };
  const end = link.service && link.state === 'fine' && endOf(link.service, store);
  return end && end.code ? { code: end.code, text: end.text } : null;
}
export const isIngressBroken = (ingress, store) => linksOf(ingress, store).some((link) => breakOfLink(link, store));

export const ingressesOf = (service, store) => [...store.ingresses.values()].filter(({ ns, rules }) => ns === service.ns && rules.some((rule) => rule.service === service.name))
  .sort((a, b) => compare(a.name, b.name));

export const hostText = ({ host }) => host || 'Any host';
export const pathText = ({ path, fallback }) => (fallback ? 'Everything else' : path || '/');
// tls without hosts counts for all of them.
export const hasTls = ({ tls }, host) => tls.some(({ hosts }) => !hosts.length || hosts.some((one) => one === host || (one.startsWith('*.') && host.replace(/^[^.]+/, '*') === one)));

// ---- the whole map ----

const compare = new Intl.Collator('en', { numeric: true }).compare;
const isSystem = (ns) => ns.startsWith('kube-') || ns === 'local-path-storage';

// Ingresses and services that hang together are one way: an ingress with two paths, or two ingresses for one service.
function joined(ns, ingresses, services, store) {
  const ways = new Set(), wayOf = new Map(); // id of a stop -> its way
  const stopOf = (id, name, service, end) => ({ id, ns, name, service, ...end });
  const add = (way, stop) => { way.stops.push(stop); wayOf.set(stop.id, way); };
  const merge = (into, from) => {
    if (into === from) return;
    into.ingresses.push(...from.ingresses); into.links.push(...from.links);
    from.stops.forEach((stop) => add(into, stop));
    ways.delete(from);
  };
  for (const ingress of ingresses) {
    const way = { ingresses: [ingress], stops: [], links: [] };
    ways.add(way);
    for (const link of linksOf(ingress, store)) {
      const id = link.rule.resource ? `${link.id} resource` : `${ns}/${link.name}`;
      way.links.push({ ...link, stop: id });
      if (wayOf.has(id)) { merge(way, wayOf.get(id)); continue; }
      const missing = { state: { broken: 'missing' }[link.state] || link.state, code: '', text: link.text, pods: [], ready: 0 };
      add(way, stopOf(id, link.rule.resource ? 'Not a Service' : link.name, link.service, link.service ? endOf(link.service, store) : missing));
    }
  }
  for (const service of services) {
    if (wayOf.has(service.id)) continue;
    const way = { ingresses: [], stops: [], links: [] };
    ways.add(way);
    add(way, stopOf(service.id, service.name, service, endOf(service, store)));
  }
  return [...ways];
}

// Every break once, in the order of the way: { code, text, sel }. sel: the object that shows what to do.
function breaksOf({ links, stops }) {
  const found = new Map();
  for (const { code, text, ingress, stop } of links) if (code && !found.has(text)) found.set(text, { code, text, stop, sel: selOf('ingress', ingress) });
  for (const { code, text, id } of stops) if (code) found.set(text, { code, text, stop: id, sel: selOf('service', id) });
  return [...found.values()];
}
const selOf = (kind, id) => { const at = id.indexOf('/'); return { kind, ns: id.slice(0, at), name: id.slice(at + 1) }; };

const rankOf = (way) => (way.breaks.length ? 0 : way.ingresses.length ? 1 : 2);
function finish(way, ns) {
  way.ingresses.sort((a, b) => compare(a.name, b.name));
  const [first] = [...way.ingresses, ...way.stops], breaks = breaksOf(way);
  const kind = way.ingresses.length ? 'ingress' : 'service';
  return { ...way, ns, id: `${kind}/${first.id}`, name: first.name, breaks };
}

// [{ ns, system, ways, all, broken }], one for each namespace. ways: those that the search finds, the broken ones first, then those with an ingress.
// all and broken count without the search, because how things are does not depend on it.
export function waysOf(store, route, now) {
  const spaces = new Map(), space = (ns) => { if (!spaces.has(ns)) spaces.set(ns, { ingresses: [], services: [] }); return spaces.get(ns); };
  for (const kind of ['ingresses', 'services']) for (const object of store[kind].values()) if (!route.ns || object.ns === route.ns) space(object.ns)[kind].push(object);
  const groups = [...spaces].map(([ns, { ingresses, services }]) => {
    const all = joined(ns, ingresses.sort((a, b) => compare(a.name, b.name)), services, store).map((way) => finish(way, ns))
      .sort((a, b) => rankOf(a) - rankOf(b) || compare(a.name, b.name));
    return { ns, system: isSystem(ns), all, ways: route.q ? all.filter((way) => isFound(way, route.q, store, now)) : all, broken: all.filter(({ breaks }) => breaks.length).length };
  });
  return groups.sort((a, b) => a.system - b.system || compare(a.ns, b.ns));
}

// The breaks that the pods do not tell already: [{ code, text, sel }]. Pods that are not ready, or that a workload still has to make, are the problem themselves.
export function breaksToTell(store, ns, now) {
  const isComing = ({ sel }) => {
    const service = store.services.get(`${sel.ns}/${sel.name}`);
    return [...store.workloads.values()].some((w) => w.ns === sel.ns && w.desired > 0 && Object.entries(service.selector).every(([name, value]) => w.selector?.[name] === value));
  };
  return waysOf(store, { ns, q: '' }, now).flatMap(({ all }) => all.flatMap(({ breaks }) => breaks))
    .filter((one) => one.code !== 'notready' && !(one.code === 'nopods' && isComing(one)));
}

function isFound({ ingresses, stops }, q, store, now) {
  const fits = (kind, object) => matches(kind, object, { ns: '', q, filter: '' }, store, now);
  return ingresses.some((ingress) => fits('ingress', ingress)) || stops.some(({ service, pods }) => (service && fits('service', service)) || pods.some((pod) => fits('pod', pod)));
}

// ---- one way, or a part of it ----

// The parts that belong to an object of the address: a Set of ids of ingresses ("ingress ID"), links ("link ID") and stops ("stop ID"), or null if it is not on this way.
export function partsOf({ ingresses, links, stops }, sel) {
  if (!sel) return null;
  const id = `${sel.ns}/${sel.name}`;
  let own;
  if (sel.kind === 'ingress') own = ingresses.some((ingress) => ingress.id === id) && links.filter((link) => link.ingress === id);
  else {
    const mine = new Set(stops.filter((stop) => (sel.kind === 'service' ? stop.id === id : sel.kind === 'pod' && stop.pods.some((pod) => pod.id === id))).map((stop) => stop.id));
    own = mine.size > 0 && links.filter((link) => mine.has(link.stop));
    if (own && !own.length) return new Set([...mine].map((stop) => `stop ${stop}`));
  }
  if (!own) return null;
  return new Set([...(sel.kind === 'ingress' ? [`ingress ${id}`] : []), ...own.flatMap((link) => [`ingress ${link.ingress}`, `link ${link.id}`, `stop ${link.stop}`])]);
}

// For a screen reader, and for the line under a chosen way.
export function wayText({ stops, links, breaks }, parts) {
  const isOn = (kind, id) => !parts || parts.has(`${kind} ${id}`), mine = stops.filter(({ id }) => isOn('stop', id));
  const broken = breaks.filter((one) => mine.some(({ id }) => id === one.stop) && (one.code !== 'noport' || links.some((link) => link.text === one.text && isOn('link', link.id))));
  if (broken.length) return `${broken.map(({ text }) => text).join('. ')}.`;
  return `${mine.map(({ name, state, text }) => (state === 'fine' ? `${name}: ${text}` : text)).join('. ')}. No break found.`;
}
