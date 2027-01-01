// Interface icons: 16 grid, drawn in the colour of the text around them.
const PATHS = {
  search: 'M7 2.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9zM10.4 10.4L14 14',
  filter: 'M2.2 3h11.6L9.4 8.4v3.4l-2.8 1.4V8.4z',
  lock: 'M3.5 7.5h9v6h-9zM5.2 7.5V5a2.8 2.8 0 0 1 5.6 0v2.5',
  unlock: 'M3.5 7.5h9v6h-9zM5.2 7.5V4.6a2.8 2.8 0 0 1 5.4-1',
  sun: 'M8 5.2a2.8 2.8 0 1 1 0 5.6 2.8 2.8 0 0 1 0-5.6zM8 1.4v1M8 13.6v1M1.4 8h1M13.6 8h1M3.3 3.3l.7.7M12 12l.7.7M3.3 12.7L4 12M12 4l.7-.7',
  moon: 'M13.2 9.6A5.6 5.6 0 0 1 6.4 2.8a5.6 5.6 0 1 0 6.8 6.8z',
  copy: 'M5.5 5.5h8v8h-8zM3 10.5h-.5v-8h8V3',
  expand: 'M9.5 2.5h4v4M13.5 2.5L9 7M6.5 13.5h-4v-4M2.5 13.5L7 9',
  close: 'M3.5 3.5l9 9M12.5 3.5l-9 9',
  pause: 'M5.5 3v10M10.5 3v10',
  play: 'M4.5 2.8v10.4L13 8z',
  check: 'M2.8 8.6l3.4 3.4 7-7.6',
  chevron: 'M4 6l4 4 4-4',
  up: 'M8 13V3M4 7l4-4 4 4',
  down: 'M8 3v10M4 9l4 4 4-4',
  to: 'M2.5 8h10.500M9 4l4 4-4 4',
  way: 'M3.500 13.500a1.500 1.500 0 1 1 0-3 1.500 1.500 0 0 1 0 3zM12.500 5.500a1.500 1.500 0 1 1 0-3 1.500 1.500 0 0 1 0 3zM5 12h5.500a2.200 2.200 0 0 0 0-4.400h-5a2 2 0 0 1 0-3.600H11',
  minus: 'M3 8h10',
  plus: 'M3 8h10M8 3v10',
  details: 'M3 3.5h10M3 8h10M3 12.5h6',
  logs: 'M2.5 3h11v10h-11zM5 6.2L7 8l-2 1.8M8.5 10h2.5',
  history: 'M2.8 8a5.2 5.2 0 1 0 1.6-3.8L2.8 5.8M2.8 2.5v3.3h3.3M8 5.2V8l2 1.3',
  restart: 'M13.2 8a5.2 5.2 0 1 1-1.6-3.8l1.6 1.6M13.2 2.5v3.3H9.9',
  scale: 'M2.5 9h4.5v4.5H2.5zM6 6V2.5h7.5V10H10',
  trash: 'M2.8 4.2h10.4M6 4.2V2.5h4v1.7M4.2 4.2l.6 9.3h6.4l.6-9.3M6.8 7v3.8M9.2 7v3.8',
  help: 'M5.4 5.8a2.7 2.7 0 1 1 4 2.3c-1 .6-1.4 1-1.4 2M8 13h.01',
};
export const ICON_NAMES = Object.keys(PATHS);

// Returns SVG text. A button with only an icon needs an aria-label and a title.
export const icon = (name, size = 16) => `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${PATHS[name]}"/></svg>`;
