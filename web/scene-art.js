// The harbour around the boxes, as SVG text. Decoration, except the paint of a hull.
// "water" of figure.css is the sea under the crane.

// The part "load" swings around this point.
export const JIB = [[40, 18]];
export const crane = () => '<svg class="crane" width="120" height="56" viewBox="0 0 120 56" aria-hidden="true"><path class="rope" d="M94 5L42 15M94 5l19 10"/><g class="load"><path class="rope" d="M40 18v8l-5 6M40 26l5 6"/><rect class="crate" x="32" y="32" width="16" height="11" rx="1.5"/></g><path class="o" d="M94 5v11M86 20v36M102 20v36M36 18h78M88 40l12-14M88 54l12-12"/><path class="w" d="M94 5v11M86 20v36M102 20v36M36 18h78M88 40l12-14M88 54l12-12"/><rect class="cab" x="66" y="21" width="14" height="12" rx="1.5"/></svg>';

export const wave = () => `<svg class="wave" viewBox="0 0 1200 24" preserveAspectRatio="none" aria-hidden="true"><path d="M0 10${' q15-8 30 0t30 0'.repeat(20)}V24H0z"/></svg>`;

export const cabin = () => '<svg class="cabin" width="44" height="46" viewBox="0 0 44 46" aria-hidden="true"><path d="M18 14V4h9v10"/><path d="M6 46V14h32v32"/><path class="win" d="M12 21h8v7h-8zM25 21h8v7h-8z"/></svg>';

// tone of nodeState(). The hull takes the width of its box and is 30 px high.
export const hull = (tone) => `<svg class="hull t-${tone}" viewBox="0 0 300 30" preserveAspectRatio="none" aria-hidden="true"><path class="side" d="M2 2h296l-24 27H24q-8 0-11-6z"/><path class="paint" d="M2 2h296l-9.8 11H7.7z"/><path class="gr" d="M10 20h272"/></svg>`;

// A bar for "how much of it is used". share: from 0 to 1. Its look is in panel.css.
export const gaugeBar = (share) => `<svg class="panel-bar" viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true"><rect class="panel-track" width="100" height="8"/><rect class="panel-full" width="${Math.round(Math.max(0, Math.min(1, share)) * 100)}" height="8"/></svg>`;

// A small whole ship, for a line of text about a node. tone as for hull().
export const boat = (tone, size) => `<svg class="boat t-${tone}" width="${size}" height="${size}" viewBox="0 0 48 48" aria-hidden="true"><path class="side" d="M8 28V12h15v16"/><path class="win" d="M12.5 17h6v5h-6z"/><path class="side" d="M3 28h42l-6 12H10q-3 0-4-3z"/><path class="paint" d="M3 28h42l-2.5 5H4.7z"/></svg>`;

// The rope from a service to its boxes, or what is left of it. Its look is in panel.css.
export const rope = (broken) => `<svg class="panel-rope" viewBox="0 0 96 40" aria-hidden="true">${broken
  ? '<path d="M0 14C14 16 26 20 34 30M34 30l6 1M34 30l4 5M34 30l0 7M96 14C82 16 70 20 62 30M62 30l-6 1M62 30l-4 5M62 30l0 7"/><path class="panel-snap" d="M48 8v7M39 11l4 5M57 11l-4 5"/>'
  : '<path d="M0 14C26 30 70 30 96 14"/>'}</svg>`;
