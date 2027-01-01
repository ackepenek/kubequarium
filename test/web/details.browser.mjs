// Opens bench.html in headless Chrome: the lists, the detail panel and the logs.
// Usage: node test/web/details.browser.mjs OUTPUT_FOLDER [PAGE] [PART]
// PAGE is made by "node build.mjs --bench --out DIR". Default: OUTPUT_FOLDER/bench.html. PART: lists, panel, logs, look
import { resolve } from 'node:path';
import { inChrome, wait } from '../chrome.mjs';

const file = `file://${resolve(process.argv[3] || `${process.argv[2]}/bench.html`)}`;
const only = process.argv[4];

// A log that the test writes itself: bench.log.say(n) sends n lines.
const OWN_LOG = `bench.log = { opened: [], n: 0,
  say(count, text = '') { for (let i = 0; i < count; i++) this.fn({ container: this.opened.at(-1).container, time: new Date(1.7e12 + ++this.n).toISOString(), line: 'line ' + this.n + ' ' + text }); } };
bench.source.logs = (options, fn) => { bench.log.opened.push(options); bench.log.fn = fn; fn({ reset: true }); return () => { bench.log.stopped = (bench.log.stopped || 0) + 1; }; };`;

const passed = await inChrome(async ({ send, run, shot, check }) => {
  const until = async (expression, ms = 5000) => {
    for (const end = Date.now() + ms; Date.now() < end;) {
      if (await run(`Boolean(${expression})`).catch(() => false)) return true;
      await wait(20);
    }
    console.log(`     waited for: ${expression}`);
    return false;
  };
  const size = (width, height = 800, deviceScaleFactor = 1) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false });
  const open = async (hash, ready = 'document.querySelector(".lists-open")') => {
    await send('Page.navigate', { url: 'about:blank' });
    await send('Page.navigate', { url: `${file}#${hash}` });
    await until(`window.bench && ${ready}`);
  };
  const KEYS = { Enter: 13, Escape: 27, ArrowDown: 40, ArrowUp: 38, End: 35, ArrowRight: 39 };
  const key = async (name, modifiers = 0) => {
    const event = { key: name, code: name, windowsVirtualKeyCode: KEYS[name], modifiers, ...(name === 'Enter' && { text: '\r' }) };
    await send('Input.dispatchKeyEvent', { type: 'keyDown', ...event });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
  };
  const mouse = async (selector, click) => {
    const [x, y] = await run(`(b => [b.x + b.width / 2, b.y + b.height / 2])(document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect())`);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    if (click) for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  };
  const text = (selector) => run(`document.querySelector(${JSON.stringify(selector)})?.innerText ?? ''`);
  const podSel = (start) => `(p => ({ kind: 'pod', ns: p.ns, name: p.name }))([...bench.store.pods.values()].find((p) => p.name.startsWith(${JSON.stringify(start)})))`;
  const openPod = (start, tab = 'summary') => run(`bench.nav.go({ sel: ${podSel(start)}, tab: '${tab}' })`);
  const NAMES = '[...document.querySelectorAll(".lists-open")].map((a) => a.dataset.id).join()';
  const frames = () => send('Runtime.evaluate', { expression: 'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))', awaitPromise: true });

  async function lists() {
    await size(1280);
    await open('v=workloads&light');
    const workloads = await text('.lists-box');
    check('all five kinds are listed (9)', ['Deployment', 'StatefulSet', 'DaemonSet', 'Job', 'CronJob'].every((kind) => workloads.includes(kind)));
    check('a finished job says "Finished" (9)', await run('document.querySelector("[data-id=\\"Job/shop/nightly-report-29381760\\"]").closest("tr").innerText.includes("Finished")'));

    await open('v=services&light');
    check('services show ready pods, and a warning without a match (14)', await run(`(row => row('web').includes('2 ready') && row('nobody').includes('None') && Boolean([...document.querySelectorAll('tr')].find((r) => r.innerText.includes('nobody')).querySelector('.tone-warn')))((n) => [...document.querySelectorAll('tbody tr')].find((r) => r.innerText.includes(n)).innerText)`));

    await open('v=pods&light');
    check('only problems and links have a colour', await run('(ok => [...document.querySelectorAll("tbody td *")].filter((n) => /tone-/.test(n.className)).every((n) => /tone-(bad|warn)/.test(n.className)))()'));
    check('problems come first', await run('document.querySelector("tbody tr .tone-bad, tbody tr .tone-warn") !== null && !document.querySelector("tbody tr:last-child .tone-bad")'));
    await run('document.querySelector("th.lists-restarts button").click()'); await run('document.querySelector("th.lists-restarts button").click()');
    check('a second click turns the order', await run('document.querySelector("th.lists-restarts").getAttribute("aria-sort") === "descending" && document.querySelector("tbody td.lists-restarts").innerText === "6"'));

    // Rows stand still below the pointer.
    await mouse('tbody tr:nth-child(3)');
    const before = await run(NAMES);
    await run('bench.change("add"); bench.change("crash")');
    check('new rows wait behind a button', await until('document.querySelector(".lists-new:not([hidden])")?.innerText === "1 new row"') && await run(NAMES) === before);
    await run('document.querySelector(".lists-new").click()');
    check('the button shows them', await until(`document.querySelectorAll('.lists-open').length === 19`));

    // Keyboard only.
    await open('v=pods&light');
    await run('bench.focus = () => document.activeElement.dataset?.id; document.querySelector(".lists-open").focus()');
    await key('ArrowDown'); await key('ArrowDown'); await key('ArrowUp');
    check('arrows walk through the rows', await run('bench.focus() === document.querySelectorAll(".lists-open")[1].dataset.id'));
    check('the list is one tab stop', await run('document.querySelectorAll(".lists-box tbody [tabindex=\\"0\\"]").length === 1'));
    await key('Enter');
    check('Enter opens the panel and gives it the focus', await until('document.activeElement.classList.contains("panel-title")'));
    await key('Escape');
    check('Esc gives the focus back to the row', await until('document.querySelector("#panel").hidden && bench.focus() === document.querySelectorAll(".lists-open")[1].dataset.id'));
    await mouse('tbody tr:nth-child(2) .lists-state', true);
    check('a click keeps the focus in the list', await until('!document.querySelector("#panel").hidden && bench.focus()'));
    await key('ArrowDown');
    check('an open panel follows the arrows', await until('document.querySelector(".panel-title").textContent === bench.focus().split("/")[1]'));

    await open('v=events&light');
    await run('[...document.querySelectorAll(".lists-open")].find((a) => a.innerText.startsWith("crash")).click()');
    check('an event opens the events of its object', await until('bench.nav.get().tab === "events" && document.querySelector(".panel-events")?.innerText.includes("BackOff")'));

    for (const [hash, wanted] of [['v=services&state=partly', 'You may not read services in this cluster.'], ['v=services&ns=trouble&q=nope', 'Nothing matches.'], ['v=services&state=empty', 'No services in this cluster.']]) {
      await open(hash, 'document.querySelector(".lists-empty")');
      check(`empty: ${wanted}`, (await text('.lists-empty')).includes(wanted));
    }
    await open('v=pods&state=loading&n=0', 'document.querySelector(".lists-gray")');
    check('loading shows six gray rows', await run('document.querySelectorAll(".lists-gray .gray-row").length') === 6);
    await open('v=pods&state=loading&n=18');
    check('rows come while it reads', await until('document.querySelector(".lists-foot").innerText === "Reading..."'));
    await open('v=pods&n=700');
    check('500 rows, then more', await until('document.querySelectorAll(".lists-open").length === 500') && (await text('.lists-foot')).includes('Show 200 more'));
  }

  async function panel() {
    await size(1280);
    await open('v=pods&light');
    for (const [start, reason] of Object.entries({ crash: 'CrashLoopBackOff', hungry: 'OOMKilled', typo: 'ImagePullBackOff', forgetful: 'CreateContainerConfigError', dizzy: 'Unhealthy', giant: 'Unschedulable', broken: 'Error', 'far-away': 'NodeStatusUnknown', quitter: 'CrashLoopBackOff' })) {
      await openPod(start);
      await until(`document.querySelector('.panel-title').textContent.startsWith('${start}') && document.querySelector('.panel-problem')`);
      const problem = await text('.panel-problem'), proof = await run('document.querySelector(".panel-proof")?.textContent ?? ""');
      check(`${start}: title, proof with "${reason}", what to try (12)`, await run('Boolean(document.querySelector(".panel-tries li"))') && problem.length > 20 && proof.includes(reason));
    }

    await openPod('crash');
    await until('document.querySelector(".panel-title").textContent.startsWith("crash")');
    check('the state is written once in the summary', (await text('.panel-content')).split('Keeps crashing').length === 2);
    // Live updates change only what is different.
    await openPod('web');
    await until('document.querySelector(".panel-title").textContent.startsWith("web")');
    await run(`document.querySelector('[data-key=labels] summary').click(); document.querySelector('.panel-content').scrollTop = 150;
      bench.link = document.querySelector('.panel-facts a'); bench.link.focus({ preventScroll: true });
      bench.words = document.querySelector('.panel-image').firstChild; getSelection().selectAllChildren(document.querySelector('.panel-image'));`);
    await run('bench.change("crash")');
    await until('document.querySelector(".panel-problem")');
    check('an update keeps focus, selection, open labels and scroll', await run(`document.activeElement === bench.link && String(getSelection()) === bench.words.data && document.querySelector('[data-key=labels]').open && document.querySelector('.panel-content').scrollTop > 0`));

    await run('document.querySelector(".panel-expand").click()');
    check('Expand fills the view', await run('document.querySelector("#panel").offsetWidth > 1000'));
    await run('document.querySelector(".panel-expand").click()');

    await openPod('web', 'logs');
    await until('document.querySelectorAll(".log-line").length > 100');
    await run(`bench.store.apply({ kind: 'pod', type: 'DELETED', object: { id: bench.nav.get().sel.ns + '/' + bench.nav.get().sel.name } })`);
    check('a pod that is gone keeps its last log, and its buttons are off', await until('document.querySelector(".panel-notes").innerText.includes("This pod is gone.")')
      && await run('document.querySelectorAll(".log-line").length > 100 && document.querySelector(".panel-actions button").disabled'));
    check('it leads to the other pods', (await text('.panel-notes')).includes('Show the pods of web'));

    await run(`bench.nav.go({ sel: { kind: 'service', ns: 'shop', name: 'nobody' } })`);
    check('a service without pods is a warning (14)', await until('document.querySelector(".panel-problem")?.innerText.includes("No pod matches this selector")'));
    check('its rope is broken, and it says what it looks for', await run('Boolean(document.querySelector(".panel-broken .panel-no-box")) && document.querySelector(".panel-problem").innerText.includes("app=nobody")'));
    await run(`bench.nav.go({ sel: { kind: 'service', ns: 'trouble', name: 'dizzy' } })`);
    check('a service without a ready pod says that requests fail, and shows the way', await until('/No pod behind it is ready[^]*fail now[^]*Show me what to do/.test(document.querySelector(".panel-problem")?.innerText)'));
    await run(`bench.nav.go({ sel: { kind: 'service', ns: 'shop', name: 'web' } })`);
    check('a service that works has a whole rope to its boxes', await until('document.querySelectorAll(".panel-way:not(.panel-broken) .panel-way-boxes svg").length > 1 && /Requests go to \\d of \\d pods/.test(document.querySelector(".panel-content").innerText)'));
    await run(`bench.nav.go({ sel: { kind: 'node', ns: '', name: 'node-c' } })`);
    check('a node that is down has steps and the workloads on it', await until('/does not answer[^]*Call for help[^]*Copy a message/.test(document.querySelector(".panel-problem")?.innerText) && document.querySelector(".panel-touched").innerText.includes("No ready pod on another node")'));
    await run(`bench.nav.go({ sel: { kind: 'node', ns: '', name: 'node-b' } })`);
    check('a closed node says that somebody closed it', await until('document.querySelector(".panel-problem")?.innerText.includes("Somebody closed it for new pods (cordon)")'));
    await run(`bench.nav.go({ sel: { kind: 'node', ns: '', name: 'node-a' } })`);
    check('a healthy node has no steps', await until('document.querySelector(".panel-title").textContent === "node-a" && !document.querySelector(".panel-problem, .panel-touched") && document.querySelector(".panel-pods a")'));
    await run('document.querySelector(".panel-pods a").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }))');
    check('right click on a pod of the panel opens its menu', await until('/Details[^]*Logs[^]*Delete pod/.test(document.querySelector(".pop-menu")?.innerText)'));
    await key('Escape');
    await run(`bench.nav.go({ sel: { kind: 'service', ns: 'shop', name: 'mail' } })`);
    check('a service without a selector says so', await until('document.querySelector(".panel-content").innerText.includes("has no selector")'));
    await run(`bench.nav.go({ sel: { kind: 'deployment', ns: 'shop', name: 'web' } })`);
    check('a workload has its actions and links to logs', await until('document.querySelector(".panel-actions").innerText.includes("Restart") && document.querySelector(".panel-pods a[aria-label^=Logs]")'));
    check('the actions have icons and stand above the tabs', await run('Boolean(document.querySelector(".panel-actions .button .icon")) && document.querySelector(".panel-actions").getBoundingClientRect().bottom <= document.querySelector(".panel-tabs").getBoundingClientRect().top'));
    await run(`bench.nav.go({ sel: { kind: 'pod', ns: 'shop', name: 'never' } })`);
    check('a pod that never was', await until('document.querySelector(".panel-content").innerText.includes("does not exist")'));

    for (const state of ['stale', 'down', 'login']) { // (19)
      await open(`v=pods&state=${state}`);
      await openPod('web');
      check(`${state}: changes are off`, await until('document.querySelector(".panel-actions button")?.disabled && document.querySelector(".panel-actions").innerText.includes("old data")'));
    }
  }

  async function logs() {
    const count = 'document.querySelectorAll(".log-line").length', scroll = 'document.querySelector(".log-scroll")';
    const end = `(s => s.scrollHeight - s.scrollTop - s.clientHeight < 4)(${scroll})`;
    const type = (value) => run(`(i => { i.value = ${JSON.stringify(value)}; i.dispatchEvent(new Event('input')); })(document.querySelector('.log-input'))`);
    const press = (name) => run(`[...document.querySelectorAll('.log-tools button')].find((b) => (b.ariaLabel || b.innerText) === ${JSON.stringify(name)}).click()`);
    const pick = (value) => run(`(s => { s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event('change')); })(document.querySelector('.log-select'))`);

    await size(1280);
    await open('v=pods&light');
    await openPod('crash', 'logs');
    check('a crashed pod shows its last run (13)', await until('document.querySelector(".log-scroll").innerText.includes("This is the last run. It stopped with exit code 3.")'));
    check('text of the program is never HTML, and has no colour codes', await run(`!document.querySelector('.log-text b') && document.querySelector('.log-scroll').textContent.includes('warning: slow answer <b>120</b>')`));
    await press('Previous run');
    check('previous run (13)', await until('document.querySelector(".log-scroll").innerText.includes("End of the previous run. Exit code 3.")'));
    await openPod('typo', 'logs');
    check('a container that never started says so', await until('document.querySelector(".log-message").innerText.includes("The container has not started. See Summary.")'));
    await openPod('db-0', 'logs');
    check('a silent container says so', await until('document.querySelector(".log-message").innerText === "The container runs, but it wrote nothing yet."'));
    await openPod('web', 'logs');
    await until(`${count} > 100`);
    check('no previous run without a restart', await run('[...document.querySelectorAll(".log-toggle")].find((b) => b.innerText === "Previous run").disabled'));
    await pick('metrics');
    check('container choice (13)', await until(`${count} > 100`));
    await pick('*');
    check('all containers have their name in front (13)', await until('document.querySelector(".log-scroll").innerText.includes("[metrics] GET") && document.querySelector(".log-scroll").innerText.includes("[app] GET")'));

    // From here on the test writes the log.
    await open('v=pods&light');
    await run(OWN_LOG);
    await openPod('web', 'logs');
    await until('bench.log.fn');
    await run('bench.log.say(300)');
    check('it follows the newest line', await until(`${count} === 300 && ${end}`));
    const top = 'document.elementFromPoint(900, 420).closest(".log-line").textContent';
    await run(`${scroll}.scrollTop = 1000`); await frames();
    const read = await run(top);
    await run('bench.log.say(124)');
    check('who scrolled up stays, with a count', await until('document.querySelector(".log-newest").innerText === "124 new lines"') && await run(top) === read);
    await run('bench.log.say(2500)'); await frames();
    check('also when the log is full', await run(top) === read && await run(`${count} <= 2000`));
    await run('document.querySelector(".log-newest").click()');
    check('the button leads to the end', await until(`${end} && ${scroll}.textContent.includes('line 2924 ') && ${count} <= 2000`));
    check('it says that older lines are gone', await run('!document.querySelector(".log-older").hidden'));

    await press('Pause');
    await run('bench.log.say(700)'); await frames();
    check('pause stops the picture (13)', await run(`!${scroll}.textContent.includes('line 2925 ')`) && await text('.log-newest') === 'Paused, 700 new lines');
    await press('Continue');
    check('and loses no line', await until(`${scroll}.textContent.includes('line 3624 ')`) && await run(`${scroll}.textContent.includes('line 2925 ')`));

    await run(`getSelection().selectAllChildren([...document.querySelectorAll('.log-line')].at(-5))`); await frames();
    const words = await run('String(getSelection())');
    await run('bench.log.say(3000)'); await frames();
    check('new lines keep the selected text', words.length > 5 && await run('String(getSelection())') === words);
    await run('getSelection().removeAllRanges()');
    check('and it follows again after that', await until(`${end} && ${scroll}.textContent.includes('line 6624 ')`));

    // Find.
    await run('bench.log.say(30); bench.log.say(17, "needle [x]"); bench.log.say(20)');
    await until(`${scroll}.textContent.includes('line 6691 ')`);
    await type('NEEDLE [');
    check('find counts the matches (13)', await until('/^\\d+ of 17$/.test(document.querySelector(".log-found").innerText)'));
    const at = async () => Number((await text('.log-found')).split(' ')[0]);
    const first = await at();
    await run('document.querySelector(".log-input").focus()');
    await key('Enter'); const second = await at();
    await key('Enter', 8); const third = await at();
    check('Enter and Shift+Enter walk through them', second === first % 17 + 1 && third === first);
    check('the match can be seen', await run(`(m => m.top >= document.querySelector('.log-scroll').getBoundingClientRect().top && m.bottom <= innerHeight)(document.querySelector('.log-current').getBoundingClientRect())`));
    await press('Only matches');
    check('only matches (13)', await run('[...document.querySelectorAll(".log-line")].filter((l) => l.offsetHeight).length === 17'));
    await run('Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text) => { bench.copied = text; } } })');
    await press('Copy the lines');
    check('copy takes only the matches (13)', await until('document.querySelector("#toast").innerText.includes("Copied 17 lines")') && await run('bench.copied.split("\\n").filter(Boolean).every((l) => l.includes("needle"))'));
    await key('Escape');
    check('Esc clears the find first', await run('document.querySelector(".log-input").value === "" && Boolean(bench.nav.get().sel)'));
    check('and the line with the match stays in view', await run('[...document.querySelectorAll(".log-line")].some((l) => l.textContent.includes("needle") && l.getBoundingClientRect().top > 260 && l.getBoundingClientRect().bottom < 760)') && await run(`${count} > 1000`));
    await run(`${scroll}.scrollTop = 1e9`); await until(`${end} && document.querySelector('.log-newest').hidden`);

    // Long lines.
    await run('bench.log.say(1, "x".repeat(4000))');
    check('wrap: no sideways scroll', await until(`${scroll}.textContent.includes('line 6692 ')`) && await run(`${scroll}.scrollWidth <= ${scroll}.clientWidth`));
    await press('Wrap'); await frames();
    check('without wrap the log scrolls sideways, and the page does not', await run(`${scroll}.scrollWidth > 4000 && document.documentElement.scrollWidth <= innerWidth`) && await run(end));
    await press('Time');
    check('time', await run('/^\\d\\d:\\d\\d:\\d\\d\\.\\d{3} line/.test([...document.querySelectorAll(".log-line")].at(-1).innerText)'));

    // Speed: 20 bursts of 500 lines into a full log.
    for (const wrap of [false, true]) {
      if (wrap) await press('Wrap');
      const { result } = await send('Runtime.evaluate', { awaitPromise: true, returnByValue: true, expression: `(async () => { const times = []; for (let i = 0; i < 20; i++) { bench.log.say(500, 'GET /items 200 some more words to make it longer'); const t = performance.now(); await new Promise(requestAnimationFrame); await new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); }); times.push(performance.now() - t); } return times.sort((a, b) => a - b); })()` });
      const median = result.result.value[10];
      console.log(`     500 lines, wrap ${wrap}: median ${median.toFixed(0)} ms, worst ${result.result.value.at(-1).toFixed(0)} ms`);
      check(`thousands of lines are quick, wrap ${wrap}`, median < 250);
    }

    // The container starts again, and the connection breaks.
    const opened = await run('bench.log.opened.length');
    await run(`bench.log.fn({ container: 'app', end: { exitCode: 1 } });
      bench.pod = bench.store.pods.get(bench.nav.get().sel.ns + '/' + bench.nav.get().sel.name);
      bench.last = bench.log.n;
      bench.store.apply({ kind: 'pod', type: 'SET', object: { ...bench.pod, containers: bench.pod.containers.map((c) => ({ ...c, restarts: 1, startedAt: new Date().toISOString() })) } })`);
    check('a restart opens the log again and says so', await until(`bench.log.opened.length === ${opened + 1}`) && (await until(`${scroll}.textContent.includes('The container started again. Restarts: 1.')`)));
    await run('bench.log.n -= 50; bench.log.say(60)'); await frames();
    check('known lines do not come twice', await run(`${scroll}.textContent.split('line ' + bench.last + ' ').length === 2 && ${scroll}.textContent.includes('line ' + (bench.last + 10) + ' ')`));
    await run(`bench.store.apply({ kind: 'link', type: 'DOWN' })`);
    check('a lost connection is said', await until(`${scroll}.textContent.includes('Connection lost. Trying again.')`));
    await run('bench.log.fn({ reset: true }); bench.log.say(1)');
    check('and the way back', await until(`${scroll}.textContent.includes('Connected again. Lines may be missing.')`));
    await run('bench.nav.go({ tab: "summary" })');
    await run('bench.nav.go({ tab: "logs" })');
    check('another tab keeps the log', await run(`${count} > 1000`));
    await run('bench.nav.go({ sel: null })');
    check('closing the panel stops the stream', await until(`bench.log.stopped === bench.log.opened.length`));

    await open('v=pods&state=partly');
    await openPod('web', 'logs');
    check('no right to read logs', await until('document.querySelector(".log-message").innerText === "You may not read logs in this namespace."'));
  }

  async function look() {
    // No sideways scroll, nothing outside of the screen, and no motion (24, 27).
    for (const width of [320, 390, 800, 1100, 1440]) {
      await size(width);
      for (const view of ['workloads', 'pods', 'services', 'events']) {
        await open(`v=${view}&n=300&light`);
        const wide = await run(`document.documentElement.scrollWidth > innerWidth || document.querySelector('#view').scrollWidth > document.querySelector('#view').clientWidth`);
        check(`${view} fits at ${width}`, !wide);
      }
      for (const tab of ['summary', 'logs', 'events']) {
        await openPod('payment-reconciliation', tab); await frames();
        await until('document.querySelector("#panel").getAnimations().length === 0');
        check(`panel ${tab} fits at ${width}`, await run(`document.documentElement.scrollWidth <= innerWidth && document.querySelector('#panel').scrollWidth <= document.querySelector('#panel').clientWidth && [...document.querySelectorAll('#panel button, #panel h2')].every((b) => !b.offsetWidth || b.getBoundingClientRect().right <= innerWidth)`));
      }
    }
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await size(1280);
    await open('v=pods&light');
    await openPod('crash');
    const own = 'document.getAnimations().filter((a) => a.effect.target.closest("#panel, .lists")).length';
    const opening = await run(own);
    await run('bench.nav.go({ sel: null })');
    check('reduced motion: nothing moves (24)', opening + await run(own) === 0);
    await send('Emulation.setEmulatedMedia', { features: [] });

    for (const theme of ['light', 'dark']) for (const [width, height] of [[1280, 800], [800, 800], [390, 844]]) {
      await size(width, height);
      await open(`v=pods&${theme}`); await shot(`pods-${width}-${theme}`);
      await openPod('crash');
      await until('document.querySelector("#panel").getAnimations().length === 0 && document.querySelector(".panel-problem")'); await shot(`panel-${width}-${theme}`);
      await openPod('crash', 'logs');
      await until('document.querySelectorAll(".log-line").length > 100'); await frames(); await shot(`logs-${width}-${theme}`);
    }
  }

  for (const [name, part] of Object.entries({ lists, panel, logs, look })) if (!only || only === name) await part();
});
process.exit(passed ? 0 : 1);
