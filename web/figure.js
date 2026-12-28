// The pod box. All shapes live here, all colours in figure.css and the tokens of base.css.
// A new figure set replaces this file, kind-icons.js, scene-art.js, figure.css and the wood tokens.
import { STATES } from './state.js';

// Up to SMALL px: 20 grid, the sign stands in the place of the face. Above: 48 grid.
const SMALL = 24;
const DETAILED = 48; // from here on there are metal corners and highlights

const LOOKS = {
  starting: { pose: 'hang',  eyes: 'closed', mouth: 'flat',  sign: 'dots' },
  noroom:   { pose: 'hang',  eyes: 'open',   mouth: 'sad',   sign: 'noroom' },
  warming:  { pose: 'stand', eyes: 'half',   mouth: 'flat',  sign: 'dots' },
  ready:    { pose: 'stand', eyes: 'open',   mouth: 'smile', sign: '' },
  notready: { pose: 'lean',  eyes: 'dizzy',  mouth: 'wave',  sign: 'bang' },
  crash:    { pose: 'tip',   eyes: 'x',      mouth: 'sad',   sign: 'loop' },
  oom:      { pose: 'bulge', eyes: 'x',      mouth: 'open',  sign: 'gauge' },
  image:    { pose: 'ghost', eyes: '',       mouth: '',      sign: 'quest' },
  config:   { pose: 'stand', eyes: 'open',   mouth: 'sad',   sign: 'doc' },
  failed:   { pose: 'tip',   eyes: 'x',      mouth: 'flat',  sign: 'cross' },
  done:     { pose: 'stand', eyes: 'happy',  mouth: 'smile', sign: 'check' },
  leaving:  { pose: 'hang',  eyes: 'closed', mouth: 'smile', sign: 'up' },
  unknown:  { pose: 'stand', eyes: '',       mouth: '',      sign: 'quest' },
};

const SIGNS = { // 12 x 12 grid, strokes only
  dots: 'M2.5 6h.01M6 6h.01M9.5 6h.01',
  noroom: 'M2 3v6M10 3v6M4.2 6h3.6',
  bang: 'M6 2v4.6M6 9.8h.01',
  loop: 'M10 6a4 4 0 1 1-1.3-2.9M10 1.4v2.4H7.6',
  gauge: 'M3 10.2V1.8h6v8.4zM3.4 4.4h5.2M3.4 7.2h5.2',
  quest: 'M3.8 4.2a2.2 2.2 0 1 1 3.2 2c-.7.4-1 .8-1 1.5M6 10.2h.01',
  doc: 'M3 1.8h4l2.2 2.2v6.2H3zM4.8 8l2.4-2.4M4.8 5.6L7.2 8',
  cross: 'M3 3l6 6M9 3l-6 6',
  check: 'M2.4 6.4l2.6 2.6 4.8-5.4',
  up: 'M6 10V2.4M2.8 5.4L6 2.2l3.2 3.2',
};
const SMALL_SIGNS = { ...SIGNS, gauge: 'M3 9.6h6M3 6h6M3 2.4h6', doc: 'M2.8 1.4h4.2l2.4 2.4v6.8H2.8z' };

const line = (d) => `<path class="ln" d="${d}"/>`;
const EYES = {
  '': '',
  open: '<circle cx="18" cy="27" r="2.6"/><circle cx="30" cy="27" r="2.6"/><circle class="shine" cx="18.9" cy="26.1" r=".8"/><circle class="shine" cx="30.9" cy="26.1" r=".8"/>',
  half: '<path d="M15.4 26.4h5.2a2.6 2.6 0 0 1-5.2 0zM27.4 26.4h5.2a2.6 2.6 0 0 1-5.2 0z"/>',
  closed: line('M15.6 27q2.4 2 4.8 0M27.6 27q2.4 2 4.8 0'),
  happy: line('M15.6 28q2.4-3 4.8 0M27.6 28q2.4-3 4.8 0'),
  x: line('M16 25l4 4M20 25l-4 4M28 25l4 4M32 25l-4 4'),
  dizzy: '<g class="ln"><circle cx="18" cy="27" r="2.8"/><circle cx="30" cy="27" r="2.8"/></g><circle cx="18.9" cy="26.3" r="1"/><circle cx="29.1" cy="27.7" r="1"/>',
};
const MOUTHS = {
  '': '',
  smile: line('M21 31.5q3 2.8 6 0'),
  sad: line('M21 33.4q3-2.8 6 0'),
  flat: line('M22 32.4h4'),
  wave: line('M20 32.6q1.5-1.6 3 0t3 0 2-.4'),
  open: '<ellipse cx="24" cy="32.6" rx="2" ry="1.8"/>',
};
const CHEEKS = '<ellipse class="cheek" cx="14.8" cy="31" rx="1.8" ry="1.2"/><ellipse class="cheek" cx="33.2" cy="31" rx="1.8" ry="1.2"/>';

// wood, then metal, then front: the ink line of the front must cover the edge of the metal.
const BOX = {
  wood: '<rect class="wd" x="6" y="14" width="36" height="26" rx="3.5"/>',
  metal: '<path class="me" d="M9.2 15.2h5v4.6h-7v-2.6q0-2 2-2zM38.8 15.2h-5v4.6h7v-2.6q0-2-2-2zM9.2 38.8h5v-4.6h-7v2.6q0 2 2 2zM38.8 38.8h-5v-4.6h7v2.6q0 2-2 2z"/>',
  front: '<rect class="fr" x="10.6" y="16.9" width="26.8" height="20.2" rx="1"/><path class="gr" d="M11.4 21.3h25.2M11.4 27h3M33.6 27h3M11.4 32.7h2M34.6 32.7h2"/>',
  nails: '<path class="nail" d="M7.8 17.5h1.6v1.6H7.8zM38.6 17.5h1.6v1.6h-1.6zM7.8 34.9h1.6v1.6H7.8zM38.6 34.9h1.6v1.6h-1.6z"/>',
  light: '<path class="hi" d="M12.6 18.8h16M31 18.8h2.4M8.5 23.4v7"/>',
};
const BULGE = {
  wood: '<path class="wd" d="M10 14h28q4 0 4.6 4 2.6 9 0 18-.6 4-4.6 4H10q-4 0-4.6-4-2.6-9 0-18 .6-4 4.6-4z"/>',
  metal: '<path class="me" d="M10 15.2h4.4v4.6H6q.2-1 .5-1.6.5-3 3.5-3zM38 15.2h-4.4v4.6H42q-.2-1-.5-1.6-.5-3-3.5-3zM10 38.8h4.4v-4.6H6q.2 1 .5 1.6.5 3 3.5 3zM38 38.8h-4.4v-4.6H42q-.2 1-.5 1.6-.5 3-3.5 3z"/>',
  front: '<path class="fr" d="M12.5 17.3h23q1.5 0 1.7 1.5 1.5 8.2 0 16.4-.2 1.5-1.7 1.5h-23q-1.5 0-1.7-1.5-1.5-8.2 0-16.4.2-1.5 1.7-1.5z"/><path class="gr" d="M11.5 21.3h25"/>',
  nails: '<path class="nail" d="M7.4 18h1.8v1.8H7.4zM38.8 18h1.8v1.8h-1.8zM7.4 34.2h1.8V36H7.4zM38.8 34.2h1.8V36h-1.8z"/>',
  light: '<path class="hi" d="M13.4 19.1h15M31 19.1h2.4M7.3 23.6q-.3 3.4 0 6.8"/>',
};
const crate = (part, detailed) => part.wood + (detailed ? part.metal : '') + (detailed ? part.front : part.front.replace(/<path class="gr"[^>]*>/, '')) + part.nails + (detailed ? part.light : '');

// How full the memory is, for boxes whose program runs. The slot says how much with --full, and data-near shows the sweat.
const FILLS = ['ready', 'warming', 'notready'];
const LEVEL = '<rect class="lv" x="11.4" y="17.7" width="25.2" height="18.6"/>', SMALL_LEVEL = '<rect class="lv" x="4.3" y="6.8" width="11.4" height="9.4"/>';
const SWEAT = '<g class="sw"><path d="M37 5q-4 5.4 0 7 4-1.6 0-7zM43.5 9q-3 4 0 5.3 3-1.3 0-5.3z"/></g>', SMALL_SWEAT = '<g class="sw"><path d="M16.5 0q-2.6 3.6 0 4.7 2.6-1.1 0-4.7z"/></g>';

const GHOST ='<rect class="gh" x="6" y="14" width="36" height="26" rx="3.5"/>';
const BURST = '<path class="cable burst" d="M12 10l-2-4M24 10V5M36 10l2-4"/>';
const HOOK = '<path class="cable hook" d="M24-4v10L15 14M24 6l9 8"/>';
const TURN = { lean: 'rotate(-7 24 40)', tip: 'rotate(-20 24 34) translate(1 -1)' };

const SMALL_BOX = '<rect class="wd" x="2" y="5" width="16" height="13" rx="2"/><rect class="fr" x="3.9" y="6.4" width="12.2" height="10.2" rx=".5"/>';
const SMALL_BULGE = '<path class="wd" d="M4.6 5h10.8q2.2 0 2.6 2.2 1 4.3 0 8.6-.4 2.2-2.6 2.2H4.6q-2.2 0-2.6-2.2-1-4.3 0-8.6Q2.4 5 4.6 5z"/><path class="fr" d="M5.2 6.6h9.6q.8 0 1 .9.8 4 0 8-.2.9-1 .9H5.2q-.8 0-1-.9-.8-4 0-8 .2-.9 1-.9z"/>';
const SMALL_GHOST = '<rect class="gh" x="2" y="5" width="16" height="13" rx="2"/>';
const SMALL_BURST = '<path class="cable burst" d="M5.4 3L4.2.8M10 2.8V.2M14.6 3l1.2-2.2"/>';
const SMALL_HOOK = '<path class="cable" d="M10 0v2L5.5 5M10 2l4.5 3"/>';
const SMALL_FACE = `<g class="fc"><g class="ey"><circle cx="7.7" cy="10" r="1.2"/><circle cx="12.3" cy="10" r="1.2"/></g>${line('M8.2 12.8q1.8 1.5 3.6 0')}</g>`;
const SMALL_TURN = { lean: 'rotate(-8 10 11.5)', tip: 'rotate(-14 10 11.5)' };

// Where motion turns and stretches a box: [48 grid, 20 grid]. The parts that move have the
// classes "all" (with hook and sign), "mv" (the box), "ey" (the eyes) and "si" (the small sign).
export const PIVOTS = { hook: [[24, 0], [10, 0]], base: [[24, 40], [10, 18]], eyes: [[24, 27], [10, 11]] };

// True if the box hangs on the hook in this state.
export const hangs = (state) => LOOKS[state].pose === 'hang';

// The round sign at the corner of a large drawing.
export const badge = (sign, x, y, scale) => `<g transform="translate(${x} ${y}) scale(${scale})"><g class="badge"><circle class="bg" cx="6" cy="6" r="6.3"/><g transform="translate(1.5 1.5) scale(.75)"><path class="sg" d="${SIGNS[sign]}"/></g></g></g>`;

// The sign "!" alone, where a warning has no box.
export const warningSign = () => `<svg class="warning" width="16" height="16" viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="5.5"/><path d="${SIGNS.bang}"/></svg>`;

function smallBox({ pose, sign }, fills) {
  const body = pose === 'ghost' ? SMALL_GHOST : pose === 'bulge' ? SMALL_BULGE + SMALL_BURST : SMALL_BOX;
  const face = sign ? `<g transform="translate(5.5 7) scale(.75)"><g class="si"><path class="sg" d="${SMALL_SIGNS[sign]}"/></g></g>` : SMALL_FACE;
  return `<g class="mv">${pose === 'hang' ? SMALL_HOOK : ''}<g transform="${SMALL_TURN[pose] || ''}">${body}${fills ? SMALL_LEVEL : ''}${face}</g></g>${fills ? SMALL_SWEAT : ''}`;
}

function largeBox({ pose, eyes, mouth, sign }, state, size) {
  const detailed = size >= DETAILED;
  const body = pose === 'ghost' ? GHOST : pose === 'bulge' ? crate(BULGE, detailed) + BURST : crate(BOX, detailed);
  const cheeks = state === 'ready' || state === 'done' ? CHEEKS : '';
  const needsSign = detailed || !eyes; // smaller boxes stand next to words, but one without a face would look broken
  const corner = !sign || !needsSign ? '' : size < 40 ? badge(sign, 28, 28, 1.6) : badge(sign, 31, 31, 1.35);
  const fills = FILLS.includes(state);
  return `<g class="mv">${pose === 'hang' ? HOOK : ''}<g transform="${TURN[pose] || ''}">${body}${fills ? LEVEL : ''}<g class="fc">${cheeks}<g class="ey">${EYES[eyes]}</g>${MOUTHS[mouth]}</g></g></g>${fills ? SWEAT : ''}${corner}`;
}

// Returns SVG text. It is hidden from screen readers: the caller adds the name of the state.
export function figure(state, size) {
  const small = size <= SMALL, look = LOOKS[state], grid = small ? 20 : 48, { tone } = STATES[state];
  const quiet = tone !== 'warn' && tone !== 'bad'; // strong colours are only for problems
  return `<svg class="fig${small ? ' mini' : ''}${quiet ? ' quiet' : ''} t-${tone}${look.pose === 'ghost' ? ' ghost' : ''}" width="${size}" height="${size}" viewBox="0 0 ${grid} ${grid}" aria-hidden="true"><g class="all">${small ? smallBox(look, FILLS.includes(state)) : largeBox(look, state, size)}</g></svg>`;
}

// The icon of the browser tab, as a data: address. It is outside the page, so it takes its colours along.
export function pageIcon() {
  const holder = document.createElement('div');
  holder.innerHTML = figure('ready', 20);
  document.body.append(holder);
  holder.querySelectorAll('.lv, .sw').forEach((part) => part.remove()); // hidden only by figure.css
  for (const shape of holder.querySelectorAll('path,rect,circle')) {
    const { fill, stroke, strokeWidth, strokeLinecap } = getComputedStyle(shape);
    shape.setAttribute('style', `fill:${fill};stroke:${stroke};stroke-width:${strokeWidth};stroke-linecap:${strokeLinecap}`);
  }
  holder.remove();
  return `data:image/svg+xml,${encodeURIComponent(new XMLSerializer().serializeToString(holder.firstChild))}`;
}
