// Opens bench.html in headless Chrome: the list, the shelves, the ships and everything that moves.
// Usage: node test/web/scene.browser.mjs OUTPUT_FOLDER [PAGE] [--frames] [--only=SECTION]
// PAGE is made by "node build.mjs --bench --out DIR". Default: OUTPUT_FOLDER/bench.html
// --frames only measures the time between frames, next to an empty page. Do it on a quiet machine.
// With GPU=1 before the command, Chrome uses the graphics chip, like the browser of a user.
import { loadavg } from 'node:os';
import { resolve } from 'node:path';
import { inChrome, wait } from '../chrome.mjs';

const args = process.argv.slice(3).filter((arg) => !arg.startsWith('--'));
const file = `file://${resolve(args[0] || `${process.argv[2]}/bench.html`)}`;

// Runs in the page before everything else: remembers each move of a pod box.
const SPY = `{
  const animate = Element.prototype.animate;
  window.moves = [];
  Element.prototype.animate = function (frames, options) {
    const slot = this.closest('.boxes-pod'), row = this.closest('.overview-figure');
    if (slot || row) window.moves.push({ row: Boolean(row), name: slot?.getAttribute('aria-label'), duration: options.duration ?? options, at: performance.now() + (options.delay || 0) });
    return animate.call(this, frames, options);
  };
  window.boxes = () => [...document.querySelectorAll('#view .boxes-pod:not([aria-hidden], .overview-figure)')]; // on shelves and ships
  window.box = (name) => boxes().find((b) => b.getAttribute('aria-label').startsWith(name));
  window.running = () => document.getElementById('view').getAnimations({ subtree: true }).length;
  window.places = () => new Map(boxes().map((b) => { const r = b.getBoundingClientRect(); return [b, r.left + ' ' + r.top]; }));
}`;
const LOWER = 900, LAND = 280, WAKE = 480, CHEER = 560, LIFT = 600;
const CHANGES = [LOWER, LAND, WAKE, CHEER, LIFT];

const section = (name, test) => inChrome(async (page) => {
  const { send, run, check } = page;
  await send('Page.addScriptToEvaluateOnNewDocument', { source: SPY });
  const until = async (what, ms = 15000) => {
    for (const end = Date.now() + ms; Date.now() < end; await wait(40)) if (await run(`Boolean(${what})`).catch(() => false)) return true;
    return false;
  };
  const open = async (hash) => {
    await send('Page.navigate', { url: 'about:blank' });
    await send('Page.navigate', { url: `${file}#${hash}` });
    if (!await until('window.bench?.store.version > 0 && document.querySelector("#view").childElementCount')) throw new Error(`${name}: the page did not open`);
  };
  const live = async (hash) => { await open(hash); return until('bench.store.status.phase === "live" && boxes().length'); };
  const size = (width, height, deviceScaleFactor = 1) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false });
  const key = async (key, text) => { for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: { Tab: 9, Enter: 13 }[key], text: type === 'keyDown' ? text : undefined }); };
  const made = (...durations) => `${JSON.stringify(durations)}.every((d) => moves.some((m) => m.duration === d))`;
  await size(1280, 1400);
  await test({ ...page, check: (text, ok) => check(`${name}: ${text}`, ok), until, open, live, size, key, made });
});

const sections = {
  async changes({ run, check, live, until, made }) {
    await live('n=18&light');
    await wait(1600);
    check('nothing arrives with a move on load', await run(`!moves.some((m) => ${JSON.stringify(CHANGES)}.includes(m.duration))`));

    await run('bench.change("ready")');
    check('wake and cheer when a workload gets ready', await until(made(WAKE, CHEER)));
    await run('moves.length = 0; window.kept = boxes(); bench.change("add")');
    check('a new pod comes down, lands, wakes, and all cheer', await until(made(LOWER, LAND, WAKE, CHEER)));
    check('only one box is new', await run('kept.every((b) => b.isConnected) && boxes().length === kept.length + 1'));
    await run('moves.length = 0; window.before = boxes().length; bench.change("remove")');
    check('a deleted pod is lifted', await until(made(LIFT)));
    check('its place closes', await until('boxes().length === before - 1 && !document.querySelector("#view [data-leaving]")'));

    await run('moves.length = 0; window.kept = boxes(); window.stop = bench.source.subscribe(bench.store.apply)');
    check('a reconnect ends', await until('bench.store.status.kinds.pod.syncs === 2'));
    await wait(1600);
    check('a reconnect moves no box and keeps all', await run(`!moves.some((m) => ${JSON.stringify(CHANGES)}.includes(m.duration)) && kept.every((b) => b.isConnected) && boxes().length === kept.length`));
    await run('stop(); void 0');
  },

  async help({ run, check, live, until, shot }) {
    await live('n=18&light');
    const once = '(names => new Set(names).size === names.length)([...document.querySelectorAll(".overview-row, .overview-place")].map((n) => n.querySelector("b, .overview-open").textContent + (n.closest("section")?.ariaLabel ?? "")))';
    check('each workload stands in one place', await run(once));
    check('one loud box for each row, and on a shelf only those that are lost with a node', await run('(loud => loud.every((f) => f.closest(".overview-item") || f.closest(".boxes-pod").getAttribute("aria-label").includes("Unknown")) && loud.filter((f) => f.closest(".overview-item")).length === document.querySelectorAll(".overview-item .fig").length && document.querySelectorAll(".overview-item .fig").length > 2)([...document.querySelectorAll("#view .fig:not(.quiet)")].filter((f) => !f.closest(".guide")))'));
    check('a pod that is lost with its node is told in the row of the node', await run('(row => row.innerText.includes("far-away") && row.innerText.includes("1 pod lost"))([...document.querySelectorAll(".overview-row")].find((r) => r.innerText.startsWith("node-c"))) && ![...document.querySelectorAll(".overview-row")].some((r) => r.innerText.startsWith("far-away")) && /lost with node-c/i.test(box("far-away").closest(".overview-place").innerText)'));
    check('the title, the guide and the list count the same', await run('(([, all, nodes, workloads]) => Number(all) === Number(nodes) + Number(workloads) && document.querySelector(".guide-place").innerText === "1 of " + all && document.querySelector(".overview-all").innerText === "Show " + (all - document.querySelectorAll(".overview-row").length) + " more")(document.querySelector("h1").innerText.match(/^(\\d+) things need help: (\\d+) nodes, (\\d+) workloads$/))'));
    check('no scenery', await run('![...document.querySelectorAll("#view :is(.water, .wave, .crane, .rail, .quay)")].some((n) => n.checkVisibility())'));
    check('the columns stand in line', await run('["label", "why", "number"].every((c) => new Set([...document.querySelectorAll(".overview-" + c)].filter((n) => n.closest(".overview-row")).map((n) => Math.round(n.getBoundingClientRect().left))).size === 1)'));
    await run('[...document.querySelectorAll(".overview-help + .overview-all")].filter((b) => !b.hidden).forEach((b) => b.click()); moves.length = 0; bench.change("ready")');
    const row = '[...document.querySelectorAll(".overview-row")].find((r) => r.querySelector("b").textContent === "web")';
    await run('bench.change("crash")');
    check('a workload that breaks goes to the list at once', await until(`/Keeps crashing/.test(${row}?.innerText) && ![...document.querySelectorAll(".overview-open")].some((b) => b.textContent === "web")`));
    check('its box moves', await until('moves.some((m) => m.row && m.duration === 1200)'));
    await shot('scene-help');
    await run('window.realNow = Date.now; bench.change("ready")');
    check('a workload that is fine again stays for a moment, and cheers', await until(`/Fine again/.test(${row}?.innerText)`) && await until(`moves.some((m) => m.row && m.duration === ${CHEER})`));
    await run('Date.now = () => realNow() + 61_000; bench.change("add")');
    check('after a minute it goes back to its shelf', await until(`!${row} && [...document.querySelectorAll(".overview-open")].some((b) => b.textContent === "web") && ${once}`));
    await run('Date.now = realNow; document.querySelector(".overview-row").click()');
    check('a row opens its details', await until('bench.nav.get().sel && document.querySelector(".overview-row[aria-current]")'));
    await live('n=300&light');
    await run('[...document.querySelectorAll(".overview-show")].find((b) => b.innerText === "Show" && b.matches("button")).click()');
    check('Show opens the shelves of the system in place', await until('document.querySelector("#overview-system .overview-place")'));
  },

  async guide({ run, check, live, until, shot }) {
    await live('n=18&light');
    const title = 'document.querySelector(".guide h2").innerText', click = (text) => run(`[...document.querySelectorAll("button")].find((b) => b.innerText === ${JSON.stringify(text)} && b.checkVisibility()).click()`);
    const plays = (where) => `document.querySelector("${where} .story-scene").getAnimations({ subtree: true }).length > 0`;
    check('the guide tells the first problem with a cartoon', await until(`/node-c/.test(${title}) && ${plays('.guide')}`));
    for (let i = 0; i < 3; i++) await click('Next problem');
    check('Next problem goes on', await run(`${title} === "crash falls over again and again"`));
    await run('window.kept = document.querySelector(".guide .story-scene"); bench.change("add")');
    await wait(300);
    check('new data does not start the cartoon again', await run('kept.isConnected'));
    await click('Show me what to do');
    check('the panel has the cartoon, and only one plays', await until(`document.querySelector(".panel-story") && ${plays('.panel-story')} && !(${plays('.guide')})`));
    check('an older version is offered first', await until('(now => now?.innerText.includes("Go back to") && now.innerText.includes("Show other ways"))(document.querySelector(".panel-now"))')); // the history is read first
    await click('Show other ways');
    check('then the log', await until('document.querySelector(".panel-now .button")?.innerText === "Read the log"'));
    await click('Read the log');
    check('the log has a hint', await until('document.querySelector(".panel-hint") && bench.nav.get().tab === "logs"'));
    await click('Next step');
    check('the next step is open', await until('document.querySelector(".panel-now strong")?.innerText === "Tell the people who made it" && [...document.querySelectorAll(".panel-past")].some((s) => s.innerText.includes("Read its last words"))'));
    await run('window.copied = ""; Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text) => { copied = text; } } }); document.querySelector(".panel-now .button").focus()');
    await click('Copy a message');
    check('the message has the facts', await until('/crash-[^]*Exit code: 3[^]*What to try/.test(copied)'));
    check('the last step waits with the reader', await until('document.querySelector(".panel-now strong")?.innerText === "Watch it get well"'));
    await shot('scene-steps');
    await run('bench.nav.go({ sel: null }); ["service", "ingress"].forEach((kind) => [...bench.store[kind === "service" ? "services" : "ingresses"].keys()].forEach((id) => bench.store.apply({ kind, type: "DELETED", object: { id } }))); [...bench.store.pods.values()].forEach((p) => bench.store.apply({ kind: "pod", type: "SET", object: { ...p, phase: "Running", ready: true, reason: "", node: "node-a", containers: [] } })); [...bench.store.nodes.values()].forEach((n) => bench.store.apply({ kind: "node", type: "SET", object: { ...n, ready: true, unschedulable: false, conditions: [] } }))');
    check('when nothing is wrong the guide says it', await until(`${title} === "All is well" && !document.querySelector(".guide-go").checkVisibility()`));
    await shot('scene-well');
  },

  async storm({ run, check, live, until }) {
    await live('n=18&light');
    await run(`window.storm = 0; window.timer = setInterval(() => { bench.change(['add', 'crash', 'remove', 'ready', 'add', 'many', 'remove'][storm++ % 7]); if (storm === 60) clearInterval(timer); }, 60); void 0`);
    await until('storm === 60');
    const right = `!document.querySelector('#view [data-leaving]') && [...bench.store.pods.values()].every((p) => p.phase !== 'Terminating' || !p.name.startsWith('web')) && boxes().every((b) => b.childElementCount === 1) && [...document.querySelectorAll('.overview-boxes')].every((b) => b.childElementCount <= 4) && [...document.querySelectorAll('.overview-figure')].every((b) => b.childElementCount === 1)`;
    check('after a storm of changes nothing is left behind', await until(right));
    check('the picture is the one of the state', await run('boxes().every((b) => !b.getAttribute("aria-label").endsWith("Ready") || b.firstElementChild.classList.contains("t-fine"))'));
  },

  async limits({ run, check, live, until, shot }) {
    await live('n=300&light');
    check('no place has more than 4 boxes', await run('[...document.querySelectorAll(".overview-boxes")].every((b) => b.childElementCount <= 4)'));
    check('the rest is a link with its number', await run('(m => /^\\+\\d+$/.test(m.innerText) && m.hash.includes("v=pods") && m.hash.includes("q="))([...document.querySelectorAll(".overview-more")].find((m) => !m.hidden))'));
    check('more than 8 rows: 6, and a button', await run('document.querySelectorAll(".overview-row").length') === 6 && await run('/^Show \\d+ more$/.test(document.querySelector(".overview-all").innerText)'));
    await run('document.querySelector(".overview-all").click()');
    check('the button shows all', await run('document.querySelectorAll(".overview-row").length > 8 && document.querySelector(".overview-all").innerText === "Show less"'));
    await shot('scene-300');
    await run('moves.length = 0; bench.change("many")');
    await until('moves.length');
    check('100 changes: at most 24 loops, 24 moves and fades', await until('running() <= 60', 5000));
    await run('[...bench.store.pods.values()].forEach((p) => bench.store.apply({ kind: "pod", type: "SET", object: { ...p, phase: "Running", ready: true, reason: "", node: "node-a", containers: [] } })); bench.nav.go({ view: "nodes" })');
    await until('boxes().length > 30 && boxes().every((b) => b.getAttribute("aria-label").endsWith("Ready"))');
    await run('moves.length = 0; window.from = performance.now() + 1500; void 0');
    await until('performance.now() > from + 6000');
    const calm = await run('moves.filter((m) => m.at >= from && m.at < from + 6000).length');
    check(`healthy boxes are alive but quiet: about one move in a second (${calm} in 6 s)`, calm >= 4 && calm <= 8);
    // A transition is no move: a box that fills up can still be on its way.
    const animations = () => run('document.getAnimations().filter((a) => !(a instanceof CSSTransition)).length');
    check('not more than 2 animations run', await animations() <= 2);
    await run('for (const b of boxes().slice(0, 3)) b.firstElementChild.animate([{ opacity: 1 }, { opacity: .9 }], 5000); void 0');
    check('and 3 moves would be seen', await animations() > 2);
  },

  async states({ run, check, open, until, live }) {
    const text = '(document.querySelector("#view").innerText)';
    await open('n=0&state=loading');
    check('loading: the crane swings its load', await until(`${text}.includes("Reading the cluster") && document.querySelector("#view .crane").checkVisibility() && running() > 0`));
    await open('n=18&state=loading');
    check('half of the data is there while loading', await until('boxes().length > 2'));
    await open('state=empty');
    check('empty cluster', await until(`${text}.includes("No pods in this cluster.") && document.querySelector("#view .crane").checkVisibility()`));
    await open('state=empty&ns=shop');
    check('empty namespace', await until(`${text}.includes("No pods in shop.")`));
    for (const state of ['stale', 'down', 'login']) for (const view of ['overview', 'nodes']) {
      await open(`n=18&state=${state}&v=${view}`);
      check(`${state}, ${view}: nothing moves and the picture is pale`, await until(`bench.store.status.phase === "${state}" && running() === 0 && document.querySelector(".${view}-old")`));
    }
    await open('state=partly');
    check('partly: the line of the nodes tells why it is empty', await until(`${text}.includes("You may not read nodes.")`));
    await open('state=partly&v=nodes');
    check('partly: the nodes view tells it too', await until(`${text}.includes("You may not read nodes.")`));
    await live('n=18&q=nosuchpod');
    await until(`${text}.includes("Nothing matches 'nosuchpod'.")`);
    await run('[...document.querySelectorAll("#view button")].find((b) => b.innerText === "Clear search" && b.checkVisibility()).click()');
    check('clear search brings the pods back', await until('boxes().length > 5'));
  },

  async still({ send, run, check, live, until, shot }) {
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await live('n=18&light');
    await run('bench.change("add")');
    check('reduced motion: a new pod has a ring', await until('document.querySelector("#view .boxes-new")'));
    check('reduced motion: nothing moves', await run('running()') === 0);
    await run('document.querySelector(".overview-all").click(); bench.change("remove"); bench.change("crash")');
    check('reduced motion: changes are drawn at once', await until('[...document.querySelectorAll(".overview-row")].some((r) => /^web/.test(r.innerText)) && running() === 0'));
    await shot('scene-reduced');
    await send('Emulation.setEmulatedMedia', { features: [] });
    check('motion comes back by itself', await until('running() > 0'));
    await run('localStorage.setItem("motion", "off")');
    await live('n=18&light');
    check('motion off after a reload', await run('running()') === 0);
    await run('localStorage.removeItem("motion")');
  },

  async keyboard({ run, check, live, until, key }) {
    await live('n=18&light');
    await run('bench.change("ready")');
    await until('box("web")?.nextElementSibling && [...box("web").parentElement.children].every((b) => b.getAttribute("aria-label").endsWith("Ready"))');
    check('each place has one tab stop for its boxes', await run('[...document.querySelectorAll(".overview-boxes")].every((s) => !s.childElementCount || s.querySelectorAll("[tabindex=\\"0\\"]").length === 1)'));
    await run('document.querySelector(".overview-row").focus()');
    await key('ArrowDown');
    check('Down goes to the next row', await run('document.activeElement === document.querySelectorAll(".overview-row")[1]'));
    await run('[...document.querySelectorAll(".overview-row")].at(-1).focus()');
    await key('ArrowDown');
    check('and from the last row to the shelves', await run('document.activeElement === boxes()[0]'));
    await run('box("web").focus()');
    await key('ArrowRight');
    check('Right goes to the next box', await run('document.activeElement === box("web").nextElementSibling'));
    check('the focus is visible', await run('document.activeElement.matches(":focus-visible") && getComputedStyle(document.activeElement).outlineStyle === "solid"'));
    check('the focus shows a tooltip', await until('document.querySelector("#boxes-tip")?.innerText.includes("Ready")'));
    await key('ArrowLeft');
    await key('Tab');
    check('Tab goes from the boxes to the name', await run('document.activeElement.textContent === "web"'));
    await run('box("web").focus()');
    await key('Enter', '\r');
    check('Enter opens the pod', await until('bench.nav.get().sel?.kind === "pod" && box("web").getAttribute("aria-current") === "true"'));
    check('the chosen box stays in sight', await until('(() => { const r = box("web").getBoundingClientRect(); return r.top >= 56 && r.bottom <= innerHeight; })()'));
    await run('bench.nav.go({ sel: null }); box("web").focus(); window.next = box("web").nextElementSibling; bench.change("remove")');
    check('the focus goes on when its box is deleted', await until('document.activeElement === next'));
    await run('bench.nav.go({ view: "nodes", q: "" }); bench.nav.go({ q: "hungry" })');
    await until('boxes().length');
    check('nodes: the search finds the pod', (await run('[...document.querySelectorAll("#view .boxes-pod:not(.boxes-pale)")].map((b) => b.getAttribute("aria-label"))[0]'))?.startsWith('hungry'));
    await run('bench.nav.go({ view: "overview" }); bench.nav.go({ q: "hungry" })');
    check('overview: the search finds the pod', await until('document.querySelectorAll(".overview-row").length === 1 && document.querySelector(".overview-row").innerText.startsWith("hungry")'));
    check('the search has its own line, and the title and the guide do not follow it', await run('document.querySelector(".overview-match").innerText.startsWith("1 pod matches \\"hungry\\"") && /^\\d+ things need help/.test(document.querySelector("h1").innerText) && /node-c/.test(document.querySelector(".guide h2").innerText)'));
  },

  async nodes({ run, check, live, until, shot }) {
    await live('n=18&light&v=nodes');
    const states = await run('[...document.querySelectorAll(".nodes-card")].map((c) => [c.dataset.tone, c.querySelector(".nodes-state").innerText.trim(), c.querySelector(".nodes-state svg").innerHTML])');
    check('ready, no new pods and not ready differ in colour, words and form', states.map(([tone, text]) => `${tone} ${text}`).join() === 'fine Ready,warn No new pods,bad Not ready' && new Set(states.map(([, , form]) => form)).size === 3);
    check('the lost ship lists', await run('getComputedStyle(document.querySelector("[data-tone=bad] .nodes-ship")).transform !== "none"'));
    check('a pod without a node waits on the strip', await run('document.querySelector(".nodes-queue-stack .boxes-pod").getAttribute("aria-label").startsWith("giant")'));
    await shot('scene-nodes');
    await run(`moves.length = 0; { const pod = [...bench.store.pods.values()].find((p) => p.name.startsWith("giant")); bench.store.apply({ kind: "pod", type: "SET", object: { ...pod, node: "node-a", reason: "" } }); }`);
    check('with a node it goes up from the strip and down on the ship', await until(`moves.some((m) => m.duration === ${LIFT}) && moves.some((m) => m.duration === ${LOWER})`));
    await run('bench.nav.go({ ns: "shop" })');
    check('pods of other namespaces are pale and have no tab stop', await until('document.querySelector(".boxes-pale") && [...document.querySelectorAll(".boxes-pale")].every((b) => b.tabIndex === -1)'));
    check('the count stays', await run('document.querySelector(".nodes-facts").innerText.includes("17 of 110 pods")'));
  },

  async places({ run, check, live, until, size, shot }) {
    await live('n=18&light');
    await size(1920, 1080);
    check('no line is longer than 1080', await until('[...document.querySelectorAll(".overview-line, .overview-shelf")].filter((n) => n.offsetWidth).every((n) => n.offsetWidth <= 1080)'));
    for (const view of ['overview', 'nodes']) for (const width of [320, 390, 800, 1100, 1440]) {
      await live(`n=120&light&v=${view}`);
      await size(width, 800);
      const fits = await until('document.documentElement.scrollWidth <= innerWidth && document.querySelector("#view").scrollWidth <= document.querySelector("#view").clientWidth', 3000);
      check(`${view}: no sideways scroll at ${width}`, fits);
      if (view === 'overview') check(`boxes stay in their place at ${width}`, await run('[...document.querySelectorAll(".overview-place")].every((p) => [...p.querySelectorAll(".boxes-pod, .overview-more:not([hidden])")].every((b) => b.getBoundingClientRect().right <= p.getBoundingClientRect().right + 1))'));
    }
    await size(390, 844);
    await shot('scene-phone');
    for (const scale of [1, 2, 3]) {
      await size(1280, 900, scale);
      await live('n=18&light');
      await shot(`scene-18-${scale}x`);
    }
  },
};

async function measure({ run, check, open, live, size, until }) {
  const FRAMES = `new Promise((done) => { const times = []; const step = (t) => { times.push(t); if (t - times[0] < 11_000) requestAnimationFrame(step); else {
    const gaps = times.slice(1).map((x, i) => [x - times[0], x - times[i]]).filter(([at]) => at > 1000).map(([, gap]) => gap).sort((a, b) => a - b), at = (p) => gaps[Math.floor(gaps.length * p)].toFixed(1);
    window.frameTimes = 'middle ' + at(.5) + ' ms, 95 % under ' + at(.95) + ' ms, longest ' + gaps.at(-1).toFixed(1) + ' ms'; done(); } }; requestAnimationFrame(step); }), void 0`;
  const frames = async (name) => {
    await run('window.frameTimes = null');
    await run(FRAMES);
    await until('window.frameTimes', 20_000);
    const result = await run('window.frameTimes');
    console.log(`     ${name}: ${result}. Load ${loadavg()[0].toFixed(2)}`);
    return Number(result.match(/95 % under ([\d.]+)/)[1]);
  };
  await size(1280, 800);
  const results = [];
  for (let i = 0; i < 5; i++) {
    await open('n=0&state=empty');
    await run('document.body.replaceChildren()');
    await frames('empty page');
    await live('n=300&light');
    // The nodes: there all pods are drawn.
    await run('bench.nav.go({ view: "nodes" })'); await until('boxes().length > 100');
    if (!i) console.log('     boxes on the screen, by width:', await run('JSON.stringify(Object.groupBy([...document.querySelectorAll(".boxes-pod")].filter((b) => { const { top, bottom } = b.getBoundingClientRect(); return bottom > 0 && top < innerHeight; }).map((b) => b.firstElementChild.clientWidth), (w) => w), (k, v) => Array.isArray(v) ? v.length : v)'));
    results.push(await frames('300 pods  '));
  }
  check(`95 percent of the frames in 20 ms or less, in 4 of 5 runs (${results})`, results.filter((ms) => ms <= 20).length >= 4);
}

const only = process.argv.find((arg) => arg.startsWith('--only='))?.slice(7);
const passed = process.argv.includes('--frames')
  ? [await section('frames', measure)]
  : await Promise.all(Object.entries(sections).filter(([name]) => !only || name === only).map(([name, test]) => section(name, test)));
process.exit(passed.every(Boolean) ? 0 : 1);
