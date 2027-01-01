// The YAML tab of the panel: read when somebody opens it, never watched. Values that can be a password are hidden,
// and shown ones are never kept: they go with the tab, the object and the cluster.
import { icon } from './icons.js';
import { age, copy, count, draw, el, toast } from './ui.js';

const BLOCK = 200; // lines. The browser draws only the blocks that are on the screen
const LONG = 2000; // letters of one line that are shown
const HIDDEN = '<hidden>';

const PROBLEMS = {
  forbidden: (what) => `Your user may not read ${what}.`,
  outside: () => 'This namespace is not open here.',
  unauthorized: () => 'Your login for this cluster does not work. Log in again in your terminal, then try again.',
  gone: () => 'It does not exist any more.',
  badkey: () => 'The key of this tab is not right. Open the address from your terminal.',
  unreachable: () => 'The cluster did not answer.',
  timeout: () => 'The cluster did not answer.',
};
// Why something could not be read. what: "ConfigMaps", or "this Pod"
export const readProblem = ({ code, message }, what) => PROBLEMS[code]?.(what) || `It could not be read. ${message || code}`;

// Pure, tested in test/web/yaml-view.test.js: the text in blocks, and how many letters the longest line has.
export function blocksOf(yaml) {
  const lines = yaml.replace(/\n$/, '').split('\n').map((line) => (line.length > LONG ? `${line.slice(0, LONG)} ... and ${line.length - LONG} more letters. "Copy" takes them all` : line));
  const blocks = [];
  for (let i = 0; i < lines.length; i += BLOCK) blocks.push({ text: lines.slice(i, i + BLOCK).join('\n'), lines: Math.min(BLOCK, lines.length - i) });
  return { blocks, widest: lines.reduce((most, { length }) => Math.max(most, length), 0) };
}

// Only text, never HTML.
const blockElement = ({ text, lines }) => el('div', { class: 'yaml-block', style: `--lines: ${lines}` }, text.split(HIDDEN).flatMap((part, i) => [i > 0 && el('span', { class: 'yaml-hidden' }, HIDDEN), part]));

export function createYamlView(root, ctx) {
  const { nav } = ctx;
  let target = null; // { source, kind, ns, name, uid }, or null while nobody looks
  let answer = null, error = null, loading = false, values = false, asks = false, at = 0, serial = 0; // values: the answer has them. asks: the question about the risk is open

  const button = (text, sign, onclick) => el('button', { class: 'button', type: 'button', onclick }, sign && draw(icon(sign)), text);
  const status = el('p', { class: 'yaml-status small muted', role: 'status' }), problem = el('p', { class: 'panel-note yaml-problem', role: 'alert' });
  const copyButton = button('Copy', 'copy', copyAll), again = button('Read again', 'restart', () => read(values));
  const words = el('p');
  const show = button('Show values', 'unlock', () => ask(true)), yes = button('Show them', '', () => read(true)), no = button('Cancel', '', () => ask(false)), hide = button('Hide values', 'lock', () => read(false));
  const secret = el('div', { class: 'yaml-secret' }, words, el('div', { class: 'yaml-buttons' }, show, no, yes, hide));
  const sheet = el('div', { class: 'yaml-sheet' }), body = el('div', { class: 'yaml-body', tabindex: '0', role: 'group', 'aria-label': 'YAML' }, sheet);
  root.replaceChildren(el('div', { class: 'yaml-tools' }, status, copyButton, again), secret, problem, body);

  const canAsk = () => Boolean(target?.source.demo || nav.key());

  async function read(withValues) {
    const mine = ++serial, { source, kind, ns, name } = target, inside = root.contains(document.activeElement);
    if (!withValues && values) forget(); // what is hidden again must go at once
    asks = false;
    loading = true;
    update();
    const said = await source.object({ kind, ns, name }, withValues);
    if (mine !== serial) return;
    loading = false;
    error = said.ok ? null : said;
    if (said.ok) { answer = said.object; values = withValues; at = ctx.now(); fill(); }
    update();
    if (inside && document.activeElement === document.body) [hide, show, again].find((one) => one.checkVisibility()).focus({ preventScroll: true }); // the button that was used is off or hidden now
  }

  function forget() {
    answer = null;
    values = false;
    sheet.replaceChildren();
  }
  function fill() {
    const { blocks, widest } = blocksOf(answer.yaml), { scrollTop } = body;
    sheet.style.setProperty('--widest', `${widest}ch`);
    sheet.replaceChildren(...blocks.map(blockElement));
    body.scrollTop = scrollTop;
  }

  function ask(on) {
    asks = on;
    update();
    (on ? no : show).focus({ preventScroll: true });
  }

  function put(node, text) { if (node.textContent !== text) node.textContent = text; }
  function update() {
    const hidden = answer?.hidden || 0;
    tellAge();
    put(problem, error ? readProblem(error, `this ${target.kind}`) : '');
    problem.hidden = !error;
    secret.hidden = !answer || (!hidden && !values);
    secret.toggleAttribute('data-warns', asks || values);
    put(words, asks ? 'Values can be passwords, and other people may see your screen.'
      : values ? 'Values are shown. They go away when you leave this tab.'
        : `${count(hidden, 'value')} ${hidden === 1 ? 'is' : 'are'} hidden.${canAsk() ? '' : ' To see values, open the address from your terminal.'}`);
    show.hidden = asks || values || !canAsk();
    yes.hidden = no.hidden = !asks;
    hide.hidden = !values || asks;
    copyButton.disabled = !answer;
    again.disabled = loading;
    body.hidden = !answer;
  }
  // The age changes each second, but a screen reader hears only that it was read.
  function tellAge() {
    put(status, loading ? 'Reading...' : answer ? 'Read' : '');
    status.dataset.age = !loading && answer ? ` ${age(new Date(at).toISOString(), ctx.now())} ago` : '';
  }

  async function copyAll() {
    const { yaml, hidden } = answer, done = await copy(yaml);
    toast(!done ? 'Could not copy. Your browser does not allow it.' : hidden ? 'Copied, without the hidden values' : 'Copied the YAML', done ? 'fine' : 'warn');
  }

  function stop() {
    if (!target) return;
    serial++;
    target = error = null;
    loading = asks = false;
    forget();
  }

  // To call with each drawing of the panel. gone: the object is not there any more.
  function look(next, gone) {
    const same = target && ['source', 'kind', 'ns', 'name', 'uid'].every((key) => target[key] === next[key]);
    const lost = () => { serial++; loading = asks = false; error = { code: 'gone' }; update(); };
    if (!same) {
      stop();
      target = next;
      if (gone) lost(); else read(false);
    } else if (gone && values) { forget(); lost(); }
    tellAge();
  }
  return { look, stop };
}
