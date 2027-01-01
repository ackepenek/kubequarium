// Opens bench.html in headless Chrome: picker, top bar, bars, and the way of a change from the dialog to "Done".
// Usage: node test/web/actions.browser.mjs OUTPUT_FOLDER [PAGE] [PART]
// PAGE is made by "node build.mjs --bench --out DIR". Default: OUTPUT_FOLDER/bench.html
// PART: frame, dialog or look (the screenshots). Default: all. The parts can run at the same time.
import { resolve } from 'node:path';
import { inChrome, wait } from '../chrome.mjs';

const file = `file://${resolve(process.argv[3] || `${process.argv[2]}/bench.html`)}`;
const wants = (part) => !process.argv[4] || process.argv[4] === part;
const CODES = {
  readonly: /read-only here/, outside: /was started for/, badkey: /no right to change things/, invalid: /not valid: Fixture answer/, unauthorized: /login for this cluster does not work/, forbidden: /may not do this in zz-answers\. Fixture/,
  gone: /does not exist any more/, conflict: /changed in the meantime/, rejected: /refused it: Fixture/, unreachable: /did not answer\. Check/, timeout: /may or may not have happened/,
};
const web = { kind: 'Deployment', ns: 'shop', name: 'web' };

const passed = await inChrome(async ({ send, run, shot, check }) => {
  const until = async (expression, ms = 12_000) => {
    for (const end = Date.now() + ms; Date.now() < end; await wait(25)) if (await run(`Boolean(${expression})`).catch(() => false)) return true;
    return false;
  };
  const sees = async (name, expression) => check(name, await until(expression));
  const must = async (what, expression) => { if (!await until(expression)) throw new Error(`waited too long: ${what}`); };
  const size = (width, height = 800) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const goto = async (hash, ready) => {
    await send('Page.navigate', { url: 'about:blank' });
    await send('Page.navigate', { url: `${file}#${hash}` });
    await must(hash, `window.bench && ${ready}`);
  };
  const open = (hash, phase = 'live') => goto(hash, `document.body.dataset.phase === "${phase}"`);
  const openPicker = (hash = 'state=picker') => goto(hash, 'document.querySelector("#picker .picker-demo")');
  const press = async (key) => {
    const keyCode = { Enter: 13, Escape: 27, ArrowDown: 40 }[key];
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key, windowsVirtualKeyCode: keyCode, ...(key === 'Enter' && { text: '\r' }) });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode: keyCode });
  };
  const type = (text) => send('Input.insertText', { text });
  const click = (selector) => run(`document.querySelector(${JSON.stringify(selector)}).click()`);

  const DIALOG = 'document.getElementById("dialog")', PANEL = 'document.getElementById("panel")', TOAST = 'document.getElementById("toast")';
  const YES = '.action-dialog-buttons .button:last-child';
  const isOff = `document.querySelector("${YES}").disabled`, closed = `!${DIALOG}.open`;
  const says = (text) => `${DIALOG}.innerText.includes(${JSON.stringify(text)})`;
  const retype = async (text) => { await run(`${DIALOG}.querySelector("input").select()`); await type(text); };
  // Opens the dialog as a user does, with the button in the panel.
  const ask = async (word, { kind, ns, name }) => {
    await run(`bench.nav.go(${JSON.stringify({ sel: { kind: kind.toLowerCase(), ns, name }, tab: 'summary' })})`);
    const button = `[...${PANEL}.querySelectorAll("button")].find((b) => b.checkVisibility() && b.textContent.trim().startsWith("${word}") && !b.disabled)`;
    await must(`button ${word} of ${name}`, button);
    await run(`${button}.click()`);
    await must(`dialog ${word} of ${name}`, `${DIALOG}.open`);
  };
  const leave = async () => { await press('Escape'); await must('the dialog closes', closed); };
  // Counts what reaches the source. With hold the answer waits for reply().
  const spy = (hold = false) => run(`{ const source = bench.source, act = source.act; window.sent = []; source.act = (a) => { sent.push(a); return ${hold} ? new Promise((r) => { window.reply = r; }) : act(a); }; }`);

  async function testFrame() {
    await openPicker();
    await sees('the picker shows all contexts and the demo', '[...document.querySelectorAll(".picker-row b")].map((b) => b.textContent).join() === "fixture,fixture-readonly,Demo cluster"');
    await run('document.querySelector(".picker-row").focus()');
    await press('ArrowDown');
    await press('Enter');
    await sees('arrows and Enter choose a cluster', 'bench.nav.get().context === "fixture-readonly" && document.body.dataset.screen === "cluster"');
    check('the focus goes to the view', await run('document.activeElement.id === "view"'));
    await openPicker('state=picker&info=many');
    await run('document.querySelector(".picker-filter").focus()');
    await type('team-1');
    await sees('many clusters have a filter', 'document.querySelectorAll(".picker-rows .picker-row").length === 4');
    for (const [hash, text] of [['state=picker&info=none', 'No cluster found'], ['state=picker&info=error', 'mapping values'], ['c=nope', 'The context nope is not in your kubeconfig.']]) {
      await openPicker(hash);
      await sees(`picker: ${text}`, `document.getElementById("picker").innerText.includes("${text}")`);
    }

    await open('n=18&v=pods');
    await click('.topbar-namespace');
    await sees('the namespace menu has names and problems', '/All namespaces[^]*shop[^]*trouble\\s+10 need help/.test(document.querySelector(".picker-options").innerText)');
    await type('tro');
    await press('Enter');
    await sees('typing and Enter choose a namespace', 'bench.nav.get().ns === "trouble" && !document.querySelector(".menu") && document.activeElement.classList.contains("topbar-namespace")');
    await run('document.querySelector(".topbar-input").focus()');
    await type('crash');
    await sees('the search counts', '/^\\d+ of 10$/.test(document.querySelector(".topbar-found").textContent) && bench.nav.get().q === "crash"');
    await press('Enter');
    await sees('Enter goes to the first match', '!document.activeElement.classList.contains("topbar-input") && document.getElementById("view").contains(document.activeElement)');
    await run('location.reload()');
    await sees('reload keeps cluster, namespace, view and search', 'window.bench && ["context", "ns", "view", "q"].map((k) => bench.nav.get()[k]).join() === "fixture,trouble,pods,crash" && document.querySelector(".topbar-input").value === "crash"');
    await run('document.querySelector(".topbar-input").focus()');
    await press('Escape');
    await sees('Esc clears the search', 'bench.nav.get().q === "" && document.querySelector(".topbar-input").value === ""');

    await run('sessionStorage.clear(); location.reload()');
    await sees('without a key the lock is closed', 'document.querySelector(".topbar-lock").textContent === "Read-only"');
    await run('location.hash = "#key=secret"');
    await sees('a pasted key opens the lock and keeps the place', 'document.querySelector(".topbar-lock").textContent === "Changes allowed" && bench.nav.get().ns === "trouble" && !location.hash.includes("secret")');
    await click('.topbar-lock');
    await sees('the lock says why', 'document.querySelector(".menu").innerText.includes("-allow-write")');
    await press('Escape');
    await sees('Esc closes the menu', '!document.querySelector(".menu") && document.activeElement.classList.contains("topbar-lock")');

    const turns = 'document.querySelector("#topbar .wheel .turn").getAnimations().length === 1', pressed = (is) => `document.querySelector(".topbar-motion").getAttribute("aria-pressed") === "${is}"`;
    const still = 'document.getAnimations().length === 0';
    await open('n=18&state=loading', 'loading');
    await sees('the wheel turns while it reads', turns);
    await click('.topbar-motion');
    await sees('the motion switch stops everything', `${still} && ${pressed(false)}`);
    await run('window.bench = null; location.reload()');
    await sees('also after a reload', `window.bench && ${pressed(false)} && ${still}`);
    await click('.topbar-motion');
    await sees('and it turns again', turns);
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await sees('the wish of the system wins', `${still} && document.querySelector(".topbar-motion").getAttribute("aria-disabled") === "true"`);
    await send('Emulation.setEmulatedMedia', { features: [] });

    const states = {
      stale: ['Old data', 'The cluster does not answer. This is how it was at', true], down: ['Not connected', 'does not run any more', true], login: ['Login needed', 'Your login for this cluster does not work', true],
      partly: ['Partly live', 'cannot read nodes', true], noanswer: ['No answer', 'i/o timeout', false], namespace: ['Partly live', 'You may not read all namespaces here', false],
    };
    for (const [state, [word, text, view]] of Object.entries(states)) {
      await open(`state=${state}&v=nodes`, state);
      await sees(`state ${state}`, `document.querySelector(".topbar-link").innerText.trim() === "${word}" && document.getElementById("notice").innerText.includes("${text}") && document.getElementById("view").checkVisibility() === ${view}`);
    }
    await open('state=namespace', 'namespace');
    await sees('the question has the focus', 'document.activeElement.name === "ns"');
    await type('shop');
    await press('Enter');
    await sees('flow F: the chosen namespace is read', 'bench.source.ns === "shop" && bench.store.status.phase === "live" && document.getElementById("view").checkVisibility()');

    await open('n=18');
    await run('window.oldPods = new Set([...bench.store.pods.values()])');
    await click('.topbar-cluster');
    await sees('the cluster menu opens', 'document.querySelectorAll(".menu .picker-row").length === 3');
    check('another cluster starts empty', await run('document.querySelector(".menu li:nth-child(2) .picker-row").click(); bench.nav.get().context === "fixture-readonly" && bench.store.pods.size === 0'));
    await sees('and shows only its own objects', 'bench.store.status.phase === "live" && bench.store.pods.size === 18 && ![...bench.store.pods.values()].some((p) => oldPods.has(p))');

    for (const width of [320, 390, 800, 1100, 1280, 1440]) {
      await size(width);
      await open('n=18&key=k');
      check(`the top bar fits in ${width}`, await run(`(() => {
        const fits = (row) => { // one row, or two under 800 px
          const boxes = [...row.children].filter((n) => n.checkVisibility() && n.offsetWidth).map((n) => n.getBoundingClientRect()).sort((a, b) => a.left - b.left);
          return !boxes.length || (boxes.at(-1).right <= innerWidth && boxes.every((b, i) => !i || b.left >= boxes[i - 1].right - 1));
        };
        return document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll("#topbar > .topbar-row")].every(fits) && document.querySelector(".topbar-cluster").offsetWidth > 0;
      })()`));
    }
    await size(390, 844);
    await click('.topbar-search-button');
    await type('web');
    await sees('the search opens on a phone', 'document.activeElement.classList.contains("topbar-input") && bench.nav.get().q === "web"');
    await click('.topbar-end-search');
    await sees('and closes again', 'bench.nav.get().q === "" && document.querySelector(".topbar-cluster").checkVisibility()');
  }

  async function testScale() {
    await open('n=18&v=workloads&key=k');
    await spy();
    await ask('Scale', web);
    check('the dialog names context, cluster and namespace', await run('/Context\\s+fixture\\s+Cluster\\s+fixture-cluster\\s+Namespace\\s+shop/.test(document.querySelector(".action-dialog-target").innerText)'));
    check('the number has the focus, and the same number cannot be sent', await run(`document.activeElement.ariaLabel === "Number of pods" && ${isOff}`));
    await type('5');
    await sees('the command follows the number', `${DIALOG}.querySelector("code").textContent === "kubectl --kubeconfig '/home/me/.kube/config' --context 'fixture' -n shop scale deployment/web --replicas=5"`);
    check('boxes, text and button too', await run(`document.querySelectorAll(".action-dialog-new").length === 2 && ${says('From 3 to 5 pods')} && document.querySelector("${YES}").textContent === "Scale to 5"`));
    await press('Enter');
    check('Enter in the number sends nothing', await run(`sent.length === 0 && ${DIALOG}.open`));
    await run('bench.change("add")');
    await sees('"From" follows the live number, the typed one stays', `${says('From 4 to 5 pods')} && ${DIALOG}.querySelector("input").value === "5"`);
    await retype('5x');
    await sees('a wrong number gives no command', `${isOff} && !${DIALOG}.querySelector("code").textContent.includes("--context")`);
    await retype('0');
    await sees('zero needs a tick', `${isOff} && ${says('I know that web will stop')}`);
    await click('.action-dialog-risk input');
    check('with the tick it can be sent', !await run(isOff));
    await retype('5');
    await run(`document.querySelector("${YES}").click(); document.querySelector("${YES}").click()`);
    check('while sending all is off', await run(`[...document.querySelectorAll(".action-dialog-buttons .button")].every((b) => b.disabled || b.hidden) && document.querySelector("${YES}").textContent === "Sending..."`));
    await press('Escape');
    check('Esc does not close it then', await run(`${DIALOG}.open`));
    await sees('accepted: the dialog closes and a toast says so', `${closed} && ${TOAST}.innerText.includes("web: Kubernetes accepted the change.")`);
    check('two clicks send one request, with the known fields only', await run('JSON.stringify(sent)') === JSON.stringify([{ verb: 'scale', kind: 'Deployment', ns: 'shop', name: 'web', replicas: 5 }]));
    await sees('the old object is not "Done"', `${PANEL}.innerText.includes("Waiting for Kubernetes") && !/\\bDone\\b/.test(${PANEL}.innerText)`);
    await sees('the panel follows', `/Scaling: \\d of 5 ready/.test(${PANEL}.innerText)`);
    await run('bench.change("ready")');
    await sees('and says "Done" at the end', `/\\bDone\\b/.test(${PANEL}.innerText)`);
  }

  async function testDialog() {
    await testScale();
    await open('n=18&v=workloads&key=k');
    for (const [code, text] of Object.entries(CODES)) {
      await ask('Restart', { kind: 'Deployment', ns: 'zz-answers', name: `fail-${code}` });
      await click(YES);
      await sees(`answer ${code}: its text, and the dialog stays`, `${text}.test(document.querySelector(".action-dialog-error:not([hidden])").textContent) && ${DIALOG}.open && document.activeElement.textContent === "Cancel"`);
      await leave();
    }

    const name = await run('[...bench.store.pods.values()].find((p) => p.owner === "web" && p.ready).name');
    await ask('Delete', { kind: 'Pod', ns: 'shop', name });
    check('delete: the focus is on Cancel and the owner is named', await run(`document.activeElement.textContent === "Cancel" && ${says('web makes a new pod.')}`));
    await run(`bench.store.apply({ kind: "pod", type: "DELETED", object: { id: "shop/${name}" } })`);
    await sees('a pod that vanishes turns the button off', `${isOff} && ${says(`${name} does not exist any more.`)}`);
    await leave();

    await open('n=22&v=pods&key=k');
    await ask('Delete', { kind: 'Pod', ns: 'shop', name: 'debug-shell' });
    check('a pod without an owner needs a tick', await run(`${isOff} && ${says('Nothing makes this pod again.')}`));
    await click('.action-dialog-risk input');
    await click(YES);
    await sees('then it goes', `${closed} && !bench.store.pods.has("shop/debug-shell")`);

    await open('n=18&key=k');
    await spy(true);
    await ask('Restart', web);
    await click(YES);
    await run('bench.nav.go({ context: "fixture-readonly", ns: "", sel: null })');
    await sees('a new cluster closes the question', `${closed} && bench.store.status.phase === "live"`);
    await run('reply({ ok: true, generation: 2 })');
    await sees('the late answer names the old cluster', `${TOAST}.innerText.includes("web in fixture: Kubernetes accepted the change.")`);
    await ask('Restart', web);
    check('the new cluster knows nothing about it', !/Waiting for Kubernetes|Accepted|\bDone\b/.test(await run(`${PANEL}.innerText`)));
    check('read-only: no confirm button, but the command', await run(`!document.querySelector("${YES}").checkVisibility() && ${says('This cluster is read-only here')} && ${says("--context 'fixture-readonly'")} && ${says('Copy kubectl command')}`));
    await leave();

    await open('n=18&key=k');
    await ask('Restart', web);
    await run('bench.store.apply({ kind: "cluster", type: "ERROR", object: { code: "unreachable", text: "timeout" } })');
    await sees('old data turns the button off', `${isOff} && ${says('The data is old')}`);
  }

  async function takePictures() {
    const settled = () => must('the dialog stands still', `${DIALOG}.getAnimations().length === 0`);
    for (const theme of ['light', 'dark']) for (const [width, height] of [[1280, 800], [390, 844]]) {
      const picture = async (name) => { await settled(); await shot(`b-${name}-${theme}-${width}`); };
      await size(width, height);
      await openPicker(`state=picker&info=many&${theme}`);
      await picture('picker');
      await open(`n=18&key=k&${theme}`);
      await click('.topbar-namespace');
      await must('the menu stands still', 'document.querySelector(".topbar-menu").getAnimations().length === 0');
      await picture('namespace');
      await press('Escape');
      await ask('Scale', web);
      await type('6');
      await picture('scale');
      await retype('0');
      await picture('zero');
      await leave();
      await ask('Restart', { kind: 'Deployment', ns: 'zz-answers', name: 'fail-forbidden' });
      await click(YES);
      await must('the answer', 'document.querySelector(".action-dialog-error:not([hidden])")');
      await picture('failed');
      await leave();
      await run('bench.nav.go({ context: "fixture-readonly", sel: null })');
      await must('the other cluster', 'bench.store.status.phase === "live"');
      await ask('Restart', web);
      await picture('readonly');
      await open(`state=stale&${theme}`, 'stale');
      await picture('stale');
    }
  }

  await size(1280);
  if (wants('frame')) await testFrame();
  await size(1280);
  if (wants('dialog')) await testDialog();
  if (wants('look')) await takePictures();
});
process.exit(passed ? 0 : 1);
