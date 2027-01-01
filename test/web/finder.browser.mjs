// Opens bench.html in headless Chrome: the finder (Ctrl+K), its actions, and the frame around the views.
// Usage: node test/web/finder.browser.mjs OUTPUT_FOLDER. It has bench.html, made by "node build.mjs --bench --out DIR".
import { resolve } from 'node:path';
import { inChrome } from '../chrome.mjs';

const file = `file://${resolve(process.argv[2])}/bench.html`;

const passed = await inChrome(async ({ send, run, until, press, size, shot, check }) => {
  const is = async (name, expression, ms = 3000) => check(name, await until(expression, ms));
  const OPEN = 'document.querySelector("#finder[open]")', MENU = 'document.querySelector("#finder .pop-menu")', DIALOG = 'document.querySelector("#dialog[open]")';
  const ROWS = '[...document.querySelectorAll("#finder [role=option]")]', INPUT = 'document.querySelector(".finder-input")';
  const chosen = 'document.querySelector("#finder [aria-selected=true]")', route = 'bench.nav.get()';
  const open = async (hash) => {
    await send('Page.navigate', { url: 'about:blank' });
    await send('Page.navigate', { url: `${file}#${hash}` });
    if (!await until('window.bench?.store.status.phase === "live" && document.querySelector("#view").innerText.length')) throw new Error(`${hash} does not open`);
  };
  const ctrlK = async () => { for (const type of ['rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'k', code: 'KeyK', windowsVirtualKeyCode: 75, modifiers: 2 }); };
  const shiftEnter = async () => { for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Enter', windowsVirtualKeyCode: 13, modifiers: 8, ...(type === 'keyDown' && { text: '\r' }) }); };
  const find = async (text) => {
    await ctrlK();
    if (!await until(OPEN)) throw new Error('the finder does not open');
    await send('Input.insertText', { text });
    await until(`${INPUT}.value === ${JSON.stringify(text)}`);
  };
  const click = async (selector) => {
    const { x, y } = await run(`(() => { const r = document.querySelector('${selector}').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  };

  await size(1400, 850);
  await open('n=18&light&v=events');
  await click('.topbar-finder');
  await is('the button opens the finder, with problems first', `${OPEN} && document.activeElement === ${INPUT} && document.querySelector(".finder-head").textContent.startsWith("Needs help")`);
  await press('Escape');
  await is('Esc closes it, and the focus goes back', `!${OPEN} && document.activeElement.classList.contains("topbar-finder")`);

  await run('document.querySelector(".topbar-input").focus(); 0');
  await find('web');
  await is('Ctrl+K works from a field, and the exact name is first', `${chosen}?.querySelector(".finder-name").textContent === "web" && ${ROWS}.length > 2`);
  check('the first row is the chosen one for a screen reader', await run(`document.getElementById(${INPUT}.getAttribute("aria-activedescendant")) === ${chosen} && ${chosen} === ${ROWS}[0]`));
  await press('ArrowUp');
  await is('Up goes around to the last row', `${chosen} === ${ROWS}.at(-1)`);
  await press('ArrowDown', 'Enter');
  await is('Enter opens the details from any view', `!${OPEN} && ${route}.sel?.name === "web" && ${route}.sel.kind === "deployment" && ${route}.view === "events" && !document.getElementById("panel").hidden`);

  await find('restart web');
  await is('"restart web" puts the action first', `${chosen}?.querySelector(".finder-name").textContent === "Restart web"`);
  await shot('finder-restart');
  await press('Enter');
  await is('Enter opens its dialog, and nothing is changed yet', `!${OPEN} && ${DIALOG} && ${DIALOG}.innerText.includes("web") && bench.store.workloads.get("Deployment/shop/web").generation === 1`);
  await ctrlK();
  check('no finder over another dialog', !await run(`Boolean(${OPEN})`));
  await press('Escape');
  await until(`!${DIALOG}`);

  await find('web');
  await shiftEnter();
  await is('Shift and Enter opens the menu above the finder', `${MENU} && (() => { const r = ${MENU}.getBoundingClientRect(); return ${MENU}.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); })()`);
  await shot('finder-menu');
  check('it stands at its button', await run(`(() => { const m = ${MENU}.getBoundingClientRect(), b = document.querySelector("#finder .finder-actions[aria-expanded=true]").getBoundingClientRect(); return Math.abs(m.top - b.bottom) < 12 || Math.abs(b.top - m.bottom) < 12; })()`));
  await press('Escape');
  await is('Esc closes only the menu', `!${MENU} && ${OPEN} && document.activeElement === ${INPUT}`);
  await click('#finder [aria-selected=true] .finder-actions');
  await is('a click on Actions opens it too', MENU);
  await run('document.querySelector("#finder .pop-menu [data-key=restart]").click()');
  await is('an action closes the finder and opens the dialog', `!${OPEN} && ${DIALOG}`);
  await press('Escape');
  await until(`!${DIALOG}`);

  await find('nodes');
  await press('Enter');
  await is('a view opens', `${route}.view === "nodes"`);
  await find('zzzz');
  await is('nothing found has words', `!${ROWS}.length && document.querySelector(".finder-none").innerText.includes("zzzz")`);
  await press('Escape');
  await find('web');
  await run('bench.change("crash")');
  await is('new data keeps the chosen row', `${OPEN} && ${chosen}?.querySelector(".finder-name").textContent === "web"`);
  await run('bench.nav.go({ view: "pods" })');
  await is('it closes when the page goes somewhere else', `!${OPEN}`);

  // ---- 300 pods ----
  await open('n=300&light&v=events');
  await find('e');
  await is('at most 50 rows, and it says so', `${ROWS}.length === 50 && document.querySelector(".finder-count").textContent.startsWith("50 of ")`);
  await press('Escape');

  // ---- the frame ----
  await open('n=18&light&v=pods&ns=shop');
  await is('a chosen namespace has a way back to all', 'document.querySelector(".topbar-all").checkVisibility()');
  await click('.topbar-all');
  await is('one click shows all namespaces', `${route}.ns === "" && !document.querySelector(".topbar-all").checkVisibility()`);
  for (const width of [320, 390, 800, 1024, 1400]) {
    await size(width, 800);
    await is(`all views and buttons are inside the window at ${width}`, '[...document.querySelectorAll("#menu-items a, #topbar button")].filter((b) => b.checkVisibility()).every((b) => { const r = b.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.width > 30; })');
    await is(`"All namespaces" is whole at ${width}`, '(() => { const w = document.querySelector(".topbar-ns .topbar-words"); return w.scrollWidth <= w.clientWidth; })()');
    if (width < 800) check(`the words of the views do not touch at ${width}`, await run('(() => { const t = [...document.querySelectorAll("#menu-items .text")].map((n) => n.getBoundingClientRect()); return t.every((r, i) => !i || r.left - t[i - 1].right >= 1); })()'));
  }
  await size(390, 844);
  await find('web');
  await is('on a phone the finder is inside the window', '(() => { const r = document.getElementById("finder").getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; })()');
  await shot('finder-phone');
});
process.exit(passed ? 0 : 1);
