// The cartoons that explain a state to somebody who knows nothing about Kubernetes, and the gull that shows the way.
// Only drawings. The moves are in story.css. 360 x 160, the ground is at y = 132.
import { figure } from './figure.js';

const at = (svg, x, y) => svg.replace('<svg ', `<svg x="${x}" y="${y}" `);
// x: the middle of the box. ground: where it stands.
const box = (state, x, size = 84, ground = 132) => at(figure(state, size), x - size / 2, Math.round(ground - size * .828));
const move = (name, content) => `<g class="st-${name}">${content}</g>`;
const GROUND = '<path class="st-ground" d="M16 134h328"/>';
const SEA = '<path class="st-water" d="M0 138q15-7 30 0t30 0 30 0 30 0 30 0 30 0 30 0 30 0 30 0 30 0 30 0 30 0V160H0z"/>';
const HOOK = '<path class="st-rope" d="M0-140V0M0 0L-14 12M0 0L14 12"/>';
const hook = (x, y) => `<g transform="translate(${x} ${y})">${HOOK}</g>`;
const letter = '<path class="st-paper" d="M0 0h24v16H0z"/><path class="st-ink" d="M0 0l12 9L24 0"/>';
const letters = (name, y = 104) => [1, 2, 3].map((n) => `<g transform="translate(0 ${y})">${move(`${name} st-n${n}`, letter)}</g>`).join('');
const quest = (x, y) => `<g transform="translate(${x} ${y})">${move('pop', '<circle class="st-bubble" r="13"/><path class="st-ink st-thick" d="M-4-3a4 4 0 1 1 6 3.500q-2 1-2 3M0 7.500h.01"/>')}</g>`;
const ship = (load) => `<path class="st-wood" d="M196 134V98h30v36"/><path class="st-paper" d="M204 106h12v9h-12z"/>${load}<path class="st-wood" d="M184 126h160l-16 24H206q-10 0-14-8z"/>`;

const loop = (down) => GROUND + move('walk', box('ready', 180)) + move('fall', box(down, 180)) + move('pull', hook(180, 72))
  + `<g transform="translate(300 60)">${move('again', '<path class="st-arrow" d="M16 0A16 16 0 1 1 9-13M10-24v12H-2"/>')}</g>`;

const SCENES = {
  crash: () => loop('crash'),
  stops: () => loop('done'),
  oom: () => `${GROUND}<path class="st-limit" d="M126 48h108v86h-108z"/>${[1, 2, 3].map((n) => move(`eat st-n${n}`, '<rect class="st-food" x="40" y="100" width="16" height="16" rx="3"/>')).join('')}${move('swell', box('warming', 180))}${move('burst', box('oom', 180))}`,
  near: () => `${GROUND}<path class="st-limit" d="M126 48h108v86h-108z"/><g class="st-near" data-near>${move('breathe', box('ready', 180))}</g>`,
  image: () => `${GROUND}${[238, 276, 314].map((x) => `<g class="st-pale">${box('done', x + 12, 48)}</g>`).join('')}${box('image', 90)}<g transform="translate(262 100)">${move('search', '<circle class="st-lens" r="15"/><path class="st-arrow" d="M11 11l13 14"/>')}</g>${quest(146, 58)}`,
  config: () => `${GROUND}${move('look', box('config', 116))}<path class="st-limit" d="M206 84h36v46h-36z"/>${move('page', '<path class="st-paper" d="M206 84h26l10 10v36h-36z"/><path class="st-ink" d="M213 100h20M213 108h22M213 116h14"/>')}${quest(268, 78)}`,
  noroom: () => SEA + ship([228, 262, 296].map((x) => box('ready', x + 24, 48, 128) + box('ready', x + 24, 48, 100)).join('')) + move('noroom', box('noroom', 286, 56, 54) + hook(286, 14)),
  notready: () => GROUND + letters('return') + move('dizzy', box('notready', 246)) + quest(306, 62),
  failed: () => GROUND + move('trip', box('failed', 180)),
  unknown: () => `${SEA}${ship(box('unknown', 260, 48, 128))}<path class="st-wood" d="M40 138l6-56h20l6 56z"/><path class="st-food" d="M46 82V68h20v14z"/>${[1, 2, 3].map((n) => move(`signal st-n${n}`, `<path class="st-arrow" d="M${74 + n * 10} ${62 - n * 4}q${6 + n * 2} ${13 + n * 4} 0 ${26 + n * 8}"/>`)).join('')}${move('fog', '<path class="st-cloud" d="M176 92q0-18 20-18 6-18 28-16 16-12 32 4 24-4 28 16 24 0 24 18 0 14-20 14h-94q-18 0-18-18z"/>')}`,
  ship: () => move('float', ship([228, 262, 296].map((x) => box('ready', x + 24, 48, 128)).join(''))) + SEA,
  wait: () => GROUND + move('land', box('starting', 180) + hook(180, 64)),
  ready: () => GROUND + letters('serve') + move('breathe', box('ready', 180)) + `<g transform="translate(306 40)">${move('sun', '<circle class="st-food" r="13"/><path class="st-ray" d="M0-20v-6M0 20v6M-20 0h-6M20 0h6M14-14l4-4M-14 14l-4 4M14 14l4 4M-14-14l-4-4"/>')}</g>`,
};
const ALIAS = { starting: 'wait', warming: 'wait', leaving: 'wait', done: 'ready' };

// name: a state, or "stops" for a program that ends without an error.
export const scene = (name) => `<svg class="story-scene" viewBox="0 0 360 160" aria-hidden="true">${(SCENES[name] || SCENES[ALIAS[name]] || SCENES.ready)()}</svg>`;

// The guide. It looks to the right and points there.
export const gull = (size) => `<svg class="gull" width="${size}" height="${size}" viewBox="0 0 64 64" aria-hidden="true"><g class="st-hop"><path class="gull-foot" d="M27 52v7h-5M36 52v7h-5"/><path class="gull-tail" d="M12 41L3 35l5 12z"/><path class="gull-body" d="M10 40q2-14 18-16 0-14 13-14 12 0 12 13 0 8-5 13-1 17-19 17-15 0-19-13z"/><path class="gull-beak" d="M52 20l10 4-11 4z"/><circle class="gull-eye" cx="45" cy="21" r="2.300"/><path class="gull-cap" d="M32 13q-1-9 10-9t10 8z"/><path class="gull-brim" d="M30 14.500q12-4 25-1"/><g class="st-wing"><path class="gull-wing" d="M20 36q12-7 26-1 5 3 11 1-5 10-19 10-14 0-18-10z"/></g></g></svg>`;
