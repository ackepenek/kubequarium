// The wheel (sign of the app and of its connection) and the icons of the kinds.
// Icon ideas based on the Kubernetes Icons Set (CC-BY-4.0), redrawn.
// No path was copied. The Kubernetes logo is not used, and must not be added.
import { badge } from './figure.js';

const SMALL = 24; // up to here: 20 grid, no porthole

const around = (count, shift, center, radius) => Array.from({ length: count }, (_, i) => {
  const angle = (i + shift) * 2 * Math.PI / count;
  return [(center + radius * Math.sin(angle)).toFixed(1), (center - radius * Math.cos(angle)).toFixed(1)];
});
const spokes = (from, to, center) => {
  const ends = around(8, 0, center, to);
  return around(8, 0, center, from).map(([x, y], i) => `M${x} ${y}L${ends[i][0]} ${ends[i][1]}`).join('');
};

// 'on': connected, 'wait': connecting, 'off': not connected
const LINKS = {
  on: { tone: 'fine', tilt: 0, face: '<circle cx="20.8" cy="23.2" r="1.3"/><circle cx="27.2" cy="23.2" r="1.3"/><path class="ln" d="M22.3 26q1.7 1.5 3.4 0"/>' },
  wait: { tone: 'wait', tilt: 0, face: '<path class="ln" d="M19.5 23q1.3 1.2 2.6 0M25.9 23q1.3 1.2 2.6 0M23 26.3h2"/>' },
  off: { tone: 'calm', tilt: 14, face: '<path class="ln" d="M19.8 22l2 2M21.8 22l-2 2M26.2 22l2 2M28.2 22l-2 2M22.5 27q1.5-1.3 3 0"/>' },
};
const SMALL_WHEEL = `<path class="o" stroke-width="1.9" d="${spokes(7.2, 9, 10)}"/><path class="o" stroke-width="1" d="${spokes(3, 5, 10)}"/><circle class="o" stroke-width="3.2" cx="10" cy="10" r="6.3"/><circle class="w" stroke-width="1.5" cx="10" cy="10" r="6.3"/>`;
const LARGE_WHEEL = `<path class="o" stroke-width="6" d="${spokes(16.5, 21, 24)}"/><path class="o" stroke-width="4.4" d="${spokes(6, 14, 24)}"/><circle class="o" stroke-width="7" cx="24" cy="24" r="14"/><path class="w" stroke-width="1.5" d="${spokes(6, 14, 24)}"/><circle class="w" stroke-width="3" cx="24" cy="24" r="14"/><path class="w" stroke-width="2.6" d="${spokes(17.5, 21, 24)}"/>`;

// Motion turns the part with the class "turn" around this point: [48 grid, 20 grid].
export const HUB = [[24, 24], [10, 10]];

// Returns SVG text. Never use it below 20 px: there it looks like a gear.
export function wheel(link, size) {
  const { tone, tilt, face } = LINKS[link], small = size <= SMALL, grid = small ? 20 : 48, center = grid / 2;
  const hub = small
    ? `<rect class="hub" x="7.2" y="7.9" width="5.6" height="4.2" rx="1.1"/>${link === 'off' ? '<path class="o" stroke-width="2" d="M2.5 17.5L17.5 2.5"/>' : ''}`
    : `<rect class="hub" x="16" y="18.5" width="16" height="11.5" rx="3"/><g class="fc">${face}</g>${link === 'off' ? `<g class="fig">${badge('cross', 31, 31, 1.35)}</g>` : ''}`;
  return `<svg class="wheel${small ? ' mini' : ''} t-${tone}" width="${size}" height="${size}" viewBox="0 0 ${grid} ${grid}" aria-hidden="true"><g transform="rotate(${tilt} ${center} ${center})"><g class="turn">${small ? SMALL_WHEEL : LARGE_WHEEL}</g></g>${hub}</svg>`;
}

function cube(x, y, r) {
  const w = r * .87, q = r / 2, n = (v) => +v.toFixed(1);
  return `<path d="M${n(x)} ${n(y - r)}l${n(w)} ${n(q)}L${n(x)} ${n(y)}l${n(-w)} ${n(-q)}z"/><path class="a" d="M${n(x - w)} ${n(y - q)}L${n(x)} ${n(y)}v${n(r)}l${n(-w)} ${n(-q)}z"/><path class="b" d="M${n(x + w)} ${n(y - q)}L${n(x)} ${n(y)}v${n(r)}l${n(w)} ${n(-q)}z"/>`;
}
function cog(x, y, r, tooth) {
  const points = Array.from({ length: 32 }, (_, i) => {
    const angle = (i - .5) * Math.PI / 16, radius = i % 4 < 2 ? r + tooth : r;
    return `${(x + radius * Math.sin(angle)).toFixed(1)} ${(y - radius * Math.cos(angle)).toFixed(1)}`;
  });
  return `M${points.join('L')}z`;
}
// Three by three, without the two at the top left: steps.
const blocks = (xs, ys, size, r, cls = '') => ys.flatMap((y, row) => xs.map((x, i) => (row === 0 && i < 2 ? '' : `<rect${cls} x="${x}" y="${y}" width="${size}" height="${size}" rx="${r}"/>`))).join('');
const STEPS = blocks([13.2, 20.9, 28.6], [12.7, 20.4, 28.1], 6.2, 1);

// small: fills the 20 grid. large: stands on the disc of the porthole, 12 to 36 of the 48 grid.
const KINDS = {
  Workload: {
    small: `<path class="no" d="M4 18.5V2.5h11.5M1.5 18.5h5M4 7l4.5-4.5M13 2.5v4"/>${cube(13, 12, 5.3)}`,
    large: `<path class="no" d="M15.5 35V14.5h17.5M15.5 20l5.5-5.5M12.5 35h6M29.5 14.5v5"/>${cube(29.5, 26, 6)}`,
  },
  Pod: { small: cube(10, 10, 8.7), large: cube(24, 24, 11.5) },
  Deployment: {
    small: '<path class="thick" d="M10.3 16.2A6.3 6.3 0 1 1 15.3 9.2"/><path class="thin" d="M9.3 16.2A6.3 6.3 0 1 1 15.3 9.6"/><path class="b" d="M10.4 9.6h9l-4.5 6.4z"/>',
    large: '<path class="thick" d="M26 32.3A8.5 8.5 0 1 1 32.3 23"/><path class="thin" d="M26.8 32.1A8.5 8.5 0 1 1 32.3 24"/><path d="M26.8 23.5h11l-5.5 7.2z"/>',
  },
  StatefulSet: {
    small: '<path d="M2.5 4.5v11q0 3 7.5 3t7.5-3v-11"/><path class="no" d="M2.5 10q0 3 7.5 3t7.5-3"/><ellipse class="b" cx="10" cy="4.5" rx="7.5" ry="3"/>',
    large: '<path class="dash" d="M22.5 12h13.2v13.2M17 16.5h13.2V30"/><path d="M12.5 22.5v9.8q0 2.6 6.5 2.6t6.5-2.6v-9.8"/><ellipse class="b" cx="19" cy="22.5" rx="6.5" ry="2.6"/><path class="no" d="M12.5 27.3q0 2.6 6.5 2.6t6.5-2.6"/>',
  },
  DaemonSet: {
    small: '<rect x="3.5" y="2.5" width="13" height="9" rx="1"/><rect class="b" x="1.5" y="14.5" width="17" height="4" rx="1"/>',
    large: '<path class="dash" d="M22.5 12h13.2v13.2M17 16.3h13.2V30"/><rect x="12.5" y="20.5" width="14" height="9" rx="1"/><rect class="b" x="11.5" y="32" width="16" height="3" rx="1"/>',
  },
  Job: { small: blocks([1.5, 7.2, 12.9], [1.5, 7.2, 12.9], 5.7, .3, ' class="b"'), large: STEPS },
  CronJob: {
    small: '<path class="b" d="M12.9 1.5h5.7v5.7h-5.7zM1.5 7.2h5.7v5.7H1.5zM1.5 12.9h5.7v5.7H1.5z"/><circle cx="12.3" cy="12.3" r="6.5"/><path class="no" style="stroke-width:1.8" d="M12.3 8.3v4.2l2.8 1.7"/>',
    large: `${STEPS}<circle cx="29.5" cy="29.3" r="7.2"/><path class="no" d="M29.5 25v4.5l3 1.8"/>`,
  },
  Service: {
    small: '<path class="no" d="M10 7v6M3.8 13v-2.8h12.4V13"/><rect class="b" x="5.5" y="1.5" width="9" height="5.5" rx=".6"/><rect x="1.2" y="13.2" width="5" height="5" rx=".5"/><rect x="7.5" y="13.2" width="5" height="5" rx=".5"/><rect x="13.8" y="13.2" width="5" height="5" rx=".5"/>',
    large: '<path class="no" d="M24 19v4.5M15 29v-5.5h18V29M24 23.5V29"/><rect class="b" x="18.7" y="12.5" width="10.6" height="6.5" rx="1"/><rect x="11.7" y="28.5" width="6.6" height="6" rx="1"/><rect x="20.7" y="28.5" width="6.6" height="6" rx="1"/><rect x="29.7" y="28.5" width="6.6" height="6" rx="1"/>',
  },
  Ingress: { // a lighthouse: it shows requests the way in
    small: '<path d="M7 18.500l1.400-9.500h3.200l1.400 9.500z"/><path class="no" d="M7.700 13.800h4.600M4.500 18.500h11M14.800 5.600l3.200-1.600M14.800 7.600l3.200 1.200M5.200 5.600L2 4M5.200 7.600L2 8.800"/><path class="b" d="M7.300 9V5L10 2l2.700 3v4z"/>',
    large: '<path d="M20.300 35l1.700-13h4l1.700 13z"/><path class="no" d="M21 29.500h6M17 35h14M31 16.500l4-2M31 19.500l4 1.500M17 16.500l-4-2M17 19.500l-4 1.500"/><path class="b" d="M20.500 22v-5.500L24 12.500l3.500 4V22z"/>',
  },
  Node: {
    small: `${cube(6.9, 7, 6.1)}<path class="solid" d="${cog(13.5, 13.5, 3.9, 1.9)}"/><circle class="b" style="stroke:none" cx="13.5" cy="13.5" r="1.9"/>`,
    large: `${cube(17.5, 18, 5.4)}${cube(27.8, 16, 4.6)}<path class="b" d="${cog(26.8, 28.8, 5, 2.2)}"/><circle cx="26.8" cy="28.8" r="2"/>`,
  },
  ConfigMap: { // a sheet with names and values
    small: '<rect x="2.8" y="1.6" width="14.4" height="16.8" rx="1.2"/><path class="no" d="M6 6h2M10.5 6H14M6 10h2M10.5 10H14M6 14h2M10.5 14H14"/>',
    large: '<rect x="14.5" y="12.5" width="19" height="23" rx="1.5"/><rect class="b" x="14.5" y="12.5" width="7" height="23" rx="1.5"/><path class="no" d="M25 18.5h5M25 24h5M25 29.5h5"/>',
  },
  Namespace: {
    small: '<rect class="a" style="stroke:none" x="2.5" y="2.5" width="15" height="15"/><path class="no" style="stroke-linecap:butt" stroke-dasharray="4 3.5" stroke-dashoffset="2" d="M2.5 2.5h15v15h-15z"/>',
    large: '<rect class="dash" style="stroke-width:2.4" x="14.2" y="15" width="19.6" height="18" rx="1.5"/>',
  },
  Event: {
    small: '<path d="M3.8 14.5c0-9 1.7-12.5 6.2-12.5s6.2 3.5 6.2 12.5z"/><path class="no" d="M1.5 14.5h17"/><path class="solid" d="M7.3 16.2h5.4q-.5 2.6-2.7 2.6t-2.7-2.6z"/>',
    large: '<path class="no" d="M24 12v2.5"/><path d="M16.2 29.5c0-10.5 2.6-15 7.8-15s7.8 4.5 7.8 15z"/><rect class="b" x="13.5" y="29" width="21" height="3" rx="1.5"/><path class="no" d="M24 32.5v3"/>',
  },
};
export const KIND_NAMES = Object.keys(KINDS);

const BOLTS = around(8, .5, 24, 19.3).map(([x, y]) => `<circle class="bolt" cx="${x}" cy="${y}" r=".9"/>`).join('');
const PORTHOLE = `<circle class="ring" cx="24" cy="24" r="22"/><circle class="disc" cx="24" cy="24" r="16.8"/><path class="board" d="M8.5 18h31M8.5 30h31"/>${BOLTS}`;

// Returns SVG text. It stands next to the name of the kind, never instead of it.
// An owner of a kind that we do not know gets the icon of a workload.
export function kindIcon(kind, size) {
  const { small, large } = KINDS[kind] || KINDS.Workload;
  return size <= SMALL
    ? `<svg class="kind mini" width="${size}" height="${size}" viewBox="0 0 20 20" aria-hidden="true"><g class="s">${small}</g></svg>`
    : `<svg class="kind" width="${size}" height="${size}" viewBox="0 0 48 48" aria-hidden="true">${PORTHOLE}<g class="s">${large}</g></svg>`;
}

// Two boxes on a shelf: the sign of the overview in the menu.
export const overviewIcon = () => '<svg class="kind mini" width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><g class="s"><rect class="b" x="2.5" y="6" width="6.6" height="6.6" rx="1"/><rect x="10.9" y="6" width="6.6" height="6.6" rx="1"/><path class="no" d="M1.5 15.4h17"/></g></svg>';

// Two places and the rope between them: the sign of the map.
const mapIcon = () => '<svg class="kind mini" width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><g class="s"><path class="no" stroke-dasharray="3 2.600" d="M5.500 14.800h6a3 3 0 0 0 0-5.600H8.600a2.700 2.700 0 0 1 0-4.600h3.600"/><circle class="b" cx="3.800" cy="14.800" r="2.300"/><path d="M12.600 1.800h5.200V7h-5.200z"/></g></svg>';

const VIEW_KINDS = { workloads: 'Workload', pods: 'Pod', services: 'Service', configmaps: 'ConfigMap', nodes: 'Node', events: 'Event' };
export const viewIcon = (view) => (VIEW_KINDS[view] ? kindIcon(VIEW_KINDS[view], 20) : view === 'map' ? mapIcon() : overviewIcon());
