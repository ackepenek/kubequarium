// What the panel says about an ingress: where requests come in, and where each path leads. The rules are in ways.js.
import { icon } from './icons.js';
import { kindIcon } from './kind-icons.js';
import { bang } from './lists-columns.js';
import { rope } from './scene-art.js';
import { age, copy, draw, el, toast } from './ui.js';
import { breakOfLink, hasTls, hostText, linksOf, pathText, portsText } from './ways.js';

const fact = (title, ...value) => el('div', { class: 'panel-fact', 'data-key': title }, el('dt', null, title), el('dd', null, value.flat()));
const muted = (text) => el('span', { class: 'muted' }, text);

// What to do about each break. Like guide.js it promises nothing.
const TIPS = {
  noservice: ({ name }) => `Is there a typing mistake in the name ${name}? If not, somebody must make this service.`,
  noport: ({ service }) => `The service has ${service.ports.length ? `these ports: ${portsText(service)}` : 'no ports'}. The Ingress must use one of them.`,
  nopods: () => 'Open the service. It shows which labels it looks for.',
  notready: () => 'Open the service. It shows its pods and what is wrong with them.',
};

export function ingressMessage(ingress, broken) {
  return [`The Ingress ${ingress.name} in the namespace ${ingress.ns} has a problem.`, '',
    ...broken.map(({ link: { rule }, text }) => `- ${hostText(rule)} ${pathText(rule)}: ${text}`)].join('\n');
}

const serviceLink = (link, { nav }) => (link.service ? el('a', { class: 'panel-link', href: nav.href({ sel: { kind: 'service', ns: link.service.ns, name: link.name } }) }, link.name) : link.name || muted('Not a Service'));

function problemBox(ingress, broken, env) {
  const send = async () => {
    const done = await copy(ingressMessage(ingress, broken));
    toast(done ? 'Copied. Paste it in a message to them.' : 'Could not copy. Your browser does not allow it.', done ? 'fine' : 'warn');
  };
  const first = broken.filter((one, i) => broken.findIndex(({ text }) => text === one.text) === i), next = first.find(({ code }) => code === 'nopods' || code === 'notready');
  return el('section', { class: 'panel-problem', 'data-key': 'problem' },
    el('div', { class: 'panel-way panel-broken', 'data-key': 'way', 'aria-hidden': 'true' }, draw(kindIcon('Ingress', 40)), draw(rope(true)), draw(kindIcon('Service', 40))),
    first.map(({ code, text, link }) => [el('h3', { class: 'tone-bad', 'data-key': text }, text), el('p', { 'data-key': `${text} tip` }, TIPS[code](link))]).flat(),
    el('div', { class: 'panel-next' },
      next && el('a', { class: 'button main', href: env.nav.href({ sel: { kind: 'service', ns: ingress.ns, name: next.link.name } }) }, `Open the service ${next.link.name}`),
      el('button', { class: `button${next ? '' : ' main'}`, type: 'button', 'data-key': `send ${broken.map(({ text }) => text).join()}`, onclick: send }, 'Copy a message')));
}

function ruleRow(ingress, link, broken, env) {
  const { rule } = link, found = broken.find((one) => one.link === link), tls = hasTls(ingress, rule.host);
  return el('li', { class: 'ingress-rule', 'data-key': link.id },
    el('div', null, el('code', null, pathText(rule)), rule.pathType === 'Exact' && muted(' only this path')),
    el('div', { class: 'ingress-to' }, draw(icon('to')), serviceLink(link, env), rule.port && muted(`port ${rule.port}`), found && bang(found.text)),
    (found || link.text) && el('p', { class: found ? 'tone-bad' : 'muted' }, found ? found.text : link.text), tls && el('span', { class: 'for-readers' }, 'with TLS'));
}

export function ingressSummary(ingress, env) {
  const { store, nav, now } = env, links = linksOf(ingress, store), hosts = Map.groupBy(links, ({ rule }) => rule.host);
  const broken = links.map((link) => ({ link, ...breakOfLink(link, store) })).filter(({ code }) => code);
  return [
    broken.length > 0 && problemBox(ingress, broken, env),
    el('dl', { class: 'panel-facts', 'data-key': 'facts' },
      fact('Addresses', ingress.address.length ? ingress.address.map((one) => el('span', null, one)) : muted('None yet')),
      fact('Class', ingress.class || muted('Not named')),
      fact('Age', age(ingress.created, now)),
      fact('On the map', el('a', { class: 'panel-link', href: nav.href({ view: 'map', ns: ingress.ns, q: '', filter: '' }) }, 'Show the way'))),
    ...[...hosts].map(([host, own]) => el('section', { class: 'panel-section', 'data-key': `host ${host}` },
      el('h3', { class: 'ingress-host' }, hostText({ host }), hasTls(ingress, host) ? el('span', { class: 'ingress-tls' }, draw(icon('lock', 14)), 'TLS') : muted('No TLS')),
      el('ul', { class: 'ingress-rules' }, own.map((link) => ruleRow(ingress, link, broken, env))))),
    !links.length && el('p', { class: 'panel-note', 'data-key': 'none' }, 'It has no rules, so it leads nowhere.'),
    el('p', { class: 'muted small', 'data-key': 'limit' }, 'This is what the settings say. The traffic is not measured.'),
  ];
}
