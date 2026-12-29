// Package D: the detail panel of 4.6. It hides its root itself, so that it can close with a move.
// data-wide on the root makes it fill the view (Expand).
import { writeLock } from './action-dialog.js';
import { figure } from './figure.js';
import { createReader, HISTORY_KINDS, historyTab } from './history.js';
import { icon } from './icons.js';
import { kindIcon } from './kind-icons.js';
import * as logView from './log-view.js';
import { motionState } from './motion.js';
import { actionsOf, eventCount, eventsTab, logHint, summaryTab } from './panel-views.js';
import { dataTime, patchChildren } from './patch.js';
import { progress } from './progress.js';
import { find, isOld, podsOf, podState, workloadOf } from './state.js';
import { copy, draw, el, toast } from './ui.js';

const KINDS = { pod: 'Pod', deployment: 'Deployment', statefulset: 'StatefulSet', daemonset: 'DaemonSet', job: 'Job', cronjob: 'CronJob', service: 'Service', node: 'Node' };
const TICK_MS = 1000; // ages, and the line of a running change

export function mount(root, ctx) {
  const { store, nav } = ctx;
  let sel = null, object = null, tab = ''; // object: the last data, also after it is gone
  let log = null; // { id, view }
  let opener = null, enterAt = -Infinity; // the row or box that gets the focus back
  let closing = null;
  const history = createReader(() => update());

  // ---- elements ----

  const button = (name, title, onclick) => el('button', { class: 'button icon-only quiet', title, 'aria-label': title, onclick }, draw(icon(name)));
  const drawing = el('div', { class: 'panel-drawing' });
  const title = el('h2', { class: 'panel-title', tabindex: '-1' });
  const where = el('p', { class: 'muted' });
  const expand = button('expand', 'Expand', () => setWide(!root.hasAttribute('data-wide')));
  expand.classList.add('panel-expand');
  const head = el('header', { class: 'panel-head' }, drawing, el('div', { class: 'panel-names' }, title, where),
    el('div', { class: 'panel-buttons' }, button('copy', 'Copy name', copyName), expand, button('close', 'Close', close)));
  const tabs = el('div', { class: 'panel-tabs', role: 'tablist', 'aria-label': 'Details', onkeydown: onTabKey });
  const notes = el('div', { class: 'panel-notes', role: 'status' });
  const content = el('div', { class: 'panel-content', role: 'tabpanel', id: 'panel-content', tabindex: '0' });
  const logBox = el('div', { class: 'panel-log', role: 'tabpanel', id: 'panel-log', 'aria-label': 'Logs' });
  const foot = el('footer', { class: 'panel-foot' });
  root.replaceChildren(head, tabs, notes, content, logBox, foot);
  setWide(false);

  function setWide(on) {
    root.toggleAttribute('data-wide', on);
    expand.title = expand.ariaLabel = on ? 'Make smaller' : 'Expand';
    expand.setAttribute('aria-pressed', String(on));
  }

  async function copyName() {
    const done = await copy(sel.name);
    toast(done ? 'Copied the name' : 'Could not copy. Select the name instead.', done ? 'fine' : 'warn');
  }

  // ---- open and close ----

  function move(frames, options) {
    return motionState() === 'on' ? root.animate(frames, options) : null;
  }

  function onRoute() {
    const route = nav.get(), next = route.sel && KINDS[route.sel.kind] ? route.sel : null;
    if (!next) { hide(); return; }
    const other = !sel || sel.kind !== next.kind || sel.ns !== next.ns || sel.name !== next.name;
    const wasInside = root.contains(document.activeElement);
    const byKey = performance.now() - enterAt < 1000 && !wasInside;
    if (byKey) opener = document.activeElement;
    else if (!sel) opener = null;
    if (!sel) show();
    sel = next;
    if (other) { object = null; content.scrollTop = 0; closeLog(); }
    if (route.tab !== tab) content.scrollTop = 0;
    update();
    if (byKey || (wasInside && other)) title.focus({ preventScroll: true });
  }

  function show() {
    closing?.cancel();
    closing = null;
    if (!root.hidden) return;
    root.hidden = false;
    move([{ opacity: 0, transform: 'translateX(24px)' }, { opacity: 1, transform: 'none' }], { duration: 200, easing: 'ease-out' });
  }

  function hide() {
    if (!sel) return;
    const inside = root.contains(document.activeElement);
    sel = object = null;
    history.stop();
    closeLog();
    if (inside) (opener?.isConnected ? opener : document.querySelector('.lists-open[tabindex="0"]') || document.getElementById('view')).focus({ preventScroll: true });
    opener = null;
    const done = () => { closing = null; root.hidden = true; setWide(false); };
    closing = move([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateX(24px)' }], { duration: 140, easing: 'ease-in' });
    if (closing) closing.onfinish = done; else done();
  }

  function close() { nav.go({ sel: null }); }

  function onPointer() { enterAt = -Infinity; }

  function onKey(event) {
    enterAt = event.key === 'Enter' ? performance.now() : -Infinity;
    if (event.key !== 'Escape' || event.defaultPrevented || !sel || document.querySelector('dialog[open]')) return;
    const { activeElement } = document;
    if (activeElement?.matches('input, select, textarea') && !root.contains(activeElement)) return; // the search has its own Esc
    event.preventDefault();
    close();
  }

  // ---- drawing ----

  const kindEntries = () => Object.entries(store.status.kinds)
    .filter(([key]) => key === (KINDS[sel.kind] === 'Pod' || sel.kind === 'service' || sel.kind === 'node' ? sel.kind : `workload/${KINDS[sel.kind]}`)).map(([, entry]) => entry);

  function update() {
    if (!sel) return;
    const kind = KINDS[sel.kind], live = find(sel, store), route = nav.get(), wasInside = root.contains(document.activeElement);
    object = live || object;
    const env = { store, nav, now: dataTime(ctx), old: isOld(store.status), showLog, openAction: ctx.openAction, refresh };
    drawHead(kind, env);
    const names = [['summary', 'Summary'], ...(kind === 'Pod' ? [['logs', 'Logs']] : []), ...(HISTORY_KINDS.includes(kind) ? [['history', 'History']] : []), ['events', 'Events', object && eventCount(kind, object, store)]];
    tab = names.some(([name]) => name === route.tab) ? route.tab : 'summary';
    drawTabs(names);
    drawNotes(kind, live, env);
    const isLog = tab === 'logs' && Boolean(object);
    content.hidden = isLog;
    logBox.hidden = !isLog;
    if (isLog) openLog();
    else patchChildren(content, object ? tabOf(kind, live, env) : missing(kind));
    if (tab !== 'history' || !object) history.stop();
    drawActions(kind, live);
    if (wasInside && document.activeElement === document.body) tabs.querySelector('[aria-selected=true]').focus({ preventScroll: true }); // its place is hidden now
  }

  function tabOf(kind, live, env) {
    if (tab === 'events') return eventsTab(kind, object, env);
    if (tab !== 'history') return summaryTab(kind, object, env);
    return historyTab(object, history.look(ctx.source(), object, Boolean(live)), { ...env, gone: !live, locked: writeLock(ctx) !== 'open', readAgain: history.again });
  }

  // After a step: the next one is open, and has the focus.
  function refresh() {
    update();
    if (!content.hidden && root.contains(document.activeElement)) content.querySelector('.panel-now .button')?.focus({ preventScroll: true });
  }

  function drawHead(kind, { now }) {
    const picture = kind !== 'Pod' ? kindIcon(kind, 40) : object && figure(podState(object, now, store), 64);
    patchChildren(drawing, [picture && draw(picture)]);
    if (title.textContent !== sel.name) title.textContent = sel.name;
    const text = `${kind}${sel.ns ? ` in ${sel.ns}` : ''}`;
    if (where.textContent !== text) where.textContent = text;
  }

  function drawTabs(names) {
    patchChildren(tabs, names.map(([name, text, count]) => el('button', {
      class: 'panel-tab', role: 'tab', 'data-key': name, 'aria-selected': String(name === tab), 'aria-controls': name === 'logs' ? 'panel-log' : 'panel-content',
      tabindex: name === tab ? '0' : '-1', onclick: () => nav.go({ tab: name }),
    }, text, count > 0 && el('span', { class: 'panel-count number' }, String(count)))));
  }

  function onTabKey(event) {
    const all = [...tabs.children], step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = all[(all.indexOf(document.activeElement) + step + all.length) % all.length];
    next.click();
    next.focus();
  }

  // What stands above the content on each tab: a running change, and an object that is gone.
  function drawNotes(kind, live, env) {
    const { now } = env;
    const running = object && progress(object.id, store, now);
    const gone = object && !live && !isOld(store.status);
    const own = gone && kind === 'Pod' ? workloadOf(object, store) : null;
    patchChildren(notes, [
      tab === 'logs' && live && kind === 'Pod' && logHint(live, env),
      running && el('p', { class: 'panel-note', 'data-key': 'progress' }, el('span', { class: `tone-${running.tone}` }, running.text)),
      gone && el('p', { class: 'panel-note', 'data-key': 'gone' }, el('strong', null, `This ${kind === 'Pod' ? 'pod' : kind} is gone.`), ' You see its last data. ',
        own && own.kind !== 'Pod' && podsOf(own.id, store).length > 0 && el('a', { href: nav.href({ view: 'pods', ns: object.ns, q: own.name, filter: '', sel: null }) }, `Show the pods of ${own.name}`)),
    ]);
  }

  // Nothing was ever read about it.
  function missing(kind) {
    const [entry] = kindEntries(), what = kind === 'Pod' ? 'pod' : kind;
    if (entry.error?.code === 'forbidden') return [el('p', { class: 'panel-empty', 'data-key': 'no' }, `You may not read this ${what}.`)];
    if (entry.error) return [el('p', { class: 'panel-empty', 'data-key': 'no' }, `This ${what} could not be read. ${entry.error.text}`)];
    if (entry.synced) return [el('p', { class: 'panel-empty', 'data-key': 'no' }, `This ${what} does not exist. It may be gone, or the name in the address is wrong.`)];
    return [el('div', { class: 'panel-gray', 'data-key': 'gray', role: 'img', 'aria-label': 'Reading' }, Array.from({ length: 5 }, () => el('div', { class: 'gray-row' })))];
  }

  function drawActions(kind, live) {
    const actions = object ? actionsOf(kind, object) : [];
    const off = !live ? 'It is gone.' : isOld(store.status) ? 'This is old data. Changes are off.' : '';
    const lock = writeLock(ctx), locked = lock !== 'open';
    const reason = off || actions.find((a) => a.reason)?.reason || '';
    foot.hidden = !actions.length;
    patchChildren(foot, [...actions.map(({ text, reason: why, action }) => el('button', {
      class: 'button quiet', 'data-key': `${action.verb} ${sel.ns}/${sel.name}`, disabled: Boolean(off || why), 'aria-describedby': reason && 'panel-reason',
      title: locked && (lock === 'nokey' ? 'Read-only in this tab' : 'This cluster is read-only here'), onclick: () => act(action.verb),
    }, locked && draw(icon('lock')), text)), reason && el('p', { class: 'muted small', id: 'panel-reason', 'data-key': 'reason' }, reason)]);
  }

  // The button can be older than the data, so the action is made when it is clicked.
  function act(verb) {
    const found = object && actionsOf(KINDS[sel.kind], object).find(({ action }) => action.verb === verb);
    if (found) ctx.openAction(found.action);
  }

  // ---- log ----

  // It stays while the panel shows this pod, so another tab does not lose the place in the log.
  function openLog(container) {
    const id = `${sel.ns}/${sel.name}`;
    if (log?.id === id) return;
    closeLog();
    log = { id, view: logView.mount(logBox, ctx, { ns: sel.ns, name: sel.name, container }) };
  }
  function closeLog() {
    log?.view.destroy();
    log = null;
  }
  function showLog(container) {
    openLog(container);
    log.view.choose(container);
    nav.go({ tab: 'logs' });
  }

  const offStore = store.on(update), offNav = nav.on(onRoute);
  const ticker = setInterval(update, TICK_MS);
  document.addEventListener('keydown', onKey);
  document.addEventListener('pointerdown', onPointer, true);
  onRoute();

  return {
    destroy() {
      offStore(); offNav(); clearInterval(ticker);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer, true);
      closing?.cancel();
      history.stop();
      closeLog();
      setWide(false);
      root.replaceChildren();
      root.hidden = true;
    },
  };
}
