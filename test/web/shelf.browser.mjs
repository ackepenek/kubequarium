// Opens bench.html in headless Chrome: the button on a shelf with its menu, and the gull that points to a problem.
// Usage: node test/web/shelf.browser.mjs OUTPUT_FOLDER. It has bench.html, made by "node build.mjs --bench --out DIR".
import { resolve } from 'node:path';
import { inChrome, wait } from '../chrome.mjs';

const file = `file://${resolve(process.argv[2])}/bench.html`;

const passed = await inChrome(async ({ send, run, until, press, size, shot, check }) => {
  const sees = async (name, expression, ms) => check(name, await until(expression, ms));
  const same = async (name, expression) => check(name, await run(expression));
  const live = async (hash) => {
    await send('Page.navigate', { url: 'about:blank' });
    await send('Page.navigate', { url: `${file}#${hash}` });
    if (!await until('window.bench?.store.status.phase === "live" && document.querySelector(".overview-place")')) throw new Error(`the page did not open: ${hash}`);
    await run(`window.place = (name) => [...document.querySelectorAll('.overview-place')].find((p) => p.querySelector('.overview-open').textContent === name);
      window.dots = (name) => place(name)?.querySelector('.overview-actions');
      window.menu = () => document.querySelector('[role=menu]');
      window.items = () => [...menu().querySelectorAll('[role=menuitem]')];
      window.item = (text) => items().find((i) => i.innerText.trim().startsWith(text));
      window.gull = document.querySelector('.guide-gull');
      window.rings = () => [...document.querySelectorAll('.overview-ring')];
      window.inView = (n) => { const r = n.getBoundingClientRect(), v = document.getElementById('view').getBoundingClientRect(); return r.top >= v.top - 1 && r.bottom <= v.bottom + 1; };
      window.set = (kind, object) => bench.store.apply({ kind, type: 'SET', object }); void 0`);
  };
  const LATER = 350; // the menu ignores a click that comes right after it opened
  const spot = (what) => run(`(() => { const r = ${what}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  const point = async (what) => send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...await spot(what) });
  // A click waits until nothing covers its target, and until the target stands still.
  const click = async (what) => {
    await until(`((n) => { const r = n.getBoundingClientRect(), at = r.x + ' ' + r.y, still = window.lastAt === at; window.lastAt = at; return still && n.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); })(${what})`);
    const at = await spot(what);
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, ...at, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
  };
  // A scroll closes the menu, and its event comes with a later frame.
  const show = async (name) => {
    await run(`window.settled = false; place("${name}").scrollIntoView({ block: "center" }); requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => { settled = true; }, 100))); void 0`);
    await until('settled');
  };
  const choose = async (text) => { await until('menu() && !menu().parentElement.getAnimations().length'); await wait(LATER); await click(`item("${text}")`); };
  const title = 'document.querySelector(".guide h2").innerText', dialog = 'document.getElementById("dialog")';

  // ---- the button on a shelf ----

  await size(1280, 900);
  await live('n=23&light&key=test');
  // Headless Chrome says that it cannot hover. This takes the rules for touch away.
  await run('for (const sheet of document.styleSheets) for (const { media } of sheet.cssRules) if (media?.mediaText.includes("hover: none")) media.mediaText = "not all"');
  await show('web');
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2 });
  await same('the button is seen without the pointer, with a word on it', '(b => b.getAttribute("aria-label") === "Actions of web" && b.innerText.trim() === "Actions" && getComputedStyle(b).opacity === "1" && b.offsetWidth >= 24 && b.offsetHeight >= 24)(dots("web"))');
  await run('window.before = JSON.stringify([...place("web").querySelectorAll(":scope > *, .overview-name *")].map((n) => { const { x, y, width } = n.getBoundingClientRect(); return [x, y, width]; }))');
  await point('place("web").querySelector(".overview-count")');
  await sees('it is still there under the pointer', 'getComputedStyle(dots("web")).opacity === "1"');
  await same('and nothing moved', 'before === JSON.stringify([...place("web").querySelectorAll(":scope > *, .overview-name *")].map((n) => { const { x, y, width } = n.getBoundingClientRect(); return [x, y, width]; }))');
  for (const name of ['canary', 'debug-shell']) {
    await show(name);
    await click(`dots("${name}")`);
    await sees(`${name}: a pod without a workload has the button too`, 'menu() && items().map((i) => i.innerText.trim()).join() === "Details,Logs,Delete pod"');
    await press('Escape');
  }
  await show('web');
  await click('dots("web")');
  await sees('it opens the menu of the workload', 'menu() && items().map((i) => i.innerText.trim()).join() === "Details,History,Scale,Restart,Pause"');
  await shot('shelf-menu');
  await wait(LATER);
  await click('dots("web")');
  await sees('a second click closes it', '!menu()');
  await click('dots("web")');
  await run('window.kept = [place("web"), dots("web")]; set("workload", { ...bench.store.workloads.get("Deployment/shop/web"), paused: true })');
  await sees('new data keeps the button, and the menu tells why', 'menu() && item("Resume") && /is paused/.test(item("Restart").innerText) && kept[0] === place("web") && kept[1] === dots("web")');
  await choose('Scale');
  await sees('Scale opens the dialog, and the menu is closed', `${dialog}.open && ${dialog}.innerText.includes("web") && !menu()`);
  await press('Escape');
  await sees('the dialog closes', `!${dialog}.open`);
  await click('dots("web")');
  await choose('History');
  await sees('History opens this tab', 'bench.nav.get().sel?.name === "web" && bench.nav.get().tab === "history"');
  await wait(LATER); // the panel takes room, so the shelf gets another place
  await show('web');
  await click('dots("web")');
  await choose('Details');
  await sees('Details opens the summary', 'bench.nav.get().tab === "summary"');
  await run('bench.nav.go({ sel: null })');

  await run('place("web").querySelector(".overview-open").focus()');
  await press('Tab');
  await same('Tab goes from the name to the button, and it can be seen', 'document.activeElement === dots("web") && getComputedStyle(dots("web")).opacity === "1"');
  await press('Enter');
  await sees('Enter opens the menu', 'menu()?.contains(document.activeElement)');
  await press('Escape');
  await sees('Esc gives the focus back', '!menu() && document.activeElement === dots("web")');
  await press('Enter');
  await until('menu()');
  await run('set("workload", { ...bench.store.workloads.get("Deployment/shop/web"), uid: "another" })');
  await sees('another workload with this name does not take over the menu', '!menu()');
  await run('dots("web").click()');
  await until('menu()');
  await run('bench.change("crash")');
  await sees('the menu closes when its shelf goes away', '!menu() && !place("web")');

  await live('n=23&light');
  await show('web');
  await click('dots("web")');
  const again = await spot('dots("web")');
  for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, ...again, button: 'left', clickCount: 2 });
  await wait(200);
  await same('a double click opens the menu and does not close it', 'Boolean(menu())');

  // What goes away gives the focus to the view, and not to the body.
  const gone = 'set("workload", { ...bench.store.workloads.get("Deployment/shop/web") }); bench.store.apply({ kind: "workload", type: "DELETED", object: bench.store.workloads.get("Deployment/shop/web") }); [...bench.store.pods.values()].filter((p) => p.name.startsWith("web-")).forEach((object) => bench.store.apply({ kind: "pod", type: "DELETED", object }))';
  const box = 'place("web").querySelector(".boxes-pod[tabindex=\\"0\\"]")';
  for (const [name, start, change, left] of [
    ['the button of a shelf that goes to the list', 'dots("web")', 'bench.change("crash")', '!place("web")'],
    ['a box on it', box, 'bench.change("crash")', '!place("web")'],
    ['the button of a workload that is deleted', 'dots("web")', gone, '!place("web")'],
    ['a box of it', box, gone, '!place("web")'],
    ['a shelf that a search takes away', 'dots("web")', 'bench.nav.go({ q: "nosuchpod" })', '!place("web")'],
    ['a row of the list', 'document.querySelector(".overview-row")', 'bench.nav.go({ q: "web" })', '!start.isConnected'],
  ]) {
    await live('n=23&light');
    await run(`window.start = ${start}; start.focus(); window.had = document.activeElement === start; ${change}; void 0`);
    await sees(`the focus is not lost with ${name}`, `had && ${left} && document.activeElement.id === "view"`);
  }

  await live('n=18&light&readonly');
  await show('web');
  await run('dots("web").click()');
  await sees('a read-only cluster: the lock is there', 'items().filter((i) => /read-only/.test(i.textContent)).length === 3');
  await choose('Restart');
  await sees('and the dialog opens and explains it', `${dialog}.open && ${dialog}.innerText.includes("read-only")`);

  await send('Emulation.setTouchEmulationEnabled', { enabled: true });
  await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 640, deviceScaleFactor: 2, mobile: true });
  await live('n=120&light');
  await same('on a touch screen the buttons are always there', 'matchMedia("(any-pointer: coarse)").matches && [...document.querySelectorAll(".overview-actions")].every((b) => getComputedStyle(b).opacity === "1")');
  await same('at 320 px a button covers no name and no text of its card, and nothing sticks out', `[...document.querySelectorAll('.overview-place')].every((p) => { const b = p.querySelector('.overview-actions'), r = b.getBoundingClientRect(), card = p.getBoundingClientRect(); return b.hidden || ([...p.querySelectorAll('.overview-open, .overview-count')].map((n) => n.getBoundingClientRect()).every((n) => n.right <= r.left || n.bottom <= r.top || n.top >= r.bottom - 2) && r.right <= card.right && r.bottom <= card.bottom); }) && document.getElementById('view').scrollWidth <= document.getElementById('view').clientWidth`);
  await show('payment-reconciliation-exporter-for-partners');
  await shot('shelf-phone');
  await run('dots("payment-reconciliation-exporter-for-partners").click()');
  await sees('the menu fits at 320 px', '(r => r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight)(menu().parentElement.getBoundingClientRect())');
  await send('Emulation.setTouchEmulationEnabled', { enabled: false });

  // ---- the rows of the help list ----

  await size(1280, 900);
  await live('n=23&light&key=test');
  await run(`window.row = (name) => [...document.querySelectorAll('.overview-item')].find((r) => r.querySelector('b').textContent === name);
    window.texts = () => items().map((i) => i.innerText.trim()).join(); void 0`);
  await same('each row has the button with the word, also a node', '[...document.querySelectorAll(".overview-item")].every((r) => r.querySelector(".overview-actions").innerText.trim() === "Actions" && r.querySelector(".overview-actions").checkVisibility())');
  await click('row("node-c").querySelector(".overview-actions")');
  await sees('a node has its details', 'menu() && texts().startsWith("Details")');
  await press('Escape');
  await click('row("crash").querySelector(".overview-actions")');
  await sees('a broken workload has the actions of a healthy one', 'menu() && texts() === "Details,History,Scale,Restart,Pause"');
  await shot('row-menu');
  await choose('Restart');
  await sees('Restart asks first', `${dialog}.open && ${dialog}.innerText.includes("crash")`);
  await press('Escape');
  await sees('the dialog of the row closes', `!${dialog}.open`);
  await click('row("crash").querySelector(".overview-figure")');
  await sees('its box has the menu of a box, with the logs', 'menu() && texts() === "Details,Logs,History of crash,Delete pod"');
  await press('Escape');
  await sees('Esc gives the focus back to the box', '!menu() && document.activeElement === row("crash").querySelector(".overview-figure")');
  await press('ArrowDown');
  await sees('Down goes from there to the next row', 'document.activeElement.matches(".overview-row") && document.activeElement.closest(".overview-item") === row("crash").nextElementSibling');
  await press('m');
  await sees('m opens the menu of a row', 'menu() && texts().startsWith("Details,History")');
  await press('Escape');
  const right = async (what) => { const at = await spot(what); for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, ...at, button: 'right', clickCount: 1 }); };
  await right('row("crash").querySelector(".overview-why")');
  await sees('the right button too', 'menu() && document.querySelector(".pop-menu-title").innerText.startsWith("crash")');
  await press('Escape');
  await show('web');
  await right('place("web").querySelector(".overview-count")');
  await sees('and on a card', 'menu() && document.querySelector(".pop-menu-title").innerText.startsWith("web")');
  await press('Escape');
  await run('row("crash").querySelector(".overview-actions").click()');
  await until('menu()');
  await run('bench.nav.go({ q: "web" })');
  await sees('the menu closes when its row goes away', '!menu() && !row("crash")');

  // ---- the gull ----

  await size(1280, 700);
  await live('n=23&light');
  await sees('the gull has a name', 'gull.getAttribute("aria-label") === "Show me the next problem"');
  await run(`window.first = ${title}`);
  await click('gull');
  await sees('a click tells the next problem', `${title} !== first && document.querySelector(".guide .number").innerText.startsWith("2 of")`);
  await sees('its row and its box have a ring', 'rings().length === 2 && rings()[0].matches(".overview-item") && rings()[1].matches(".overview-figure") && rings()[0].contains(rings()[1])');
  await sees('the view scrolls there', 'inView(rings()[0])', 2000);
  await same('it is read aloud, and the focus stays', `document.querySelector(".guide [aria-live]").textContent.startsWith(${title}) && document.activeElement === gull`);
  await shot('gull-points');
  await run('gull.click(); window.old = rings()[0]; gull.click()');
  await same('the next click moves the ring', 'rings().length === 2 && !old.matches(".overview-ring")');
  await wait(2000);
  await same('the ring is there for a while', 'rings().length === 2');
  await sees('and goes away by itself', '!rings().length', 2000);
  await run('for (let i = 0; i < 12 && !/almost full/.test(document.querySelector(".guide h2").innerText); i++) gull.click()');
  await same('a box that is nearly full is only a hint, and not counted', 'document.querySelector(".guide .number").innerText === "Only a hint"');
  await run('window.at = () => document.querySelector(".guide .number").innerText; for (let i = 0; i < 30 && !at().startsWith("1 of"); i++) gull.click(); window.many = Number(at().split(" of ")[1]); window.told = new Set([at() + rings().length]); for (let i = 1; i < many; i++) { gull.click(); told.add(at() + rings().length); }');
  await same('a round shows each problem, also those behind "Show more"', 'told.size === many && [...told].every((t) => t.endsWith("2")) && document.activeElement === gull && document.querySelector("h1").innerText.startsWith(many + " things need help")');
  await run('gull.click(); bench.nav.go({ q: "web" })');
  await sees('another search takes the ring away', '!rings().length');
  await run('bench.nav.go({ q: "" }); gull.click(); bench.nav.go({ view: "nodes" })');
  await sees('another view too', '!document.querySelector(".overview-ring")');

  await live('n=23&light');
  await run('bench.nav.go({ sel: { kind: "pod", ns: "trouble", name: [...bench.store.pods.values()].find((p) => p.name.startsWith("crash")).name } })');
  await until(`${title}.startsWith("crash")`);
  await run('gull.click()');
  await run(`window.now = ${title}; bench.change("add")`);
  await wait(400);
  await same('with the panel open, new data does not take the guide back', `!now.startsWith("crash") && ${title} === now && !document.querySelector(".guide.plays")`);

  // A pod that is nearly full has no row: the gull points to its box on the shelf.
  // The fixture has broken ways, and the gull tells them before a hint.
  const noWays = '["service", "ingress"].forEach((kind) => [...bench.store[kind === "service" ? "services" : "ingresses"].keys()].forEach((id) => bench.store.apply({ kind, type: "DELETED", object: { id } })))';
  const calm = '[...bench.store.nodes.values()].forEach((n) => set("node", { ...n, ready: true, unschedulable: false, conditions: [] })); [...bench.store.pods.values()].forEach((p) => set("pod", { ...p, phase: "Running", ready: true, reason: "", node: "node-a", containers: [] }))';
  await live('n=23&light&ns=shop');
  await run(noWays);
  await sees('the guide tells of a box that is nearly full', `/almost full/.test(${title}) && gull.title === "Show me where it is"`);
  await run('gull.click()');
  await sees('it gets a ring on its shelf', 'rings().some((r) => r.matches(".overview-place")) && rings().some((r) => r.matches(".boxes-pod"))');

  // The four lines of the ring, against each text and button of the page. The area of a text is 2 px higher than its letters, above and below.
  const touched = `(() => {
    const ring = document.querySelector('.overview-place.overview-ring'), at = ring.getBoundingClientRect(), css = getComputedStyle(ring), wide = parseFloat(css.outlineWidth), out = parseFloat(css.outlineOffset) + wide;
    if (css.outlineStyle !== 'solid') return ['no ring'];
    const [top, right, bottom, left] = [at.top - out, at.right + out, at.bottom + out, at.left - out];
    const lines = [[left, top, right, top + wide], [left, bottom - wide, right, bottom], [left, top, left + wide, bottom], [right - wide, top, right, bottom]];
    const texts = [], walker = document.createTreeWalker(document.querySelector('.overview'), NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) { const range = document.createRange(); range.selectNodeContents(walker.currentNode); texts.push([walker.currentNode.data, ...range.getClientRects()]); }
    for (const button of document.querySelectorAll('.overview-actions:not([hidden])')) texts.push(['button', button.getBoundingClientRect()]);
    return texts.filter(([, ...rects]) => rects.some((r) => r.width && lines.some(([x, y, x2, y2]) => r.left < x2 && r.right > x && r.top + 2 < y2 && r.bottom - 2 > y))).map(([text]) => text);
  })()`;
  for (const width of [1280, 320]) {
    await size(width, 900);
    // The ring on every shelf, one after the other.
    await run(`window.hit = []; window.moved = 0; for (const p of document.querySelectorAll('.overview-place')) {
      rings().forEach((r) => r.classList.remove('overview-ring'));
      const all = () => JSON.stringify([...document.querySelectorAll('.overview-place, .overview-place *')].map((n) => { const { x, y } = n.getBoundingClientRect(); return [x, y]; })), before = all();
      p.classList.add('overview-ring');
      if (before !== all()) moved++;
      hit.push(...${touched});
      p.classList.remove('overview-ring');
    }`);
    check(`at ${width} px the ring of a shelf touches no text and moves nothing (${await run('hit.join()')})`, await run('!hit.length && !moved'));
  }
  await size(1280, 700);

  await live('n=23&light');
  await run(`[...bench.store.pods.values()].forEach((p) => set("pod", { ...p, containers: [] })); ${calm};
    ${noWays};
    window.full = [...bench.store.pods.values()].find((p) => p.name.startsWith("coredns"));
    set("pod", { ...full, phase: "Running", ready: true, reason: "", containers: [{ name: "app", state: "running", ready: true, restarts: 0, memLimitMi: 100 }] });
    set("usage", { pods: { [full.id]: { app: { cpuM: 1, memMi: 95 } } }, nodes: {}, error: null })`);
  await sees('a full box of the system is told while its shelf is closed', `/coredns.*almost full/.test(${title}) && !place("coredns")`);
  await run('for (let i = 0; i < 20 && !rings().some((r) => r.matches(".overview-place")); i++) gull.click()');
  await sees('the gull opens the shelf of the system and points there', 'place("coredns")?.matches(".overview-ring") && rings().some((r) => r.matches(".boxes-pod")) && document.querySelector("[aria-controls=overview-system]").getAttribute("aria-expanded") === "true"');
  await live('n=23&light');
  await run(`${noWays}; ${calm}; [...bench.store.pods.values()].forEach((p) => set("pod", { ...p, memLimitMi: 0, containers: [] }))`);
  await until(`${title} === "All is well"`);
  await run('gull.click(); window.said = document.querySelector(".guide [aria-live]").firstChild');
  await same('without a problem the gull says so', '/no box that needs help/.test(said.textContent) && !rings().length && gull.title === "Is all well?"');
  await run('gull.click()');
  await same('once for each click', '(p => p !== said && p.parentElement.childElementCount === 1 && p.textContent === said.textContent)(document.querySelector(".guide [aria-live]").firstChild)');

  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await live('n=23&dark');
  await run('gull.click()');
  await same('reduced motion: the ring and the words, and nothing moves', 'rings().length === 2 && inView(rings()[0]) && !document.getAnimations().length');
  await shot('gull-still-dark');
});
process.exit(passed ? 0 : 1);
