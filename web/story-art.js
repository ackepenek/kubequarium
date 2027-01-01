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
const at0 = (x, y, content) => `<g transform="translate(${x} ${y})">${content}</g>`;
const letter = '<path class="st-paper" d="M0 0h24v16H0z"/><path class="st-ink" d="M0 0l12 9L24 0"/>';
const letters = (name, y = 104) => [1, 2, 3].map((n) => `<g transform="translate(0 ${y})">${move(`${name} st-n${n}`, letter)}</g>`).join('');
const LETTER = `<g transform="scale(1.250)">${letter}</g>`;
const QUEST = '<circle class="st-bubble" r="13"/><path class="st-ink st-thick" d="M-4-3a4 4 0 1 1 6 3.500q-2 1-2 3M0 7.500h.01"/>';
const ship = (load) => `<path class="st-wood" d="M196 134V98h30v36"/><path class="st-paper" d="M204 106h12v9h-12z"/>${load}<path class="st-wood" d="M184 126h160l-16 24H206q-10 0-14-8z"/>`;
// Kubernetes is always the hook with the ship's wheel.
const WHEEL = '<circle class="st-wheel" cy="-24" r="8"/><path class="st-wheel" d="M0-36v24M-12-24h24M-8.500-32.500l17 17M8.500-32.500l-17 17"/>';
const kube = (x, y) => at0(x, y, HOOK + WHEEL);
const STAR = '<path class="st-food" d="M0-30l7 14 15-7-5 15 15 6-15 7 6 15-15-5-8 14-7-14-15 6 5-15-15-7 15-7-6-15 15 6z"/>';
const PUFFS = [[-34, 1], [2, 2], [36, 3]].map(([x, n]) => at0(x, 0, move(`puff st-n${n}`, '<circle class="st-cloud" r="11"/>'))).join('');
const CROSS = '<path class="st-cross" d="M-7-7L7 7M7-7L-7 7"/>';
const DOTS = [0, 1, 2].map((n) => `<circle class="st-dot st-n${n + 1}" cx="${n * 15}" r="4.500"/>`).join('');
// How much memory is in use, and the red line that is the limit.
const gauge = (fill) => `<path class="st-paper" d="M282 40h30v92h-30z"/>${move(fill, '<path class="st-fill" d="M285 58h24v72h-24z"/>')}<path class="st-ink" d="M282 86h8M282 109h8"/>${move('line', '<path class="st-cross" d="M274 57h46"/>')}`;
const twist = at0(304, 56, move('again', '<path class="st-arrow" d="M16 0A16 16 0 1 1 9-13M10-24v12H-2"/>'));
const cargo = (state, xs, y = 128) => xs.map((x) => box(state, x + 24, 48, y)).join('');

// Each scene is a story in three acts on one clock, see story.css. act(2, ...) is there only in the second act, act(23, ...) in the second and the third.
// Without motion the second act stands still, so each thing is drawn where it is then. The words of the acts are in story.js.
const act = (when, ...content) => move(`a${when}`, content.join(''));
const arrives = (state, x) => act(1, move('land', box(state, x) + move('letgo', kube(x, 60))));

const SCENES = {
  crash: () => GROUND + arrives('ready', 180) + act(2, at0(180, 74, move('boom', STAR)))
    + act(23, move('fetched', move('shake', box('crash', 180)) + act(3, move('fetch', kube(180, 66))))) + act(2, at0(180, 58, PUFFS)) + act(3, twist),
  stops: () => GROUND + arrives('ready', 120) + act(23, move('walkoff', box('done', 120) + act(3, move('fetch', kube(120, 60))))) + act(3, at0(-250, 0, twist)),
  oom: () => GROUND + gauge('full') + act(1, [1, 2, 3].map((n) => at0(0, 100, move(`eat st-n${n}`, '<rect class="st-food" width="18" height="18" rx="3"/>'))).join(''), move('swell', box('ready', 150)))
    + act(2, at0(150, 74, move('boom', STAR))) + act(23, move('fetched', move('shake', box('oom', 150)) + act(3, move('fetch', kube(150, 60))))),
  near: () => `${GROUND}${gauge('almost')}<g class="st-near" data-near>${move('breathe', box('ready', 150))}</g>${act(23, at0(206, 76, move('drop', '<path class="st-drop" d="M0-9q8 10 0 15q-8-5 0-15z"/>')))}`,
  image: () => GROUND + move('sorry', box('image', 72, 72)) + cargo('done', [172, 288], 132)
    + `<path class="st-limit" d="M232 90h48v42h-48z"/>${move('seek', kube(256, 72))}${act(2, at0(256, 112, move('pop', QUEST)))}`,
  config: () => GROUND + move('read', box('config', 104)) + '<path class="st-paper" d="M190 74h42v58h-42z"/><path class="st-ink" d="M198 88h26M198 98h26M198 108h18M198 118h22"/><path class="st-limit" d="M232 74h42v58h-42z"/>'
    + act(1, at0(204, 92, move('lens', '<circle class="st-lens" r="14"/><path class="st-arrow" d="M10 10l12 13"/>'))) + act(23, at0(253, 103, move('pop', QUEST)))
    + act(3, at0(318, 62, move('bang', '<circle class="st-bubble" r="20"/><path class="st-ink st-thick" d="M-5-8L9 0L-5 8z"/><path class="st-cross" d="M-14 14L14-14"/>'))),
  noroom: () => SEA + ship(cargo('ready', [228, 262, 296]) + cargo('ready', [228, 262, 296], 100)) + move('tries', box('noroom', 286, 56, 56) + kube(286, 14)) + act(3, at0(152, 34, DOTS)),
  notready: () => GROUND + act(1, box('warming', 236)) + act(23, move('dizzy', box('notready', 236)))
    + act(23, at0(318, 78, move('bang', '<path class="st-paper" d="M-17-24h34v50h-34z"/><path class="st-wood" d="M-8-29h16v9H-8z"/><g transform="translate(0 5)">' + CROSS + '</g>')))
    + act(3, '<path class="st-limit" d="M180 60v72"/>', at0(0, 88, move('bounce', LETTER))),
  failed: () => GROUND + act(1, move('work', box('ready', 180))) + act(2, at0(180, 74, move('boom', STAR))) + act(23, move('shake', box('failed', 180)))
    + act(3, at0(252, 0, move('spider', '<path class="st-ink" d="M0-90V62M-6 60l-9-6M-6 66h-10M-5 71l-8 7M6 60l9-6M6 66h10M5 71l8 7"/><circle class="st-body" cy="66" r="8"/>'))),
  unknown: () => `${SEA}${ship(cargo('unknown', [262]))}<path class="st-wood" d="M40 138l6-56h20l6 56z"/><path class="st-food" d="M46 82V68h20v14z"/>${act(1, [1, 2, 3].map((n) => move(`signal st-n${n}`, `<path class="st-arrow" d="M${70 + n * 18} ${64 - n * 4}q${6 + n * 2} ${11 + n * 4} 0 ${22 + n * 8}"/>`)).join(''))}`
    + act(2, at0(138, 74, move('pop', QUEST))) + act(23, move('fog', '<path class="st-cloud" d="M186 96q0-18 20-18 6-18 28-16 16-12 32 4 24-4 28 16 24 0 24 18 0 14-20 14h-94q-18 0-18-18z"/>')),
  closed: () => move('float', ship(move('glad', cargo('ready', [228, 262, 296])))) + SEA + at0(211, 78, move('sign', '<circle class="st-stop" r="17"/><path class="st-bar" d="M-9 0H9"/>'))
    + act(2, move('turned', box('ready', 116, 56, 96) + kube(116, 50))),
  ship: () => move('sinks', ship(cargo('ready', [228, 262]) + move('taken', cargo('ready', [296]) + act(3, move('fetch', kube(320, 84)))))) + SEA
    + act(23, at0(150, 62, move('bang', '<path class="st-food" d="M0-24L25 19h-50z"/><path class="st-ink st-thick" d="M0-9V6M0 12.500h.01"/>'))),
  wait: () => GROUND + act(1, move('land', box('starting', 180) + kube(180, 64))) + act(2, box('warming', 180)) + act(3, move('work', box('ready', 180))),
  way: () => `${GROUND}<path class="st-limit" d="M236 48h84v86h-84z"/>${at0(262, 84, move('visit', `<g transform="scale(1.500)">${letter}</g>`))}${act(23, at0(278, 62, move('pop', QUEST)))}`,
  ready: () => GROUND + letters('serve') + move('breathe', box('ready', 180)) + at0(306, 40, move('sun', '<circle class="st-food" r="13"/><path class="st-ray" d="M0-20v-6M0 20v6M-20 0h-6M20 0h6M14-14l4-4M-14 14l-4 4M14 14l4 4M-14-14l-4-4"/>')),
};
const ALIAS = { starting: 'wait', warming: 'wait', leaving: 'wait', done: 'ready' };

// name: a state, or "stops" for a program that ends without an error.
export const scene = (name) => `<svg class="story-scene" viewBox="0 0 360 160" aria-hidden="true">${(SCENES[name] || SCENES[ALIAS[name]] || SCENES.ready)()}</svg>`;

// The guide. It looks to the right and points there.
export const gull = (size) => `<svg class="gull" width="${size}" height="${size}" viewBox="0 0 64 64" aria-hidden="true"><g class="st-hop"><path class="gull-foot" d="M27 52v7h-5M36 52v7h-5"/><path class="gull-tail" d="M12 41L3 35l5 12z"/><path class="gull-body" d="M10 40q2-14 18-16 0-14 13-14 12 0 12 13 0 8-5 13-1 17-19 17-15 0-19-13z"/><path class="gull-beak" d="M52 20l10 4-11 4z"/><circle class="gull-eye" cx="45" cy="21" r="2.300"/><path class="gull-cap" d="M32 13q-1-9 10-9t10 8z"/><path class="gull-brim" d="M30 14.500q12-4 25-1"/><g class="st-wing"><path class="gull-wing" d="M20 36q12-7 26-1 5 3 11 1-5 10-19 10-14 0-18-10z"/></g></g></svg>`;
