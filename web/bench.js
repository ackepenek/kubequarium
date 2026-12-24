// The real app on pretend data, for work and for tests: bench.html#n=300&v=pods&state=live&dark
//   n=18|300      number of pods
//   state=        live loading empty namespace partly stale noanswer down login (see fixtures.js), or picker
//   source=demo   the demo instead of the fixture
//   readonly      the cluster does not allow changes
//   info=         loading none error many: what the cluster picker gets
//   dark, light   the theme
//   figures       all drawings in all sizes instead of the app
// window.bench has source, store, nav and change(name): add remove crash ready many
import './style.css';
import { DEMO, start } from './app.js';
import { createDemoSource } from './demo-source.js';
import { figure } from './figure.js';
import { createFixtureSource } from './fixtures.js';
import { icon, ICON_NAMES } from './icons.js';
import { KIND_NAMES, kindIcon, wheel } from './kind-icons.js';
import { boat, cabin, crane, hull, wave } from './scene-art.js';
import { STATES } from './state.js';
import { applyTheme, draw, el } from './ui.js';

const params = new URLSearchParams(location.hash.slice(1));
const NAMES = ['n', 'state', 'source', 'readonly', 'info', 'dark', 'light', 'figures'];
const signature = (hash) => { const p = new URLSearchParams(hash.slice(1)); return NAMES.map((name) => p.get(name)).join('|'); };
addEventListener('hashchange', ({ oldURL, newURL }) => {
  const hash = new URL(newURL).hash;
  if (!hash.startsWith('#key=') && signature(new URL(oldURL).hash) !== signature(hash)) location.reload(); // nav.js puts the place back after a key
});

const context = (name, writable, current = false) => ({ name, cluster: `${name}-cluster`, current, writable });
function fakeInfo() {
  const info = { namespace: '', contexts: [context('fixture', true, true), context('fixture-readonly', false)], kubeconfig: ['/home/me/.kube/config'], pathSeparator: ':', error: null };
  if (params.get('info') === 'none') return { ...info, contexts: [] };
  if (params.get('info') === 'error') return { ...info, contexts: [], error: { code: 'kubeconfig', message: 'yaml: line 3: mapping values are not allowed' } };
  if (params.get('info') === 'many') return { ...info, contexts: [...info.contexts, ...Array.from({ length: 12 }, (_, i) => context(`team-${i + 1}`, i % 3 === 0))] };
  return info;
}
const loadInfo = () => (params.get('info') === 'loading' ? new Promise(() => {}) : Promise.resolve(fakeInfo()));

const openSource = (name, { ns, info }) => (name === DEMO
  ? createDemoSource({})
  : createFixtureSource(Number(params.get('n') ?? 18), { state: params.get('state') || 'live', ns, name, writable: Boolean(info?.contexts.find((c) => c.name === name)?.writable) }));

function showFigures() {
  const row = (title, ...drawings) => el('section', null, el('h3', null, title), el('div', { style: 'display:flex;flex-wrap:wrap;gap:16px;align-items:end;padding:16px 0' }, drawings.map(draw)));
  const states = Object.keys(STATES);
  document.body.replaceChildren(el('main', { style: 'grid-area:1/1/-1/-1;overflow:auto;padding:16px;background:var(--surface)' },
    ...[96, 64, 48, 32, 20, 16].map((size) => row(`Pod states, ${size} px`, ...states.map((state) => figure(state, size)))),
    row('Wheel', ...[96, 28, 20].flatMap((size) => ['on', 'wait', 'off'].map((link) => wheel(link, size)))),
    ...[64, 40, 20, 16].map((size) => row(`Kinds, ${size} px`, ...KIND_NAMES.map((kind) => kindIcon(kind, size)))),
    row('Icons', ...ICON_NAMES.map((name) => icon(name))),
    row('Harbour', crane(), cabin(), ...['fine', 'warn', 'bad'].map(hull), ...['fine', 'warn', 'bad'].map((tone) => boat(tone, 42)), wave()),
    ...['shelf-line', 'water'].map((name) => el('div', { class: name, style: 'margin:12px 0;min-height:4px' }))));
}

applyTheme();
if (!params.has('figures')) {
  if (!params.has('c') && params.get('state') !== 'picker') {
    const name = params.get('source') === 'demo' ? DEMO : params.has('readonly') ? 'fixture-readonly' : 'fixture';
    history.replaceState(null, '', `#c=${name}&${location.hash.slice(1)}`);
  }
  const ctx = start({ loadInfo, openSource });
  window.bench = {
    nav: ctx.nav,
    store: ctx.store,
    get source() { return ctx.source(); },
    change: (name) => ctx.source().change(name),
  };
} else showFigures();
if (params.has('dark') || params.has('light')) document.documentElement.dataset.theme = params.has('dark') ? 'dark' : 'light';
