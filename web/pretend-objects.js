// The YAML and the ConfigMaps of both pretend clusters, with the same rules as object.go: values are hidden until they are asked for.
const HIDDEN = '<hidden>';

const plain = (text) => /^[A-Za-z][\w./-]*( [\w./-]+)*$/.test(text) && !/^(true|false|null|yes|no|on|off|y|n)$/i.test(text);
const scalar = (value) => (typeof value === 'string' && value !== HIDDEN && !plain(value) ? JSON.stringify(value) : String(value));

// Only for the objects of this file. Keys are sorted, as in the real program.
export function toYaml(value, indent = '') {
  const isList = Array.isArray(value);
  return (isList ? value : Object.keys(value).sort()).map((one) => {
    const inner = isList ? one : value[one], start = `${indent}${isList ? '-' : `${one}:`}`;
    if (typeof inner === 'string' && inner.includes('\n')) return `${start} |\n${inner.trimEnd().split('\n').map((line) => (line ? `${indent}  ${line}` : '')).join('\n')}\n`;
    if (inner === null || typeof inner !== 'object') return `${start} ${scalar(inner)}\n`;
    if (!Object.keys(inner).length) return `${start} ${Array.isArray(inner) ? '[]' : '{}'}\n`;
    if (isList) return `${start} ${toYaml(inner, `${indent}  `).slice(indent.length + 2)}`;
    return `${start}\n${toYaml(inner, Array.isArray(inner) ? indent : `${indent}  `)}`;
  }).join('');
}

// { yaml, hidden, resourceVersion }. object has the real values. values: show them.
export function pretendAnswer(object, values) {
  let hidden = 0;
  const hide = (value) => {
    if (value === null || typeof value !== 'object') { hidden++; return HIDDEN; }
    return Array.isArray(value) ? value.map(hide) : Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, hide(inner)]));
  };
  const walk = (value, key) => {
    if (value === null || typeof value !== 'object') return value;
    if (['annotations', 'args', 'command'].includes(key)) return hide(value);
    if (key === 'env') return value.map((one) => ('value' in one ? { ...one, value: hide(one.value) } : one));
    return Array.isArray(value) ? value.map((one) => walk(one)) : Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, object.kind === 'ConfigMap' && name === 'data' ? hide(inner) : walk(inner, name)]));
  };
  return { yaml: toYaml(values ? object : walk(object)), hidden, resourceVersion: object.metadata.resourceVersion };
}

const API = { Deployment: 'apps/v1', StatefulSet: 'apps/v1', DaemonSet: 'apps/v1', Job: 'batch/v1', CronJob: 'batch/v1', Ingress: 'networking.k8s.io/v1' };
const metadata = ({ ns, name, created, labels }, uid) => ({ name, ...(ns && { namespace: ns }), uid, creationTimestamp: created || '2026-01-01T00:00:00Z', resourceVersion: '4711', ...(labels && Object.keys(labels).length && { labels }) });
const container = (c, env) => ({
  name: c.name, image: c.image, command: ['/app/server', '--listen=:8080'], env,
  resources: { limits: { cpu: `${c.cpuLimitM}m`, memory: `${c.memLimitMi}Mi` }, requests: { cpu: `${c.cpuRequestM}m`, memory: `${c.memRequestMi}Mi` } },
});
const ENV = [{ name: 'PORT', value: '8080' }, { name: 'PAYMENT_URL', value: 'https://pay.example/?token=pretend' }];

// localData: the pod has a volume of the kind emptyDir
export function podObject(pod, localData) {
  return {
    apiVersion: 'v1', kind: 'Pod', metadata: metadata(pod, pod.uid),
    spec: {
      containers: pod.containers.map((c) => container(c, ENV)), ...(pod.node && { nodeName: pod.node }), restartPolicy: pod.restartPolicy,
      ...(localData && { volumes: [{ name: 'cache', emptyDir: {} }] }),
    },
    status: { phase: pod.phase === 'Terminating' ? 'Running' : pod.phase, ...(pod.ip && { podIP: pod.ip }) },
  };
}

export const nodeObject = (node, uid) => ({
  apiVersion: 'v1', kind: 'Node', metadata: metadata({ ...node, labels: { 'kubernetes.io/hostname': node.name } }, uid),
  spec: { podCIDR: '10.1.0.0/24', ...(node.unschedulable && { unschedulable: true }) },
  status: { capacity: { cpu: String(node.cpu), memory: `${node.memoryMi}Mi`, pods: String(node.maxPods) }, nodeInfo: { kubeletVersion: node.version } },
});

export function workloadObject(workload) {
  const { kind, desired, images, selector, schedule, strategy } = workload, labels = selector;
  const template = { metadata: { labels }, spec: { containers: images.map((image, i) => ({ name: i ? `app-${i}` : 'app', image, env: ENV })) } };
  const spec = kind === 'CronJob' ? { schedule, jobTemplate: { spec: { template } } }
    : { ...(kind !== 'DaemonSet' && kind !== 'Job' && { replicas: desired }), ...(kind !== 'Job' && { selector: { matchLabels: labels } }), ...(kind === 'Deployment' && strategy && { strategy: { type: strategy } }), template };
  return { apiVersion: API[kind], kind, metadata: { ...metadata(workload, workload.uid), annotations: { 'example.com/team': 'the shop team' } }, spec };
}

export const serviceObject = (service) => ({
  apiVersion: 'v1', kind: 'Service', metadata: metadata(service, `uid-service-${service.name}`),
  spec: { type: service.type, clusterIP: service.clusterIP, selector: service.selector, ports: service.ports.map(({ name, port, target, protocol }) => ({ name, port, targetPort: target, protocol })) },
});

export const ingressObject = (ingress) => ({
  apiVersion: API.Ingress, kind: 'Ingress', metadata: metadata(ingress, `uid-ingress-${ingress.name}`),
  spec: {
    ...(ingress.class && { ingressClassName: ingress.class }),
    rules: ingress.rules.filter((rule) => !rule.fallback).map(({ host, path, pathType, service, port }) => ({ ...(host && { host }), http: { paths: [{ path, pathType, backend: { service: { name: service, port: { name: port } } } }] } })),
  },
});

const configMapObject = ({ ns, name, created, immutable, data }) => ({ apiVersion: 'v1', kind: 'ConfigMap', metadata: metadata({ ns, name, created }, `uid-configmap-${name}`), ...(immutable && { immutable }), data });

const NGINX = `server {
  listen 8080;
  location / {
    proxy_pass http://web;
  }
}
`;

// [namespace, name, data, immutable]
const CONFIG = [
  ['shop', 'web-settings', { THEME: 'summer', CURRENCY: 'EUR', PAYMENT_PASSWORD: 'pretend-password' }],
  ['shop', 'web-nginx', { 'nginx.conf': NGINX, 'mime.types': 'types {\n  text/html html;\n}\n' }],
  ['bank', 'checkout-rules-v7', { 'rules.json': '{\n  "limit": 500,\n  "retry": true\n}\n' }, true],
  ['bank', 'mailer-templates', { 'welcome.txt': 'Hello, and welcome.\n', 'goodbye.txt': 'Goodbye.\n', 'footer.txt': 'A pretend bank\n' }],
  ['lab', 'empty', {}],
  ['kube-system', 'coredns', { Corefile: '.:53 {\n    errors\n    health\n    kubernetes cluster.local\n}\n' }],
];
const sizeOf = (text) => new TextEncoder().encode(text).length;

// more: other entries of the same form. list(ns) is the answer of GET /api/configmaps, find(ns, name) the object or undefined.
export function pretendConfigMaps(created, more = []) {
  const all = [...CONFIG, ...more].map(([ns, name, data, immutable = false]) => ({ ns, name, data, immutable, created }));
  return {
    list: (only) => ({
      more: false,
      items: all.filter(({ ns }) => !only || ns === only).map(({ ns, name, data, immutable }) => ({ id: `${ns}/${name}`, ns, name, created, immutable, keys: Object.keys(data).sort().map((key) => ({ name: key, bytes: sizeOf(data[key]) })) })),
    }),
    find: (ns, name) => { const found = all.find((one) => one.ns === ns && one.name === name); return found && configMapObject(found); },
  };
}
