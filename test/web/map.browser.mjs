// Opens bench.html in headless Chrome: the map, its menu, its ropes and its moves.
// Usage: node test/web/map.browser.mjs OUTPUT_FOLDER [--only=SECTION]. The folder has bench.html, made by "node build.mjs --bench --out DIR".
import { resolve } from 'node:path';
import { inChrome } from '../chrome.mjs';

const file = `file://${resolve(process.argv[2])}/bench.html`, only = process.argv.find((arg) => arg.startsWith('--only='))?.slice(7);

const passed = await inChrome(async ({ send, run, until, press, size, shot, check }) => {
  const is = async (name, expression, ms = 5000) => check(name, await until(expression, ms));
  const MENU = 'document.querySelector(".pop-menu")', CRATE = 'document.querySelector(".map-parcel")', WAYS = '[...document.querySelectorAll(".map-way")]';
  const card = (kind, name) => `[...document.querySelectorAll('.map-${kind} .map-open')].find((b) => b.textContent === '${name}')`;
  const wayOf = (name) => `${WAYS}.find((w) => w.querySelector('.map-open').textContent === '${name}')`;
  const sel = '(({ sel }) => (sel ? sel.kind + " " + sel.name : ""))(bench.nav.get())';

  const open = async (hash, ready = 'document.querySelector(".map-way, .map-tile, .map-calm:not([hidden])")') => {
    await send('Page.navigate', { url: 'about:blank' });
    await send('Page.navigate', { url: `${file}#${hash}` });
    if (!await until(`window.bench?.store.status.phase !== 'loading' && ${ready}`)) throw new Error(`${hash} does not open`);
    await frames();
  };
  const frames = async () => { await run('window.drawn = false; requestAnimationFrame(() => requestAnimationFrame(() => { window.drawn = true; })); void 0'); await until('window.drawn'); };
  const middle = async (expression) => {
    await run(`${expression}.scrollIntoView({ block: 'center' })`);
    await frames();
    return run(`(({ left, top, width, height }) => ({ x: left + width / 2, y: top + height / 2 }))(${expression}.getBoundingClientRect())`);
  };
  const click = async (expression, { button = 'left', times = 1 } = {}) => {
    const { x, y } = await middle(expression);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    for (let clickCount = 1; clickCount <= times; clickCount++) for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button, clickCount });
  };
  // The page gets its width back only when the panel has left, and then the cards move.
  const closePanel = async () => { await run('bench.nav.go({ sel: null })'); await until('!document.getElementById("panel").offsetWidth'); await frames(); };
  const away = () => send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 840 });
  const apply = (kind, id, change) => run(`{ const object = bench.store.${kind === 'pod' ? 'pods' : 'services'}.get('${id}'); bench.store.apply({ kind: '${kind}', type: 'SET', object: { ...object, ...${JSON.stringify(change)} } }); }`);
  const DEMO = 'source=demo&v=map&ns=shop&light';

  async function page() {
    await size(1400, 850);
    await open(DEMO);
    await is('the title counts the broken ways', 'document.querySelector("#view h1").textContent === "2 broken ways in shop"');
    check('the broken ones come first', await run(`${WAYS}.map((w) => w.hasAttribute('data-broken')).join() === 'true,true,false,false,false,false'`));
    check('each rule has a rope, and each service that exists too', await run('document.querySelectorAll(".map-rope").length === 11'));
    check('a broken rope has a sign and is dashed', await run('(r => r.length === 2 && r.every((g) => g.querySelector(".map-bang") && getComputedStyle(g.querySelector(".map-cord")).strokeDasharray !== "none"))([...document.querySelectorAll(".map-rope-broken")])'));
    check('the ropes end in their rings', await run(`(() => {
      const scene = document.querySelector('.map-scene').getBoundingClientRect(), rings = [...document.querySelectorAll('.map-ring')].filter((r) => r.offsetWidth).map((r) => { const b = r.getBoundingClientRect(); return [b.left + b.width / 2 - scene.left, b.top + b.height / 2 - scene.top]; });
      return [...document.querySelectorAll('.map-rope:not(.map-rope-broken) .map-cord')].every((path) => [path.getPointAtLength(0), path.getPointAtLength(path.getTotalLength())].every(({ x, y }) => rings.some(([a, b]) => Math.abs(a - x) < 1.500 && Math.abs(b - y) < 1.500)));
    })()`));
    check('nothing about the traffic is promised', await run('document.querySelector(".map-note").textContent.includes("not measured")'));
    check('calm: the ropes do not move', await run('![...document.querySelectorAll(".map-rope, .map-rope *")].some((n) => n.getAnimations().length)'));
    await shot('map-shop');

    await open('source=demo&v=map&light');
    check('all namespaces: a tile for each, and only the broken ways', await run(`document.querySelectorAll('.map-tile').length === 2 && ${WAYS}.length === 4 && ${WAYS}.every((w) => w.hasAttribute('data-broken'))`));
    await click('document.querySelector(".map-tile")');
    await is('a tile opens its namespace', `bench.nav.get().ns === 'bank' && !document.querySelector('.map-tile') && ${WAYS}.length === 3`);
    await run('bench.nav.go({ ns: "", sel: { kind: "service", ns: "shop", name: "db" } })');
    await is('a chosen way is drawn too', `${card('pier', 'db')}?.getAttribute('aria-current') === 'true'`);

    await open(`${DEMO}&q=tools`);
    await is('a search leaves the ways that match, and the title stays', `${WAYS}.length === 1 && document.querySelector('#view h1').textContent === '2 broken ways in shop' && document.querySelector('.topbar-found').textContent === '1 of 6'`);
    await run('bench.nav.go({ q: "zzz" })');
    await is('nothing matches', '!document.querySelector(".map-way") && document.querySelector(".map-calm").textContent.includes("zzz")');
  }

  async function mouse() {
    await size(1400, 850);
    await open(DEMO);
    await until('!document.querySelector(".topbar-wheel .turn").getAnimations().length'); // the wheel of the connection comes to rest once after the start
    await click(card('house', 'web'));
    await is('a click opens the menu', `${MENU} && [...${MENU}.querySelectorAll('[role=menuitem]')].map((i) => i.dataset.key).join().startsWith('way,details')`);
    await is('and a parcel runs along the way', CRATE);
    check('the way is bright, the others are pale', await run(`${wayOf('web')}.querySelector('.map-house').hasAttribute('data-on') && Number(getComputedStyle(${wayOf('tools')}.querySelector('.map-house')).opacity) < .5`));
    check('at most 2 things move', await run('document.getAnimations().filter((a) => a.playState === "running" && !(a instanceof CSSTransition)).length <= 2'));
    await is('it stops by itself', `!${CRATE}`, 8000);
    await click(card('house', 'web'));
    await is('a second click closes the menu', `!${MENU}`);
    check('and does not run the parcel again', await run(`!${CRATE}`));
    await press('Escape');
    await away();
    await is('then all is as before', 'document.querySelector(".map") && !document.querySelector(".map-lit")');
    await click(card('house', 'old-checkout'), { button: 'right' });
    await is('the right button opens the menu', MENU);
    await run('window.openedAt = performance.now()');
    await until('performance.now() - window.openedAt > 320'); // the menu takes no click in its first 300 ms: it can be the second one of a double click
    await click('document.querySelector(".pop-menu [data-key=way]")');
    await is('"Show the way" runs a parcel into the water', `!${MENU} && ${CRATE}`);
    await is('and it says where the way ends', 'document.getElementById("live").textContent.includes("Service payments does not exist")', 8000);
    await is('the parcel is gone', `!${CRATE}`, 8000);
    await click(`${wayOf('old-checkout')}.querySelector('.map-help')`);
    await is('"Show me what to do" opens the details', `${sel} === 'ingress old-checkout' && document.querySelector('#panel h3').textContent === 'Service payments does not exist'`);
    await is('the ropes are measured again beside the panel', '(s => s && Math.abs(s.getBoundingClientRect().width - document.querySelector(".map-scene").clientWidth) < 2)(document.querySelector(".map-ropes"))');
    await shot('map-panel');
    await closePanel();
    await click(card('pier', 'web'), { times: 2 });
    await is('a double click opens the details', `!${MENU} && ${sel} === 'service web'`);
    check('the service knows who uses it', await run('[...document.querySelectorAll("#panel dt")].find((t) => t.textContent === "Used by")?.nextSibling.textContent === "web"'));
    await closePanel();
    await click(`${wayOf('web')}.querySelector('.boxes-pod')`);
    await is('a box has its own menu', `${MENU}?.querySelector('[data-key=logs]')`);
    await press('Escape');
  }

  async function keys() {
    await size(1400, 850);
    await open('source=demo&v=overview&ns=shop&light', 'document.querySelector(".overview-place")');
    await press('g', 'm');
    await is('g and m open the map', 'bench.nav.get().view === "map" && document.querySelector(".map-way")');
    await press('j');
    await is('j goes to the first card', `document.activeElement === ${card('house', 'gift-cards')}`);
    await press('ArrowDown');
    await is('down goes on along the way', `document.activeElement === ${card('pier', 'nobody')}`);
    await press('m');
    await is('m opens the menu', MENU);
    await press('Escape');
    await is('Esc gives the focus back', `!${MENU} && document.activeElement === ${card('pier', 'nobody')}`);
    await press('Enter');
    await is('Enter opens the details', `${sel} === 'service nobody' && document.activeElement.classList.contains('panel-title')`);
    await press('Escape');
    await is('and the focus comes back', `${sel} === '' && document.activeElement === ${card('pier', 'nobody')}`);
  }

  async function changes() {
    await size(1400, 850);
    await open(DEMO);
    check('no snap at the start', await run('!document.querySelector(".map-ropes").getAnimations({ subtree: true }).length'));
    await run(`window.moves = []; { const animate = Element.prototype.animate; Element.prototype.animate = function (...args) { window.moves.push(String(this.className.baseVal ?? this.className)); return animate.apply(this, args); }; }`);
    const moved = (name) => `window.moves.filter((m) => m === '${name}').length`;
    await run('bench.source.tools.find(({ label }) => label === "Cut a rope").run()');
    await is('a rope breaks while the page is open', `document.querySelector('#view h1').textContent === '3 broken ways in shop' && ${moved('map-snap')} === 1`);
    await apply('service', 'shop/web', { selector: { app: 'web' } });
    await is('and it is tied again', `document.querySelector('#view h1').textContent === '2 broken ways in shop' && ${moved('map-cord')} === 1`);
    await run('bench.store.apply({ kind: "link", type: "DOWN" })');
    await is('old data is pale, and its breaks stay', 'document.querySelector(".map-old") && document.querySelector("#view h1").textContent === "2 broken ways in shop"');

    await open('n=18&state=partly&v=map&light', 'document.querySelector("#view h1")');
    await is('a refused list says why, and nothing is called missing', 'document.querySelector(".map-refused").hidden && document.querySelector(".boxes-waiting-text").textContent.includes("You may not read Services") && !document.querySelector(".map-break")');
    await shot('map-partly');
    await open('n=18&v=map&ns=shop&light');
    await run('bench.store.apply({ kind: "ingress", type: "ERROR", object: { code: "forbidden", text: "no" } }); for (const i of [...bench.store.ingresses.values()]) bench.store.apply({ kind: "ingress", type: "DELETED", object: i })');
    await is('without ingresses the map starts at the services', 'document.querySelector(".map-only-services .map-pier") && !document.querySelector(".map-house") && (({ hidden, textContent }) => !hidden && textContent.startsWith("You may not read Ingresses"))(document.querySelector(".map-refused"))');
    await is('and the ropes to the boxes are there', 'document.querySelectorAll(".map-rope").length === document.querySelectorAll(".map-stop").length');
  }

  async function narrow() {
    await size(320, 640);
    await open(DEMO);
    check('320 px: no ropes, and nothing is wider than the page', await run('!document.querySelector(".map-ropes") && (v => v.scrollWidth <= v.clientWidth)(document.getElementById("view"))'));
    check('the cards stand under each other', await run(`(w => { const [a, b, c] = ['.map-house', '.map-pier', '.map-quay'].map((s) => w.querySelector(s).getBoundingClientRect()); return a.bottom <= b.top && b.bottom <= c.top && a.left < b.left && b.left < c.left; })(${wayOf('web')})`));
    check('the names of the views at the bottom do not touch', await run('(t => t.every((r, i) => r.left >= 0 && r.right <= innerWidth && (!i || r.left >= t[i - 1].right)))([...document.querySelectorAll("#menu-items .text")].map((n) => n.getBoundingClientRect()))'));
    await shot('map-320');
    await send('Emulation.setTouchEmulationEnabled', { enabled: true });
    const at = await middle(card('pier', 'cart'));
    for (const type of ['touchStart', 'touchEnd']) await send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchStart' ? [at] : [] });
    await is('a tap opens the menu', MENU);
    check('without a parcel', await run(`!${CRATE}`));
    await press('Escape');
    await send('Emulation.setTouchEmulationEnabled', { enabled: false });
    await size(1400, 850);
    await is('wide again: the ropes come back', 'document.querySelectorAll(".map-rope").length === 11');
  }

  async function still() {
    await size(1400, 850);
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await open(DEMO);
    await click(card('house', 'old-checkout'));
    await is('motion off: the way is bright', `document.querySelector('.map-lit') && ${wayOf('old-checkout')}.querySelector('.map-house').hasAttribute('data-on')`);
    check('and nothing moves', await run(`!${CRATE} && !document.getAnimations().length`));
    await press('Escape');
    await run('bench.source.tools.find(({ label }) => label === "Cut a rope").run()');
    await is('a break is just there', 'document.querySelectorAll(".map-rope-broken").length === 3 && !document.getAnimations().length');
    await send('Emulation.setEmulatedMedia', { features: [] });
  }

  // The gull on the overview tells a way that ends too early.
  async function gull() {
    const title = 'document.querySelector(".guide h2").textContent', place = 'document.querySelector(".guide-place")';
    for (const [name, width, theme] of [['wide', 1280, 'light'], ['phone', 390, 'dark']]) {
      await size(width, 844);
      await open(`source=demo&v=overview&${theme}`, 'document.querySelector(".guide h2")?.textContent');
      const seen = await run(`[...Array(20)].map(() => { document.querySelector('.guide-next').click(); return ${title}; })`);
      check(`${name}: the gull tells the broken ways`, seen.includes('A way from old-checkout leads nowhere') && seen.includes('Nobody works behind nobody'));
      await run(`[...Array(20)].some(() => { if (/old-checkout/.test(${title})) return true; document.querySelector('.guide-next').click(); }); document.querySelector('.guide').scrollIntoView()`);
      check(`${name}: with its reason, and not as a number of the list`, await run(`/payments does not exist/.test(document.querySelector('.guide p').textContent) && ${place}.innerText === 'A broken way, see the map'`));
      check(`${name}: no sideways scroll`, await run('document.documentElement.scrollWidth <= innerWidth'));
      await shot(`map-gull-${name}`);
      await run('document.querySelector(".guide-go").click()');
      await is(`${name}: its button opens the Ingress`, `${sel} === 'ingress old-checkout' && !document.getElementById('panel').hidden`);
    }
  }

  const sections = { page, mouse, keys, changes, narrow, still, gull };
  if (only && !sections[only]) throw new Error(`No section ${only}. There are: ${Object.keys(sections).join(', ')}`);
  for (const [name, section] of Object.entries(sections)) if (!only || only === name) await section();
});
process.exit(passed ? 0 : 1);
