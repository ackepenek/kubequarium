// Opens bench.html in headless Chrome: the menu of a box, by mouse, tap and keyboard.
// Usage: node test/web/menu.browser.mjs OUTPUT_FOLDER. It has bench.html, made by "node build.mjs --bench --out DIR".
import { resolve } from 'node:path';
import { inChrome, wait } from '../chrome.mjs';

const file = `file://${resolve(process.argv[2])}/bench.html`;

const passed = await inChrome(async ({ send, run, until, press, size, shot, check }) => {
  const is = async (name, expression, ms = 3000) => check(name, await until(expression, ms));
  const MENU = 'document.querySelector(".pop-menu")', ITEMS = '[...document.querySelectorAll(".pop-menu [role=menuitem]")]', DIALOG = 'document.getElementById("dialog")';
  const box = (name) => `[...document.querySelectorAll('#view .boxes-pod:not([aria-hidden])')].find((b) => b.getAttribute('aria-label').startsWith('${name}'))`;
  const item = (id) => `document.querySelector('.pop-menu [data-key=${id}]')`;
  const sel = '(bench.nav.get().sel ? [bench.nav.get().sel.kind, bench.nav.get().sel.name, bench.nav.get().tab].join(" ") : "")';
  const back = (name) => `!${MENU} && document.activeElement === ${box(name)}`;

  const open = async (hash, ready = 'document.querySelector("#view .boxes-pod")') => {
    await send('Page.navigate', { url: 'about:blank' });
    await send('Page.navigate', { url: `${file}#${hash}` });
    if (!await until(`window.bench?.store.status.phase === 'live' && ${ready}`)) throw new Error(`${hash} does not open`);
    await wait(700);
  };
  const middle = async (expression) => {
    await run(`${expression}.scrollIntoView({ block: 'nearest' })`);
    await wait(60);
    // The page changes with a frame, for example when the panel closes. A busy computer may need long for one.
    await run('window.drawn = false; requestAnimationFrame(() => requestAnimationFrame(() => { window.drawn = true; })); void 0');
    await until('window.drawn');
    return run(`(({ left, top, width, height }) => ({ x: left + width / 2, y: top + height / 2 }))(${expression}.getBoundingClientRect())`);
  };
  const mouse = async ({ x, y }, { button = 'left', times = 1 } = {}) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    for (let clickCount = 1; clickCount <= times; clickCount++) for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button, clickCount });
  };
  const click = async (expression, options) => mouse(await middle(expression), options);
  const tap = async (expression, times = 1) => {
    const at = await middle(expression);
    for (let i = 0; i < times; i++) for (const type of ['touchStart', 'touchEnd']) await send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchStart' ? [at] : [] });
  };
  const slow = () => wait(600); // the next click is not a double click
  const inWindow = `(({ left, top, right, bottom }) => left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight)(${MENU}.getBoundingClientRect())`;

  // Pods that stay the same: one of a Deployment, and its neighbour in the row
  await size(1280, 900);
  await open('n=18&light');
  const [one, two] = await run(`(() => {
    const drawn = [...document.querySelectorAll('#view .boxes-pod')].map((b) => b.getAttribute('aria-label').split(',')[0]);
    const own = [...bench.store.pods.values()].filter((p) => p.ownerKind === 'Deployment' && p.ready && drawn.includes(p.name));
    const first = own.find((p) => own.some((q) => q !== p && q.owner === p.owner));
    return [first.name, own.find((q) => q !== first && q.owner === first.owner).name];
  })()`);

  async function byMouse() {
    await click(box(one));
    await is('a click opens the menu, not the details', `${MENU} && ${sel} === ''`);
    check('it has the name, the state and the items', await run(`${MENU}.querySelector('.pop-menu-title').innerText.includes('${one}') && ${ITEMS}.map((i) => i.dataset.key).join() === 'details,logs,history,delete'`));
    await wait(500);
    check('no tooltip, and the box stands forward', await run(`!document.querySelector('.boxes-tip') && ${box(one)}.getAttribute('aria-expanded') === 'true' && getComputedStyle(${box(one)}).scale !== 'none'`));
    check('it does not cover its box', await run(`(m => { const b = ${box(one)}.getBoundingClientRect(); return m.top >= b.bottom - 4 || m.bottom <= b.top + 4; })(${MENU}.getBoundingClientRect())`));
    await shot('menu-box');
    await click(box(two));
    await is('a click on another box moves the menu there', `document.querySelectorAll('.pop-menu').length === 1 && ${MENU}.innerText.includes('${two}') && ${box(one)}.getAttribute('aria-expanded') === 'false'`);
    await slow();
    await click(box(two));
    await is('a second slow click closes it', `!${MENU} && ${sel} === ''`);
    await slow();
    await click(box(one), { button: 'right' });
    await is('the right button opens it too', MENU);
    await mouse({ x: 700, y: 5 });
    await is('a click outside closes it', `!${MENU}`);

    await slow();
    await click(box(one));
    await wait(400);
    await until(item('logs')); // a busy computer needs longer
    await click(item('logs'));
    await is('"Logs" opens the logs', `!${MENU} && ${sel} === 'pod ${one} logs'`);
    await slow();
    await click(box(two), { times: 2 });
    await is('a double click opens the details at once, without a menu', `!${MENU} && ${sel}.startsWith('pod ${two}')`);
    await run('bench.nav.go({ sel: null })');
    await slow();
    await click(box(one));
    await wait(400);
    await until(item('history')); // a busy computer needs longer
    await click(item('history'));
    await is('"History" opens the history of the workload', `/^deployment .* history$/.test(${sel})`);
    await run('bench.nav.go({ sel: null })');
    await slow();
    await click(box(one));
    await wait(400);
    await until(item('delete')); // a busy computer needs longer
    await click(item('delete'));
    await is('"Delete pod" only asks', `${DIALOG}.open && ${DIALOG}.innerText.includes('Delete pod ${one}?') && bench.store.pods.get([...bench.store.pods.values()].find((p) => p.name === '${one}').id).phase !== 'Terminating'`);
    await press('Escape');
    await is('after the dialog the focus is on the box', `!${DIALOG}.open && ${back(one)}`);
  }

  async function byKeys() {
    await open('n=18&light');
    await run(`${box(one)}.focus()`);
    await press('m');
    await is('m opens the menu, with the focus on its first item', `${MENU} && document.activeElement === ${ITEMS}[0]`);
    await press('ArrowUp');
    check('the arrows go around', await run(`document.activeElement === ${ITEMS}.at(-1)`));
    await press('ArrowDown', 'ArrowDown');
    check('and down', await run(`document.activeElement === ${ITEMS}[1]`));
    await press('End');
    check('End goes to the last one', await run(`document.activeElement === ${ITEMS}.at(-1)`));
    await press('Home');
    check('Home goes to the first one', await run(`document.activeElement === ${ITEMS}[0]`));
    await press('p');
    check('letters do nothing in the menu', await run(`${MENU} && bench.nav.get().view === 'overview'`));
    await press('Tab');
    await is('Tab closes it, and the focus goes back', back(one));

    await press('Enter');
    await is('Enter opens the details at once', `!${MENU} && ${sel} === 'pod ${one} summary'`);
    await run(`${box(two)}.focus()`);
    await press('m');
    await is('the menu opens next to the panel', MENU);
    await press('Escape');
    await is('Esc closes only the menu', `${back(two)} && ${sel} !== ''`);
    await press('m', 'ArrowDown', 'Enter');
    await is('Enter runs the item, and the panel has the focus', `${sel} === 'pod ${two} logs' && document.activeElement.classList.contains('panel-title')`);
    await press('Escape');
    await is('closing the panel gives the focus back to the box', back(two));

    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ContextMenu', code: 'ContextMenu', windowsVirtualKeyCode: 93 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ContextMenu', code: 'ContextMenu', windowsVirtualKeyCode: 93 });
    await is('the menu key opens it', MENU);
    await press('Escape', '/', 'm');
    check('m in the search is a letter', await run(`!${MENU} && document.activeElement.matches('input') && document.activeElement.value === 'm'`));
  }

  async function byTouch() {
    await size(390, 800);
    await send('Emulation.setTouchEmulationEnabled', { enabled: true });
    await open('n=18&light');
    await tap(box(one));
    await is('a tap opens the menu', `${MENU} && ${sel} === ''`);
    await slow();
    await tap(item('details'));
    await is('a tap on "Details" opens them', `!${MENU} && ${sel} === 'pod ${one} summary'`);
    await run('bench.nav.go({ sel: null })');
    await slow();
    await tap(box(one), 2);
    await wait(500);
    await is('a double tap opens the details, without a menu', `!${MENU} && ${sel} === 'pod ${one} summary'`);
    await send('Emulation.setTouchEmulationEnabled', { enabled: false });
  }

  // `change` is a change of the pod, or "gone"
  const setPod = (name, change) => run(`{ const pod = [...bench.store.pods.values()].find((p) => p.name === '${name}');
    bench.store.apply(${change === 'gone' ? "{ kind: 'pod', type: 'DELETED', object: pod }" : `{ kind: 'pod', type: 'SET', object: { ...pod, ...${JSON.stringify(change)} } }`}); }`);

  async function withData() {
    await size(1280, 900);
    await open('n=18&light');
    await run(`${box(one)}.focus()`);
    await press('m', 'End');
    await setPod(one, { phase: 'Terminating' });
    await is('a new state comes into the open menu: the reason, and the focus stays', `${item('delete')}.getAttribute('aria-disabled') === 'true' && ${item('delete')}.innerText.includes('It is already leaving.') && document.activeElement === ${item('delete')}`);
    await press('Enter');
    check('an item with a reason does nothing', await run(`${MENU} && !${DIALOG}.open`));
    await press('Escape');
    await run(`${box(two)}.focus()`);
    await press('m');
    await is('the menu is open', MENU);
    await setPod(two, { uid: 'another-one' });
    await is('a new pod with the same name does not take the menu', `!${MENU}`);
    await wait(500);
    await run(`${box(two)}.focus()`);
    await press('m');
    await setPod(two, 'gone');
    await is('the menu closes when the pod goes away', `!${MENU}`);
    await is('and the focus is not lost', 'document.activeElement !== document.body');

    await open('n=300&v=nodes&light', 'document.querySelector(".nodes-deck .boxes-pod")');
    await click('document.querySelector(".nodes-deck .boxes-pod")');
    await is('the ships have the menu too', MENU);
    await press('Escape');
    await run('document.querySelector(".nodes-open").focus()');
    await press('m');
    await is('a ship has the menu of its node', `${MENU} && ${ITEMS}[0].dataset.key === 'details' && ${MENU}.querySelector('.pop-menu-title').innerText === document.querySelector('.nodes-open').textContent`);
    await press('Escape');
    await slow();
    await click('document.querySelector(".nodes-deck .boxes-pod")');
    await is('and the box opens its own again', `${MENU} && ${item('logs')}`);
    await run('document.getElementById("view").scrollBy(0, 40)');
    await is('a scroll closes it', `!${MENU}`);
    await slow();
    await click('document.querySelector(".nodes-deck .boxes-pod")');
    await is('it opens again', MENU);
    await run('bench.nav.go({ view: "pods" })');
    await is('another view closes it', `!${MENU} && document.activeElement !== document.body`);

    await open('n=18&light&readonly');
    await run(`${box(one)}.focus()`);
    await press('m', 'End');
    await is('read-only: a lock on the item', `${item('delete')}.querySelector('.pop-menu-lock')`);
    await shot('menu-readonly');
    await press('Enter');
    await is('and it still opens the dialog', `${DIALOG}.open && ${DIALOG}.innerText.includes('read-only')`);
    await press('Escape');

    await open('n=18&light');
    await run(`${box(one)}.focus()`);
    await press('m', 'End');
    await run('bench.store.apply({ kind: "link", type: "DOWN" })');
    await is('old data turns the change off', `${item('delete')}.innerText.includes('This is old data. Changes are off.')`);
    await run('bench.nav.go({ context: "fixture-readonly", sel: null })');
    await is('another cluster closes the menu', `!${MENU}`);
  }

  // The page changes under an open menu
  async function withMoves() {
    await size(1280, 900);
    await open('n=18&light');
    check('a box tells the key of its menu, and not that Enter opens one', await run(`!${box(one)}.hasAttribute('aria-haspopup') && ${box(one)}.getAttribute('aria-keyshortcuts') === 'M'`));
    const fast = (name, detail) => run(`${box(name)}.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: ${detail} })); undefined`);
    for (const [name, detail] of [[one, 1], [one, 2], [two, 3]]) await fast(name, detail);
    check('the third fast click on another box does nothing', await run(`!${MENU} && ${sel} === 'pod ${one} summary'`));

    const own = `[...bench.store.pods.values()].filter((p) => p.ownerKind === 'Deployment' && p.owner === [...bench.store.pods.values()].find((q) => q.name === '${one}').owner)`;
    const names = `[...document.querySelectorAll('#view .boxes-pod:not([aria-hidden])')].map((b) => b.getAttribute('aria-label').split(',')[0])`;
    await open('n=18&light');
    const [first, last] = await run(`(() => { const all = ${own}.map((p) => p.name), drawn = ${names}.filter((n) => all.includes(n)); return [drawn[0], drawn.at(-1)]; })()`);
    await run(`${box(last)}.focus()`);
    await press('m');
    await setPod(last, { restarts: 1 });
    await wait(600);
    check('a change of the pod itself does not close the menu', await run(`Boolean(${MENU})`));
    await setPod(first, 'gone');
    await is('the menu closes when its box moves away', back(last), 5000);

    await open('n=18&light');
    await run(`${box(one)}.focus()`);
    await press('m');
    await run(`{ const pod = ${own}[0]; for (let i = 0; i < 60; i++) bench.store.apply({ kind: 'pod', type: 'SET', object: { ...pod, id: pod.ns + '/fresh-' + i, uid: 'fresh-' + i, name: 'fresh-' + i, ready: false, phase: 'Pending', created: new Date().toISOString() } }); }`);
    await is('many new pods come', `${names}.some((n) => n.startsWith('fresh-'))`);
    await wait(600);
    check('and the box with the menu keeps its place', await run(`Boolean(${MENU} && ${box(one)})`));

    await open('n=18&light');
    await run(`for (const pod of ${own}) if (pod.name !== '${one}') bench.store.apply({ kind: 'pod', type: 'DELETED', object: pod })`);
    await wait(2500);
    await run(`${box(one)}.focus()`);
    await press('m');
    await is('the last box of a row has its menu', MENU);
    await setPod(one, 'gone');
    await is('its pod goes, and the view has the focus', `!${MENU} && document.activeElement.id === 'view'`);
    await wait(2500);
    check('also when the box is out of the page', await run('document.activeElement.id === "view"'));

    for (const [width, height] of [[320, 640], [390, 500], [320, 330]]) {
      await size(width, height);
      await open('n=18&light');
      await run(`[...document.querySelectorAll('#view .boxes-pod:not([aria-hidden])')].sort((a, b) => b.getBoundingClientRect().left - a.getBoundingClientRect().left)[0].focus()`);
      await press('m');
      await wait(200);
      const before = await run(`${MENU}.offsetWidth`);
      await run('bench.store.apply({ kind: "link", type: "DOWN" })');
      await is(`old data at ${width} x ${height}`, `${MENU} && ${item('delete')}.innerText.includes('This is old data')`);
      await wait(600);
      // The menu moves to the left with the next frame. A busy computer may need long for one.
      await is('the menu got wider, and is still inside the window', `${MENU} && ${MENU}.offsetWidth > ${before} && ${inWindow}`);
      await run(`${MENU}.scrollTo(0, 9999)`);
      check('its end can be reached', await run(`${item('delete')}.getBoundingClientRect().bottom <= ${MENU}.getBoundingClientRect().bottom`));
    }
  }

  async function looks() {
    for (const [width, height, theme] of [[320, 640, 'light'], [390, 500, 'dark'], [1280, 800, 'dark']]) {
      await size(width, height);
      await open(`n=18&${theme}`);
      const all = await run('[...document.querySelectorAll("#view .boxes-pod:not([aria-hidden])")].length');
      let fits = true;
      for (let i = 0; i < all; i += 3) {
        await run(`(b => { b.scrollIntoView({ block: '${i % 2 ? 'end' : 'start'}' }); b.focus(); })([...document.querySelectorAll("#view .boxes-pod:not([aria-hidden])")][${i}])`);
        await wait(40);
        await press('m');
        await wait(200);
        fits &&= await run(`Boolean(${MENU}) && ${inWindow}`);
        if (i === 0) await shot(`menu-${width}-${theme}`);
        await press('Escape');
      }
      check(`the menu is inside the window at ${width} x ${height}`, fits);
    }
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await open('n=18&light');
    await run(`${box(one)}.focus()`);
    await press('m');
    check('with motion off it is just there', await run(`${MENU} && !${MENU}.getAnimations({ subtree: true }).length && !${box(one)}.getAnimations().length`));
  }

  for (const part of [byMouse, byKeys, byTouch, withData, withMoves, looks]) await part();
});
process.exit(passed ? 0 : 1);
