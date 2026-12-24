// Package D: the lines of a log on the screen. It keeps the newest 2000 lines, and it follows the newest line
// only while the reader is at the end and selects no text. Else new lines wait below or in memory.
import { el } from './ui.js';
import { clockTime, finder, split } from './log-text.js';

const MAX = 2000; // lines on the screen
const BLOCK = 100;
const WAITING = 20_000; // lines in memory while the reader looks at something else
const READ_ON = 500; // lines that come when he scrolls down to the end and many wait
const MAX_HITS = 5000;
const LINE_HEIGHT = 20;

// onChange() is called when state() can be another one.
export function createLines(onChange) {
  const older = el('p', { class: 'log-older', hidden: true }, `Only the last ${MAX.toLocaleString('en')} lines are kept here.`);
  const sheet = el('div', { class: 'log-sheet' }, older);
  const node = el('div', { class: 'log-scroll', tabindex: '0', role: 'region', 'aria-label': 'Log', onscroll: onScroll }, sheet);
  let blocks = []; // { node, entries }
  let waiting = []; // entries that are not drawn yet
  let count = 0, unseen = 0, widest = 0, skipped = 0;
  let atEnd = true, paused = false, selecting = false, frame = 0;
  let query = '', find = null, hits = 0, current = null; // current: a <mark>
  let lastTop = 0, place = null; // place: the entry at the top of the view, and where it stands

  const follows = () => atEnd && !paused && !selecting;
  const entries = () => blocks.flatMap((block) => block.entries);
  const marks = () => entries().flatMap((entry) => entry.marks);

  // ---- new lines ----

  // line: { container, time, text } or { note }
  function add(line) {
    waiting.push({ ...line, marks: [], node: null });
    if (!follows() && line.note === undefined) unseen++;
    if (waiting.length > WAITING) { waiting.splice(0, BLOCK); skipped += BLOCK; }
    schedule();
  }

  function schedule() { frame ||= requestAnimationFrame(flush); }

  function flush() {
    frame = 0;
    if (follows()) {
      append(waiting);
      waiting = [];
      unseen = 0;
      toBottom();
    } else if (!paused && count < MAX) append(waiting.splice(0, MAX - count));
    onChange();
  }

  function append(all) {
    if (skipped) { all = [{ note: `${skipped.toLocaleString('en')} lines came too fast and are not here.`, marks: [] }, ...all]; skipped = 0; }
    const list = all.slice(-MAX);
    let dropped = list.length < all.length;
    while (count + list.length > MAX) {
      const block = blocks.shift();
      block.node.remove();
      count -= block.entries.length;
      hits -= block.entries.reduce((sum, entry) => sum + entry.marks.length, 0);
      dropped = true;
    }
    if (dropped) older.hidden = false;
    for (let i = 0; i < list.length;) {
      let block = blocks.at(-1);
      if (!block || block.entries.length >= BLOCK) {
        block = { node: el('div', { class: 'log-block' }), entries: [] };
        blocks.push(block);
        sheet.append(block.node);
      }
      const part = list.slice(i, i + BLOCK - block.entries.length);
      part.forEach(drawLine);
      block.entries.push(...part);
      block.node.append(...part.map((entry) => entry.node));
      block.node.style.setProperty('--height', `${block.entries.length * LINE_HEIGHT}px`);
      i += part.length;
    }
    count += list.length;
    if (current && !current.isConnected) current = null;
  }

  function drawLine(entry) {
    if (entry.note !== undefined) {
      entry.node = el('div', { class: 'log-line log-note' }, entry.note);
      return;
    }
    const { text, time, container } = entry;
    entry.body = el('span', { class: 'log-text' });
    entry.node = el('div', { class: 'log-line' },
      time && el('span', { class: 'log-time', title: time }, `${clockTime(time)} `), container && el('span', { class: 'log-name' }, `[${container}] `), entry.body);
    drawText(entry);
    const size = text.length + 7 * (text.split('\t').length - 1) + (container ? container.length + 3 : 0) + 13;
    if (size > widest) { widest = size; sheet.style.setProperty('--widest', `${widest}ch`); }
  }

  function drawText(entry) {
    const found = Boolean(find && hits < MAX_HITS);
    entry.marks = [];
    entry.body.replaceChildren(...split(entry.text, found ? find : null).map(({ text, hit }) => {
      if (!hit) return text;
      const mark = el('mark', null, text);
      entry.marks.push(mark);
      return mark;
    }));
    hits += entry.marks.length;
    entry.node.classList.toggle('log-hit', entry.marks.length > 0 || Boolean(find && !found && entry.text.search(find) >= 0));
  }

  // ---- place ----

  const top = (element) => element.getBoundingClientRect().top - node.getBoundingClientRect().top;
  function toBottom() {
    node.scrollTop = node.scrollHeight;
    lastTop = node.scrollTop;
  }

  const isAtEnd = () => node.scrollHeight - node.scrollTop - node.clientHeight < 4;

  function firstVisible() {
    const view = node.getBoundingClientRect().top;
    const below = ({ node: element }) => element.getBoundingClientRect().bottom > view;
    const block = blocks.find(below);
    return block?.entries.find((entry) => below(entry) && entry.node.offsetHeight) || null;
  }
  function remember() {
    const entry = atEnd ? null : firstVisible();
    place = entry && { entry, top: top(entry.node) };
  }
  // After a change of the layout, the line that the reader looks at stands where it was.
  function restore() {
    if (atEnd) toBottom();
    else if (place?.entry.node.isConnected && place.entry.node.offsetHeight) node.scrollTop += top(place.entry.node) - place.top;
    lastTop = node.scrollTop;
    if (isAtEnd()) atEnd = true; // a short log has no other place
  }

  function onScroll() {
    const { scrollTop } = node;
    if (!node.clientHeight) return; // hidden
    const end = isAtEnd();
    if (end && !atEnd) {
      if (waiting.length > READ_ON && !paused && !selecting) readOn();
      else atEnd = true;
      schedule();
    } else if (!end && scrollTop < lastTop) {
      atEnd = false;
      schedule();
    }
    lastTop = node.scrollTop;
    remember();
  }

  // Many lines wait. The next ones come below, and the reader stays where he reads.
  function readOn() {
    remember();
    append(waiting.splice(0, READ_ON));
    unseen = Math.min(unseen, waiting.length + READ_ON);
    restore();
  }

  function onSelection() {
    const selection = getSelection();
    const now = !selection.isCollapsed && node.contains(selection.anchorNode);
    if (now === selecting) return;
    selecting = now;
    schedule();
  }
  document.addEventListener('selectionchange', onSelection);
  const sizes = new ResizeObserver(() => { if (node.clientHeight) restore(); });
  sizes.observe(node);

  // ---- find ----

  function setQuery(text) {
    query = text;
    find = finder(text);
    hits = 0;
    remember();
    // The newest first: with very many matches, the oldest ones get no mark.
    for (const entry of entries().reverse()) {
      if (entry.note === undefined && (find || entry.node.classList.contains('log-hit'))) drawText(entry);
    }
    current = null;
    restore();
    const all = marks(), start = firstVisible();
    const from = start ? all.find((mark) => start.node.compareDocumentPosition(mark) & (Node.DOCUMENT_POSITION_FOLLOWING | Node.DOCUMENT_POSITION_CONTAINED_BY)) : null;
    choose(from || all.at(-1));
    onChange();
  }

  function choose(mark) {
    current?.classList.remove('log-current');
    current = mark || null;
    if (!current) return;
    current.classList.add('log-current');
    const box = current.getBoundingClientRect(), view = node.getBoundingClientRect();
    if (box.top < view.top || box.bottom > view.bottom) node.scrollTop += box.top - view.top - view.height / 2;
    if (box.left < view.left || box.right > view.right) node.scrollLeft += box.left - view.left - view.width / 3;
    if (!isAtEnd()) atEnd = false; // else the next line takes the match away
    lastTop = node.scrollTop;
    remember();
  }

  // All lines come back around the match, because the reader wants to see what happened before it.
  function keepMatch() {
    const entry = current && entries().find((e) => e.marks.includes(current));
    if (!entry || top(entry.node) < 0 || top(entry.node) > node.clientHeight) return;
    atEnd = false;
    place = { entry, top: top(entry.node) };
  }

  function step(direction) {
    const all = marks();
    if (!all.length) return;
    const at = all.indexOf(current);
    choose(all[at < 0 ? all.length - 1 : (at + direction + all.length) % all.length]);
    onChange();
  }

  return {
    node, add, step, setQuery,
    clear() {
      blocks.forEach((block) => block.node.remove());
      blocks = []; waiting = [];
      count = unseen = widest = skipped = hits = 0;
      atEnd = true; current = place = null; older.hidden = true;
      onChange();
    },
    toEnd() { paused = false; atEnd = true; schedule(); },
    setPaused(value) { paused = value; schedule(); },
    // Wrap, time and "Only matches" are classes on the scroller. They change the layout, but not the place.
    setLook(name, on) {
      remember();
      if (name === 'log-only' && !on) keepMatch();
      node.classList.toggle(name, on);
      restore();
    },
    state: () => ({ count, unseen, atEnd, paused, waiting: waiting.length, hits, manyHits: hits >= MAX_HITS, position: current ? marks().indexOf(current) + 1 : 0 }),
    // { text, count } for the clipboard, with the full time if times are shown.
    copy({ onlyHits, time }) {
      const lines = entries().filter((e) => e.note === undefined && (!onlyHits || e.node.classList.contains('log-hit')));
      const text = lines.map((e) => `${time && e.time ? `${e.time} ` : ''}${e.container ? `[${e.container}] ` : ''}${e.text}\n`).join('');
      return { text, count: lines.length };
    },
    destroy() {
      cancelAnimationFrame(frame);
      document.removeEventListener('selectionchange', onSelection);
      sizes.disconnect();
      node.remove();
    },
  };
}
