// Package D: the logs of 4.7. panel.js mounts it for one pod, given as { ns, name, container }.
// container is optional: the one to start with.
import { icon } from './icons.js';
import { createLines } from './log-lines.js';
import { clean, endText, isAfter, REASONS } from './log-text.js';
import { culprit, isOld } from './state.js';
import { copy, draw, el, toast } from './ui.js';

const ALL = '*';
const OPEN_MS = 120; // somebody who walks through the pods with the arrows opens no streams
const PATIENCE_MS = 300; // before the view says why it is empty
const NO_ANSWER_MS = 8000;
const HIDDEN_MS = 30_000; // a hidden tab keeps its stream this long
const LOST = 'Connection lost. Trying again.';
const BACK = 'Connected again. Lines may be missing.';
const FINAL = ['forbidden', 'outside', 'gone']; // no other line comes after these

function readChoice(name, start) {
  try { return (localStorage.getItem(name) ?? start) === 'on'; } catch { return start === 'on'; }
}
function saveChoice(name, on) {
  try { localStorage.setItem(name, on ? 'on' : 'off'); } catch { /* no storage: the choice lasts for this log */ }
}

export function mount(root, ctx, { ns, name, container: wanted }) {
  const { store, nav } = ctx, id = `${ns}/${name}`;
  let pod = store.pods.get(id);
  let chosen = wanted || '', previous = false;
  let stream = null; // { stop, connects, timers }
  let phase = store.status.phase, broken = false; // broken: the reader was told that the connection is lost
  let known = new Map(); // container -> what we saw of it: startedAt
  let ended = new Map(); // container -> why it sends no more lines: 'end' or a code
  let last = new Map(), wrote = new Set(); // container -> time of its newest line, and who wrote since the last start
  let repeats = new Map(); // container -> after a new connection, lines up to this time are known
  let told = new Map(); // container -> the note that stands below its last line. A new connection sends it again
  let reason = '', slow = false, patient = false; // for the text of an empty log
  let onlyHits = false, time = readChoice('logTime', 'off');
  let hiddenTimer = null;

  // ---- elements ----

  const lines = createLines(show);
  const select = el('select', { class: 'input log-select', 'aria-label': 'Container', title: 'Container', onchange: () => choose(select.value) });
  const single = el('span', { class: 'log-single' });
  const toggle = (text, title, onclick) => el('button', { class: 'log-toggle', role: 'switch', 'aria-checked': 'false', title, onclick }, text);
  const previousSwitch = toggle('Previous run', '', () => { previous = !previous; open(); });
  const wrapSwitch = toggle('Wrap', 'Break long lines', () => setWrap(wrapSwitch.ariaChecked !== 'true'));
  const timeSwitch = toggle('Time', 'Show the time of each line', () => setTime(!time));
  const onlySwitch = toggle('Only matches', 'Hide the lines without a match', () => setOnly(!onlyHits));
  onlySwitch.classList.add('log-matches');
  const iconButton = (iconName, title, onclick) => el('button', { class: 'button icon-only', title, 'aria-label': title, onclick }, draw(icon(iconName)));
  const pause = iconButton('pause', 'Pause', () => lines.setPaused(!lines.state().paused));
  const input = el('input', {
    class: 'log-input', type: 'text', placeholder: 'Find in this log', 'aria-label': 'Find in this log', spellcheck: 'false', autocomplete: 'off',
    oninput: () => lines.setQuery(input.value), onkeydown: onFindKey,
  });
  const found = el('span', { class: 'log-found muted small number', role: 'status' });
  const stepButton = (iconName, title, direction) => el('button', { class: 'log-step', title, 'aria-label': title, onclick: () => lines.step(direction) }, draw(icon(iconName)));
  const steps = [stepButton('up', 'Previous match (Shift+Enter)', -1), stepButton('down', 'Next match (Enter)', 1)];
  const message = el('div', { class: 'log-message' });
  const newest = el('button', { class: 'button log-newest', onclick: () => { lines.toEnd(); lines.node.focus({ preventScroll: true }); } });
  const box = el('div', { class: 'log' },
    el('div', { class: 'log-tools', role: 'toolbar', 'aria-label': 'Log' },
      el('div', { class: 'log-row' }, single, select, previousSwitch, el('span', { class: 'log-space' }), pause, iconButton('copy', 'Copy the lines', copyLines)),
      el('div', { class: 'log-row' },
        el('div', { class: 'log-find' }, draw(icon('search')), input, found, steps), onlySwitch, el('span', { class: 'log-pair' }, wrapSwitch, timeSwitch))),
    el('div', { class: 'log-body' }, lines.node, message, newest));
  root.append(box);

  // ---- choices ----

  function setWrap(on) {
    wrapSwitch.ariaChecked = String(on);
    saveChoice('logWrap', on);
    lines.setLook('log-wrap', on);
  }
  function setTime(on) {
    time = on;
    timeSwitch.ariaChecked = String(on);
    saveChoice('logTime', on);
    lines.setLook('log-times', on);
  }
  function setOnly(on) {
    onlyHits = on;
    onlySwitch.ariaChecked = String(on);
    lines.setLook('log-only', on);
    show();
  }
  function choose(container) {
    chosen = container;
    previous = false;
    open();
  }

  function onFindKey(event) {
    if (event.key === 'Enter') { event.preventDefault(); lines.step(event.shiftKey ? -1 : 1); }
    if (event.key !== 'Escape' || !input.value) return; // an empty input leaves Esc to the panel
    event.preventDefault();
    event.stopPropagation();
    if (onlyHits) setOnly(false); // first, so that the match keeps its place
    input.value = '';
    lines.setQuery('');
  }

  async function copyLines() {
    const { text, count } = lines.copy({ onlyHits, time });
    if (!count) toast('There are no lines to copy', 'warn');
    else if (await copy(text)) toast(`Copied ${count.toLocaleString('en')} ${count === 1 ? 'line' : 'lines'}`);
    else toast('Could not copy. Select the text and press Ctrl+C.', 'warn');
  }

  // ---- the stream ----

  const chosenContainers = () => (pod?.containers || []).filter((c) => chosen === ALL || c.name === chosen);
  const isMany = () => chosen === ALL;

  function stop() {
    stream?.timers.forEach(clearTimeout);
    stream?.stop?.();
    stream = null;
  }

  // keep: the same log again, after a restart or a break. Known lines stay and do not come twice.
  function open({ keep = false } = {}) {
    stop();
    if (!keep) {
      lines.clear();
      last = new Map(); wrote = new Set(); told = new Map();
      broken = false;
    }
    ended = new Map(); repeats = new Map(last);
    reason = ''; slow = patient = false;
    known = new Map(pod.containers.map((c) => [c.name, c.startedAt]));
    const mine = { stop: null, done: false, connects: 0, timers: [] };
    stream = mine;
    const later = (ms, fn) => mine.timers.push(setTimeout(() => { if (stream === mine) fn(); }, ms));
    later(OPEN_MS, () => {
      mine.stop = ctx.source()?.logs({ ns, pod: name, container: chosen, previous }, (data) => { if (stream === mine) receive(data, later); });
      if (mine.done) mine.stop?.();
    });
    later(PATIENCE_MS, () => { patient = true; show(); });
    later(NO_ANSWER_MS, () => { if (!mine.connects) { slow = true; show(); } });
    show();
  }

  function receive(data, later) {
    if (data.reset) {
      if (stream.connects++ || broken) {
        repeats = new Map(last);
        ended = new Map();
        lines.add({ note: BACK });
      }
      broken = false;
      patient = false;
      later(PATIENCE_MS, () => { patient = true; show(); });
      return;
    }
    const { container = '', code, note, end } = data;
    if (code === 'lost') return sayLost();
    const say = (text) => {
      if (told.get(container) === text) return;
      told.set(container, text);
      lines.add({ note: `${isMany() && container ? `[${container}] ` : ''}${text}` });
    };
    if (data.line !== undefined) addLine(data);
    if (end) {
      ended.set(container, 'end');
      say(endText(end.exitCode, { previous, empty: !wrote.has(container) }));
    } else if (code || note) {
      const text = REASONS[code] || note;
      if (code) ended.set(container, code);
      if (isMany() || lines.state().count || !code) say(text);
      else reason = text;
    }
    if (isFinished()) { stream.done = true; stream.stop?.(); }
    show();
  }

  // Two streams can tell it: the one of the log, and the one of the cluster.
  function sayLost() {
    if (broken || !stream || stream.done) return;
    broken = true;
    lines.add({ note: LOST });
    show();
  }

  // A finished log needs no stream, and a browser has only six for all tabs.
  function isFinished() {
    if (FINAL.includes(ended.get(''))) return true;
    const over = (c) => pod.phase === 'Succeeded' || pod.phase === 'Failed' || (c.init && c.state === 'terminated' && c.exitCode === 0 && c.restartPolicy !== 'Always');
    return chosenContainers().every((c) => FINAL.includes(ended.get(c.name)) || (ended.has(c.name) && (previous || over(c))));
  }

  function addLine({ container = '', time: at, line }) {
    const before = repeats.get(container);
    if (before && at) {
      if (!isAfter(at, before)) return;
      repeats.delete(container);
    }
    if (at) last.set(container, at);
    wrote.add(container);
    told.delete(container);
    lines.add({ container: isMany() ? container : '', time: at || '', text: clean(line) });
  }

  // ---- changes of the pod and of the connection ----

  function onStore(changed) {
    if (changed.has('status') && store.status.phase !== phase) {
      const was = isOld({ phase }), is = isOld(store.status);
      phase = store.status.phase;
      if (is && !was) sayLost();
      if (!is && broken) { broken = false; lines.add({ note: BACK }); }
    }
    if (!changed.has('pod')) return;
    const next = store.pods.get(id);
    if (!next) return show(); // gone: the last lines stay
    const first = !pod, another = pod && pod.uid !== next.uid;
    pod = next;
    drawChoices();
    if (first) return open();
    if (another) {
      lines.add({ note: 'A new pod with the same name started.' });
      previous = false;
      open({ keep: true });
    } else if (!previous) noticeStarts();
    show();
  }

  function noticeStarts() {
    let again = false;
    for (const { name: container, state, startedAt, restarts } of chosenContainers()) {
      if (state !== 'running' || known.get(container) === startedAt) continue;
      const wasThere = Boolean(known.get(container)) || ended.get(container) === 'end';
      known.set(container, startedAt);
      if (wasThere) lines.add({ note: `${isMany() ? `[${container}] ` : ''}The container started again. Restarts: ${restarts}.` });
      wrote.delete(container);
      told.delete(container);
      again ||= ended.has(container);
    }
    if (again) open({ keep: true });
  }

  function onVisibility() {
    clearTimeout(hiddenTimer);
    if (document.hidden) hiddenTimer = setTimeout(() => { if (stream && !stream.done) { stop(); broken = true; } }, HIDDEN_MS);
    else if (!stream && pod) open({ keep: true });
  }

  // ---- drawing ----

  const label = (c) => `${c.name}${c.init ? (c.restartPolicy === 'Always' ? ' (sidecar)' : ' (init)') : ''}`;
  function drawChoices() {
    const { containers } = pod;
    if (chosen !== ALL && !containers.some((c) => c.name === chosen)) chosen = (culprit(pod, ctx.now()) || containers.find((c) => !c.init) || containers[0]).name;
    const options = [...containers.map((c) => [c.name, label(c)]), ...(containers.length > 1 ? [[ALL, 'All containers']] : [])];
    // An open list closes when its options change, so change them only when needed.
    if (options.map(String).join() !== [...select.options].map((o) => String([o.value, o.text])).join()) {
      select.replaceChildren(...options.map(([value, text]) => el('option', { value }, text)));
    }
    select.value = chosen;
    select.hidden = containers.length < 2;
    single.hidden = !select.hidden;
    single.textContent = single.title = label(containers[0]);
  }

  function emptyText() {
    if (reason) return reason;
    if (broken) return LOST;
    if (!stream?.connects) return slow ? 'The log does not open. Too many tabs are open, or the program does not answer.' : patient ? 'Opening the log...' : '';
    if (!patient) return '';
    const containers = chosenContainers();
    if (containers.length && containers.every((c) => c.state === 'waiting')) return REASONS.notstarted;
    return isMany() ? 'The containers run, but they wrote nothing yet.' : 'The container runs, but it wrote nothing yet.';
  }

  function show() {
    const { count, unseen, atEnd, paused, waiting, hits, manyHits, position } = lines.state();
    const restarted = chosenContainers().some((c) => c.restarts > 0);
    previousSwitch.disabled = !restarted && !previous;
    previousSwitch.title = restarted ? 'The output before the last restart' : 'This container has not restarted';
    previousSwitch.ariaChecked = String(previous);

    if (pause.ariaPressed !== String(paused)) {
      pause.ariaPressed = String(paused);
      pause.title = pause.ariaLabel = paused ? 'Continue' : 'Pause';
      pause.replaceChildren(draw(icon(paused ? 'play' : 'pause')));
    }
    const query = input.value;
    found.textContent = !query ? '' : !hits ? 'No match' : `${position ? `${position} of ` : ''}${hits.toLocaleString('en')}${manyHits ? '+' : ''}${position ? '' : ' found'}`;
    steps.forEach((button) => { button.hidden = !query; button.disabled = !hits; });

    const nothing = onlyHits && query && !hits && count > 0;
    const text = count || waiting ? (nothing ? `No line has "${query}".` : '') : emptyText();
    if (message.dataset.text !== text) {
      message.dataset.text = text;
      message.replaceChildren(el('p', null, text), ...(text === REASONS.notstarted ? [el('a', { class: 'button', href: nav.href({ tab: 'summary' }) }, 'Open Summary')] : []));
    }
    message.hidden = !text;

    newest.hidden = atEnd && !paused;
    const arrived = `${unseen.toLocaleString('en')} new ${unseen === 1 ? 'line' : 'lines'}`;
    const news = paused ? `Paused${unseen ? `, ${arrived}` : ''}` : unseen ? arrived : 'Newest line';
    if (newest.dataset.text !== news) {
      newest.dataset.text = news;
      newest.replaceChildren(draw(icon(paused ? 'play' : 'down')), news);
    }
  }

  setWrap(readChoice('logWrap', 'on'));
  setTime(time);
  const offStore = store.on(onStore);
  document.addEventListener('visibilitychange', onVisibility);
  if (pod) { drawChoices(); open(); } else { reason = REASONS.gone; show(); }

  return {
    // The panel asks for a container of its Summary.
    choose(container) { if (container !== chosen && pod) { drawChoices(); chosen = container; select.value = container; previous = false; open(); } },
    destroy() {
      stop();
      offStore();
      clearTimeout(hiddenTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      lines.destroy();
      box.remove();
    },
  };
}
