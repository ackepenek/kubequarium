// The drawings of the map, as SVG text: only numbers and fixed words go in. Colours are in map.css.

const SEA = (y, width) => `<path class="map-sea" d="M0 ${y}q6-5 12 0${'t12 0'.repeat(Math.ceil(width / 12) - 1)}V${y + 14}H0z"/>`;

// An ingress: requests from outside find the way in. The light is on only if a way is there.
export const lighthouse = (on) => `<svg class="map-art" width="56" height="76" viewBox="0 0 56 76" aria-hidden="true">${on ? '<path class="map-light" d="M29 17L56 7v20z"/>' : ''}
<path class="map-rock" d="M4 70q3-11 12-12h22q10 1 14 12z"/><path class="map-wall" d="M18 60l3.500-33h11L36 60z"/><path class="map-stripe" d="M20.300 38.500l.9-8h11.600l.9 8zM19 51l.8-7h14.400l.8 7z"/><path class="map-line" d="M18 60l3.500-33h11L36 60z"/>
<path class="map-door" d="M24.500 60v-4.500a2.500 2.500 0 0 1 5 0V60z"/><path class="map-lamp${on ? ' map-lamp-on' : ''}" d="M21.500 13h11v11h-11z"/><path class="map-roof" d="M19 13l8-8 8 8z"/><path class="map-line" d="M18 26.500h18M27 5V2"/>${SEA(66, 56)}</svg>`;

// A service: a pier with a fixed place, where the boxes behind it may change.
// kind: '' for a service, 'missing' for one that does not exist, 'hidden' if nobody can see it.
export const pier = (kind) => `<svg class="map-art${kind ? ` map-${kind}` : ''}" width="60" height="52" viewBox="0 0 60 52" aria-hidden="true"><path class="map-post" d="M11 28v18M49 28v18M30 28v18"/><path class="map-deck" d="M4 23h52v7H4z"/><path class="map-grain" d="M17 23v7M30 23v7M43 23v7"/>
<path class="map-post" d="M16 23V9"/><path class="map-sign" d="M9 5h26l5 5-5 5H9z"/><path class="map-line" d="M15 10h15"/><path class="map-bollard" d="M45 23v-6a3 3 0 0 1 6 0v6z"/>${SEA(42, 60)}${kind === 'missing' ? '<path class="map-cross" d="M20 16l20 20M40 16L20 36"/>' : ''}</svg>`;

// What runs along the way when the user asks for it.
export const parcel = () => '<svg class="map-crate" width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><path class="map-pack" d="M3 6h18v14H3z"/><path class="map-ribbon" d="M12 6v14M3 11.500h18M12 6Q7 0 6 3.500T12 6q6 1 6-2.500T12 6"/></svg>';

// ---- ropes ----

const n = (value) => +value.toFixed(1);
const HALF = .5, SPLIT = 13; // px on each side of the sign

// A rope hangs a little between two rings. Gives the path of the parcel, and for a broken rope the two ends.
export function ropeOf([x1, y1], [x2, y2], isBroken) {
  const width = x2 - x1, sag = Math.min(16, 5 + width * .08), bend = width * .45;
  if (!isBroken) return { run: `M${n(x1)} ${n(y1)}C${n(x1 + bend)} ${n(y1 + sag)} ${n(x2 - bend)} ${n(y2 + sag)} ${n(x2)} ${n(y2)}` };
  const x = x1 + width * HALF, y = (y1 + y2) / 2 + sag * .75, left = x - SPLIT, right = x + SPLIT;
  return {
    x: n(x), y: n(y),
    run: `M${n(x1)} ${n(y1)}C${n(x1 + width * .2)} ${n(y1 + sag * .6)} ${n(left - width * .1)} ${n(y - 3)} ${n(left)} ${n(y)}`,
    rest: `M${n(x2)} ${n(y2)}C${n(x2 - width * .2)} ${n(y2 + sag * .6)} ${n(right + width * .1)} ${n(y - 3)} ${n(right)} ${n(y)}`,
  };
}

// ropes: [{ state, run, rest, x, y }]. Each one is a group, so that a move or a shade touches one element.
export const ropesSvg = (ropes, width, height) => `<svg class="map-ropes" width="${n(width)}" height="${n(height)}" viewBox="0 0 ${n(width)} ${n(height)}" aria-hidden="true">${ropes.map(({ state, run, rest, x, y }) => `<g class="map-rope map-rope-${state}"><path class="map-shade" d="${run}${rest || ''}"/><path class="map-cord" d="${run}${rest || ''}"/>${rest
  ? `<g transform="translate(${x} ${y})"><g class="map-snap"><circle class="map-bang" r="9"/><path class="map-bang-sign" d="M0-4.500v5M0 4h.01"/></g></g>` : ''}</g>`).join('')}</svg>`;
