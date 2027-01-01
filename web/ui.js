// Small helpers for all modules. Text goes into the page only as text, never as HTML.
import { kindIcon } from './kind-icons.js';
import { isProblem, podState, rawReason, STATES, stateText } from './state.js';

// props: "class", "onclick", "data-x", "aria-x", "style"... null and false are left out, true is an empty attribute.
export function el(tag, props, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (typeof value === 'function') node.addEventListener(name.slice(2), value);
    else node.setAttribute(name, value === true ? '' : value);
  }
  node.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false));
  return node;
}

// Makes an element from the SVG text of figure(), wheel(), kindIcon(), icon() or scene-art.js. Never give it other text.
export function draw(svg) {
  const holder = document.createElement('template');
  holder.innerHTML = svg;
  return holder.content.firstElementChild;
}

export const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function age(time, now) {
  if (!time) return '';
  const seconds = Math.max(0, Math.floor((now - Date.parse(time)) / 1000));
  if (seconds < 60) return `${seconds} s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min`;
  if (seconds < 48 * 3600) return `${Math.floor(seconds / 3600)} h`;
  return `${Math.floor(seconds / 86400)} d`;
}

export function bytes(mi) {
  if (!mi) return '';
  return mi < 1024 ? `${mi} Mi` : `${+(mi / 1024).toFixed(1)} Gi`;
}

const TAIL = 11; // the hash of a pod and of its workload
export const splitName = (name) => (name.length > TAIL ? [name.slice(0, -TAIL), name.slice(-TAIL)] : ['', name]);

// One line. If there is no room, the middle gets lost and not the end.
export function longName(name) {
  const [start, end] = splitName(name);
  return el('span', { class: 'long-name', title: name }, el('span', null, start), el('span', null, end));
}

// The two parts are two boxes, and the browser copies boxes as two lines.
function copyLongNames(event) {
  const text = String(getSelection());
  const whole = [...document.querySelectorAll('.long-name')].filter((name) => name.firstChild.textContent && getSelection().containsNode(name, true))
    .reduce((all, { firstChild, lastChild }) => all.replace(`${firstChild.textContent}\n${lastChild.textContent}`, firstChild.textContent + lastChild.textContent), text);
  if (whole === text || event.target.closest?.('input')) return;
  event.preventDefault();
  event.clipboardData.setData('text/plain', whole);
}
globalThis.document?.addEventListener?.('copy', copyLongNames);

// Returns a Promise of true or false.
export async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function toast(text, tone = 'fine') {
  const box = el('div', { class: `toast tone-${tone}` }, text);
  document.getElementById('toast').append(box);
  setTimeout(() => box.remove(), 5000);
}

let nextText = '', announceTimer = null;
// For screen readers, at most one text in 5 s. If more come, the last one wins.
export function announce(text) {
  nextText = text;
  if (!announceTimer) say();
}
function say() {
  announceTimer = null;
  if (!nextText) return;
  document.getElementById('live').replaceChildren(el('p', null, nextText)); // a fresh element: the same text is read again
  nextText = '';
  announceTimer = setTimeout(say, 5000);
}

let openMenu = null; // { anchor, close }
// Shows content under a button until Esc, a click outside, or close(). A second call for the same button closes it.
export function menu(anchor, content) {
  const same = openMenu?.anchor === anchor;
  openMenu?.close();
  if (same) return () => {};
  const box = el('div', { class: 'menu' }, content);
  const onPointer = ({ target }) => { if (!box.contains(target) && !anchor.contains(target)) close(); };
  const onKey = (event) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation(); // one Esc closes one thing
    event.preventDefault();
    close();
    anchor.focus();
  };
  function close() {
    if (openMenu?.close !== close) return;
    openMenu = null;
    box.remove();
    anchor.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', onPointer, true);
    document.removeEventListener('keydown', onKey, true);
  }
  document.body.append(box);
  const { left, bottom } = anchor.getBoundingClientRect();
  box.style.top = `${bottom + 4}px`;
  box.style.left = `${Math.max(8, Math.min(left, innerWidth - box.offsetWidth - 8))}px`;
  anchor.setAttribute('aria-expanded', 'true');
  document.addEventListener('pointerdown', onPointer, true);
  document.addEventListener('keydown', onKey, true);
  openMenu = { anchor, close };
  return close;
}

// The words for a state: the label, in colour only if it is a problem, and, muted, what Kubernetes calls it.
export function stateLabel(pod, store, now = Date.now()) {
  const state = podState(pod, now, store), reason = rawReason(pod, now);
  return el('span', { class: 'state-label' },
    el('span', { class: isProblem(state) ? `tone-${STATES[state].tone}` : 'muted' }, stateText(pod, now, store)),
    reason && el('span', { class: 'muted' }, ` ${reason}`));
}

export const kindLabel = (kind, text) => el('span', { class: 'kind-label' }, draw(kindIcon(kind, 16)), el('span', null, text));

const CONTROL = /[\x00-\x1f\x7f-\x9f\u2028\u2029]/;
const quote = (text) => `'${text.replaceAll("'", "'\\''")}'`;
const word = (text) => (/^[A-Za-z0-9._:/@-]+$/.test(text) ? text : quote(text));

// The command that does the same in any POSIX shell, or null if a name cannot be shown safely.
export function kubectl(action, context, info) {
  const { kubeconfig: files, pathSeparator } = info;
  if ([...files, context, action.ns, action.name].some((text) => CONTROL.test(text))) return null;
  const target = `${action.kind.toLowerCase()}/${action.name}`;
  const start = files.length > 1 ? `KUBECONFIG=${quote(files.join(pathSeparator))} kubectl`
    : files.length ? `kubectl --kubeconfig ${quote(files[0])}` : 'kubectl';
  const command = {
    scale: `scale ${word(target)} --replicas=${Number(action.replicas)}`,
    restart: `rollout restart ${word(target)}`,
    rollback: `rollout undo ${word(target)} --to-revision=${Number(action.revision)}`,
    pause: `rollout pause ${word(target)}`,
    resume: `rollout resume ${word(target)}`,
    delete: `delete pod ${word(action.name)}`,
    cordon: `cordon ${word(action.name)}`,
    uncordon: `uncordon ${word(action.name)}`,
    // force: also pods that nobody makes again. localData: also pods whose data on the node is lost.
    drain: `drain ${word(action.name)} --ignore-daemonsets${action.localData ? ' --delete-emptydir-data' : ''}${action.force ? ' --force' : ''}`,
  }[action.verb];
  return `${start} --context ${quote(context)}${action.ns ? ` -n ${word(action.ns)}` : ''} ${command}`;
}

const systemDark = globalThis.matchMedia?.('(prefers-color-scheme: dark)');
export const theme = () => document.documentElement.dataset.theme;
// The saved choice, else the setting of the system.
export function applyTheme() {
  let saved = '';
  try { saved = localStorage.getItem('theme'); } catch { /* no storage: use the system */ }
  document.documentElement.dataset.theme = saved || (systemDark?.matches ? 'dark' : 'light');
}
export function setTheme(name) {
  try { localStorage.setItem('theme', name); } catch { /* no storage: the choice lasts for this page */ }
  document.documentElement.dataset.theme = name;
}
systemDark?.addEventListener('change', applyTheme);
