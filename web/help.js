// The shortcuts of 3.3, and the help dialog that lists them and explains the picture.
import { figure, warningSign } from './figure.js';
import { icon } from './icons.js';
import { kindIcon, wheel } from './kind-icons.js';
import { APP_NAME } from './name.js';
import { FINDER_KEY } from './nav.js';
import { STATES } from './state.js';
import { announce, draw, el } from './ui.js';

const SECOND_KEY_MS = 1000;
const VIEW_KEYS = { o: 'overview', m: 'map', w: 'workloads', p: 'pods', s: 'services', n: 'nodes', e: 'events' };
const TAB_KEYS = { s: 'summary', l: 'logs', v: 'events' };

const KEYS = [
  [FINDER_KEY.split(' '), 'Find anything, in all views and namespaces'],
  [['Shift', 'Enter'], 'In the finder: the actions of the row'],
  [['/'], 'Filter this view. Then Enter goes to the first match'],
  [['g', 'o'], 'Overview'], [['g', 'm'], 'Map'],[['g', 'w'], 'Workloads'], [['g', 'p'], 'Pods'], [['g', 's'], 'Services'], [['g', 'n'], 'Nodes'], [['g', 'e'], 'Events'],
  [['c'], 'Choose a cluster'], [['n'], 'Choose a namespace'],
  [['j', 'k'], 'Next and previous row. The arrows do the same'],
  [['Enter'], 'Open'],
  [['m'], 'The actions of a box, a card or any row. The right button does the same'],
  [['Space'], 'In Workloads and Pods: select the row'], [['Shift', 'Space'], 'In Workloads and Pods: select all rows up to this one'],
  [['s', 'l', 'v'], 'In the details: Summary, Logs, Events'],
  [['Esc'], 'Close, then clear the filter'],
  [['?'], 'This help'],
];
const NO_LETTER = ['Enter', 'Esc', 'Space', 'Shift', FINDER_KEY.split(' ')[0]]; // the switch for letters leaves them on
const TONES = ['fine', 'wait', 'calm', 'warn', 'bad'];

function readLetters() {
  try { return localStorage.getItem('letters') !== 'off'; } catch { return true; }
}

const picture = (drawing, name, text) => el('li', null, el('span', { class: 'help-drawing' }, draw(drawing)), el('span', null, el('b', null, name), ` ${text}`));

// topbar() gives the open top bar, or undefined. Returns open().
export function mount(root, { nav, focusFirst }, topbar) {
  let letters = readLetters(), firstKey = -Infinity; // firstKey: when "g" was pressed

  // ---- keys ----

  function clearSearch() {
    if (!nav.get().q) return false;
    nav.go({ q: '' });
    announce('The filter is empty');
    return true;
  }

  // j and k are arrows for a list or a stack. If none has the focus, they go to the first row.
  function walk(key) {
    const { activeElement } = document;
    if (!activeElement.closest('#view') || activeElement.id === 'view') return focusFirst();
    return activeElement.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  }

  // The same as the menu key. False if the thing with the focus has no menu.
  const openMenu = () => !document.activeElement.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));

  function onLetter(key) {
    const isSecond = performance.now() - firstKey < SECOND_KEY_MS, { sel } = nav.get(), bar = topbar();
    firstKey = -Infinity;
    if (key === '?') open();
    else if (!bar) return false; // the picker
    else if (isSecond && VIEW_KEYS[key]) nav.go({ view: VIEW_KEYS[key] });
    else if (key === 'g') firstKey = performance.now();
    else if (key === '/') bar.focusSearch();
    else if (key === 'c') bar.openClusters();
    else if (key === 'n') bar.openNamespaces();
    else if (key === 'j') walk('ArrowDown');
    else if (key === 'k') walk('ArrowUp');
    else if (key === 'm') return openMenu();
    else if (sel && TAB_KEYS[key]) nav.go({ tab: TAB_KEYS[key] });
    else return false;
    return true;
  }

  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || event.isComposing || document.querySelector('dialog[open], .menu')) return;
    if (event.target.closest('input:not([type=checkbox]), select, textarea')) return;
    const done = event.key === 'Escape' ? !nav.get().sel && clearSearch() : letters && onLetter(event.key); // with a selection, Esc belongs to the panel
    if (done) event.preventDefault();
  });

  // ---- dialog ----

  const rows = KEYS.map(([keys, text]) => el('div', { class: !NO_LETTER.includes(keys[0]) && 'help-letter' }, el('dt', null, keys.map((key) => el('kbd', null, key))), el('dd', null, text)));
  const close = el('button', { class: 'button quiet icon-only', 'aria-label': 'Close', title: 'Close', onclick: () => root.close() }, draw(icon('close')));
  const letterSwitch = el('input', { type: 'checkbox', role: 'switch', onchange: () => setLetters(letterSwitch.checked) });
  letterSwitch.checked = letters;

  function setLetters(on) {
    letters = on;
    root.toggleAttribute('data-no-letters', !on);
    try { localStorage.setItem('letters', on ? 'on' : 'off'); } catch { /* no storage: the choice lasts for this page */ }
  }

  const states = Object.entries(STATES).sort(([, a], [, b]) => TONES.indexOf(a.tone) - TONES.indexOf(b.tone));
  root.setAttribute('aria-labelledby', 'help-title');
  root.toggleAttribute('data-no-letters', !letters);
  root.append(el('div', { class: 'help-box' },
    el('header', null, el('h2', { id: 'help-title' }, 'What do I see?'), close),
    el('div', { class: 'help-columns' },
      el('section', null,
        el('ul', { class: 'help-pictures' },
          picture(figure('ready', 32), 'A box', 'is a pod.'),
          picture(figure('starting', 32), 'A box on a hook', 'is a pod that starts, waits for a node, or leaves.'),
          picture(kindIcon('Deployment', 32), 'A name on a shelf', 'is a workload. It keeps its pods running.'),
          picture(kindIcon('Namespace', 32), 'A shelf', 'is a namespace.'),
          picture(kindIcon('Node', 32), 'A ship', 'is a node, with its pods on board.'),
          picture(kindIcon('Ingress', 32), 'A lighthouse on the map', 'is an Ingress. It shows requests from outside the way in.'),
          picture(kindIcon('Service', 32), 'A pier on the map', 'is a Service. It is a fixed place in front of the pods.'),
          picture(warningSign(), 'A broken rope on the map', 'is where requests cannot go on.'),
          picture(wheel('on', 32), 'The wheel', 'turns while the cluster is read, and stands still when all is live.')),
        el('p', null, el('b', null, 'Yellow and red'), ' need you. Green, blue and gray do not.')),
      el('section', null, el('h3', null, 'The state of a pod'),
        el('ul', { class: 'help-states' }, states.map(([state, { label, tone }]) => el('li', null, draw(figure(state, 32)), el('span', { class: `tone-${tone}` }, label)))))),
    el('section', null, el('h3', null, 'Keyboard'),
      el('dl', { class: 'help-keys' }, rows),
      el('label', { class: 'help-switch' }, letterSwitch, el('span', null, el('b', null, 'Letter shortcuts'), ` Off: only the arrows, Space, Enter, Esc and ${FINDER_KEY} work.`))),
    el('footer', { class: 'small muted' },
      el('p', null, `${APP_NAME} is for use with Kubernetes. It is not affiliated with or endorsed by The Linux Foundation.`),
      el('p', null, 'Icon ideas based on the Kubernetes Icons Set (CC-BY-4.0), redrawn.'))));

  function open() {
    root.showModal();
    root.scrollTop = 0;
    close.focus();
  }
  return open;
}
