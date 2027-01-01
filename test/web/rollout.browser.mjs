// Opens bench.html in headless Chrome: the History tab, going back, the live rollout, pause and resume. It uses the demo cluster.
// Usage: node test/web/rollout.browser.mjs OUTPUT_FOLDER [PARTS]. It has bench.html, made by "node build.mjs --bench --out DIR".
// PARTS: names of the functions below, with commas. Default: all.
import { resolve } from 'node:path';
import { inChrome, wait } from '../chrome.mjs';

const file = `file://${resolve(process.argv[2])}/bench.html`;

const passed = await inChrome(async ({ send, run, until, press, size, shot, check }) => {
  const sees = async (name, expression, ms = 15_000) => check(name, await until(expression, ms));
  const must = async (what, expression, ms = 15_000) => { if (!await until(expression, ms)) throw new Error(`waited too long: ${what}`); };
  const PANEL = 'document.getElementById("panel")', DIALOG = 'document.getElementById("dialog")', TOAST = 'document.getElementById("toast")';
  const ROWS = '[...document.querySelectorAll(".panel-revision")]', YES = 'document.querySelector(".action-dialog-buttons .button:last-child")';
  const panelSays = (text) => `${PANEL}.innerText.includes(${JSON.stringify(text)})`, dialogSays = (text) => `${DIALOG}.innerText.includes(${JSON.stringify(text)})`;
  const back = (row) => `${row}?.querySelector("button[aria-label^='Go back to this']")`;
  const NOW = `${ROWS}.find((r) => r.querySelector(".panel-is-now"))`, OTHER = `${ROWS}.find((r) => !r.querySelector(".panel-is-now"))`;
  const numberOf = (row) => run(`Number(${row}.querySelector("h3").textContent.replace(/\\D/g, ""))`);
  const footer = (word) => `[...document.querySelectorAll(".panel-actions button")].find((b) => b.textContent === "${word}")`;
  const workload = (id) => `bench.store.workloads.get("${id}")`;

  const open = async (hash) => {
    await send('Page.navigate', { url: 'about:blank' });
    await send('Page.navigate', { url: `${file}#source=demo&${hash}` });
    await must(hash, 'window.bench && bench.store.status.phase === "live"');
    // Counts what reaches the source, and can hold or replace an answer.
    await run(`{ const { source } = bench, act = source.act, history = source.history; window.sent = []; window.reads = 0;
      source.act = (a) => { sent.push(a); return act(a); };
      source.history = (q) => { reads++; return window.fake ? fake(q, history) : history(q); }; }`);
  };
  const show = (kind, ns, name, tab = 'summary') => run(`bench.nav.go({ sel: { kind: '${kind}', ns: '${ns}', name: '${name}' }, tab: '${tab}' })`);
  const showHistory = async (kind, ns, name) => {
    await show(kind, ns, name);
    await must(`${name} has a tab`, `document.querySelector(".panel-tab[data-key=history]") && ${panelSays(name)}`);
    await run('document.querySelector(".panel-tab[data-key=history]").click()');
    await must(`the history of ${name}`, `${NOW} && document.querySelector(".panel-title").textContent === "${name}"`);
  };
  const confirm = async () => {
    await wait(450); // a quick click counts as the second one of a double click
    await run(`${YES}.click()`);
    await must('the answer', `!${DIALOG}.open`);
  };

  async function goBack() {
    await open('light');
    await showHistory('deployment', 'shop', 'web');
    check('one revision is "Now", and only that one has no button', await run(`${ROWS}.length > 1 && document.querySelectorAll(".panel-is-now").length === 1 && ${ROWS}.every((r) => Boolean(r.querySelector(".panel-is-now")) !== Boolean(r.querySelector("button")))`));
    check('each one has its image and says what changed', await run(`${ROWS}.every((r) => r.querySelector("code") && /What changed\\n+\\S/.test(r.innerText))`));
    await wait(2500);
    check('an open tab does not ask again and again', await run('reads === 1'));

    const wanted = await numberOf(OTHER), newest = await numberOf(NOW);
    await run(`window.kept = ${back(OTHER)}; kept.focus()`);
    await wait(1500);
    check('the redraw of each second keeps button and focus', await run('document.activeElement === kept'));
    await press('Enter');
    await must('the dialog', `${DIALOG}.open`);
    check('the title and the target', await run(`${dialogSays(`Go back to revision ${wanted} of web?`)} && ${dialogSays('Demo cluster')} && ${dialogSays('shop')}`));
    check('what will change, in words', await run(`document.querySelectorAll(".action-dialog-undo li").length > 0 && !/undefined|null/.test(${DIALOG}.innerText)`));
    check('ConfigMaps, the way of the pods, and the command', await run(`${dialogSays('ConfigMaps and Secrets do not go back')} && ${dialogSays('step by step')} && ${DIALOG}.querySelector("code").textContent.endsWith("rollout undo deployment/web --to-revision=${wanted}")`));
    check('the focus is on Cancel', await run('document.activeElement.textContent === "Cancel"'));
    await shot('rollout-dialog');
    const { uid, generation } = JSON.parse(await run(`JSON.stringify(${workload('Deployment/shop/web')})`));
    await confirm();
    check('the request has the known fields only', await run('JSON.stringify(sent)') === JSON.stringify([{ verb: 'rollback', kind: 'Deployment', ns: 'shop', name: 'web', revision: wanted, uid, generation }]));
    await sees('a toast says that it is accepted', `${TOAST}.innerText.includes("web: Kubernetes accepted the change.")`);
    await sees('the history is read again, and "Now" has a new number', `Number(${NOW}?.querySelector("h3").textContent.replace(/\\D/g, "")) > ${newest}`);
    check('the old number is gone', !await run(`${ROWS}.some((r) => r.querySelector("h3").textContent === "Revision ${wanted}")`));
    await run('document.querySelector(".panel-tab[data-key=summary]").click()');
    await sees('the summary shows the live rollout', 'document.querySelector(".panel-content > .rollout")');
    await shot('rollout-live');
    await sees('and it comes to its end', '!document.querySelector(".rollout")', 60_000);
  }

  async function heal() {
    await open('light');
    await showHistory('deployment', 'lab', 'typo');
    await run(`${back(OTHER)}.click()`);
    await must('the dialog', `${DIALOG}.open`);
    await confirm();
    await sees('going back heals lab/typo', `(w => w.generation > 1 && w.ready === w.desired && w.updated === w.desired && w.replicas === w.desired)(${workload('Deployment/lab/typo')})`, 60_000);
  }

  // Without the History tab: the first step of the problem.
  async function firstStep() {
    const STEP = 'document.querySelector(".panel-now")', GO = `${STEP}?.querySelector(".button.main")`;
    await open('light');
    await run('window.fake = () => new Promise((r) => { window.late = r; })');
    await show('deployment', 'lab', 'typo');
    await sees('while the history is read, the step says so and has no button', `${STEP}?.innerText.includes("Looking for an older version") && !${STEP}.querySelector("button") && window.late`);
    await run('window.fake = null; bench.source.history({ kind: "Deployment", ns: "lab", name: "typo" }).then((a) => { window.reads--; late(a); })');
    await sees('then the first step names the older version', `${GO}?.textContent === "Go back to revision 2 (typo:1.4.0)"`);
    await run('document.querySelector(".panel-tab[data-key=events]").click()');
    await wait(1200);
    await run('document.querySelector(".panel-tab[data-key=summary]").click()');
    await wait(1200);
    check('the history is read once', await run('reads === 1'));
    await shot('typo-first-step');
    await run('document.querySelector(".panel-other").click()');
    await sees('there are other ways, and the way back stays open', `${STEP}?.innerText.includes("Look at the name") && document.querySelector(".panel-past .panel-again")?.textContent === "Go back to revision 2 (typo:1.4.0)" && !document.querySelector(".panel-past .icon")`);
    await run('document.querySelector(".panel-past .panel-again").click()');
    await must('the dialog', `${DIALOG}.open`);
    check('the dialog is the one of the history', await run(`${dialogSays('Go back to revision 2 of typo?')} && ${dialogSays('What will change')}`));
    const { uid, generation } = JSON.parse(await run(`JSON.stringify(${workload('Deployment/lab/typo')})`));
    await confirm();
    check('with uid and generation', await run('JSON.stringify(sent)') === JSON.stringify([{ verb: 'rollback', kind: 'Deployment', ns: 'lab', name: 'typo', revision: 2, uid, generation }]));
    await sees('typo gets well, and no step is left', `${workload('Deployment/lab/typo')}.ready === 1 && !document.querySelector(".panel-steps")`, 60_000);

    await open('light');
    await show('deployment', 'lab', 'crash');
    await sees('one version only: the old steps', `document.querySelector(".panel-title").textContent === "crash" && ${GO}?.textContent === "Read the log"`);
    await run('window.fake = async () => ({ ok: false, code: "forbidden", message: "" })');
    await show('deployment', 'lab', 'forgetful');
    await sees('no right: the reason and the old steps', `${panelSays('No way back to an older version: You may not read the history')} && ${GO}?.textContent === "Copy a message"`);
    await run('window.fake = null; bench.source.act({ verb: "pause", kind: "Deployment", ns: "lab", name: "typo" })');
    await show('deployment', 'lab', 'typo');
    await sees('paused: the reason', `${panelSays('No way back to an older version: This deployment is paused.')} && ${GO}?.textContent === "Copy the name"`);
  }

  async function changedMeanwhile() {
    await open('light');
    await showHistory('deployment', 'shop', 'cart');
    await run(`${back(OTHER)}.click()`);
    await must('the dialog', `${DIALOG}.open && !${YES}.disabled`);
    await run('bench.source.act({ verb: "restart", kind: "Deployment", ns: "shop", name: "cart" }); sent.length = 0');
    await sees('a change while the dialog is open turns the button off', `${YES}.disabled && ${dialogSays('Look at the history again.')}`);
    await run(`${YES}.click()`);
    check('nothing is sent', await run('sent.length === 0'));
    await press('Escape');
    await sees('the list behind it is new again, and works', `!${DIALOG}.open && ${back(OTHER)} && !${back(OTHER)}.disabled && !document.getElementById("panel-no-way-back")`);
    await run(`${back(OTHER)}.click()`);
    await must('the dialog', `${DIALOG}.open`);
    await run(`{ const w = ${workload('Deployment/shop/cart')}; bench.store.apply({ kind: 'workload', type: 'SET', object: { ...w, uid: 'another' } }); }`);
    await sees('the same name with another uid too', `${YES}.disabled && ${dialogSays('Look at the history again.')}`);
  }

  async function pause() {
    await open('light');
    await show('deployment', 'shop', 'cart');
    await must('the button', `${footer('Pause')} && ${panelSays('cart')}`);
    await run(`${footer('Pause')}.click()`);
    await must('the dialog', `${DIALOG}.open`);
    check('pause: what it means, and the command', await run(`${dialogSays('Running pods stay as they are. Changes wait')} && ${DIALOG}.querySelector("code").textContent.endsWith("rollout pause deployment/cart")`));
    await confirm();
    await sees('then it is paused, and the button is "Resume"', `${footer('Resume')} && ${footer('Restart')}.disabled && /[Pp]aused/.test(document.querySelector(".panel-content").innerText)`);
    await run('document.querySelector(".panel-tab[data-key=history]").click()');
    await sees('paused: nobody can go back, and the reason is there', `${back(OTHER)}?.disabled && ${panelSays('is paused. Resume it')}`);
    await run(`${footer('Resume')}.click()`);
    await must('the dialog', `${DIALOG}.open`);
    check('resume: what it means, and the command', await run(`${dialogSays('Changes that waited start now.')} && ${DIALOG}.querySelector("code").textContent.endsWith("rollout resume deployment/cart")`));
    await confirm();
    await sees('then all is as before', `${footer('Pause')} && ${back(OTHER)} && !${back(OTHER)}.disabled`);
    check('both requests have no extra fields', await run('JSON.stringify(sent)') === JSON.stringify(['pause', 'resume'].map((verb) => ({ verb, kind: 'Deployment', ns: 'shop', name: 'cart' }))));
  }

  async function answers() {
    await open('light');
    await run('window.fake = async () => ({ ok: false, code: "forbidden", message: "no" })');
    await show('deployment', 'shop', 'web', 'history');
    await sees('forbidden has its text', panelSays('You may not read the history in this cluster.'));
    await run('window.fake = async () => ({ ok: false, code: "unreachable", message: "" })');
    await show('statefulset', 'shop', 'db', 'history');
    await sees('a silent cluster has a button', '[...document.querySelectorAll("#panel button")].some((b) => b.textContent === "Try again")');
    await run('window.fake = null; [...document.querySelectorAll("#panel button")].find((b) => b.textContent === "Try again").click()');
    await sees('and it reads again', NOW);
    await run('window.fake = () => new Promise((r) => { window.late = r; })');
    await show('deployment', 'shop', 'web', 'history');
    await sees('it says that it reads', panelSays('Reading the history...'));
    await run(`window.old = late; window.fake = null`);
    await show('deployment', 'shop', 'cart', 'history');
    await must('the history of cart', NOW);
    await run(`old({ ok: true, history: { uid: ${workload('Deployment/shop/web')}.uid, generation: 1, more: false, revisions: [{ revision: 77, name: 'x', hash: 'x', created: null, current: true, cause: '', images: ['web:77'], changes: [], undo: [] }] } })`);
    await wait(300);
    check('a late answer about another workload is not shown', await run(`!${panelSays('Revision 77')}`));

    // Many changes: some are shown, the rest opens and stays open.
    const changes = Array.from({ length: 12 }, (_, i) => ({ what: 'env', op: 'added', container: 'app', name: `A_VERY_LONG_NAME_OF_A_VARIABLE_NUMBER_${i}`, from: '', to: '' }));
    await run(`window.fake = async (q, read) => { const a = await read(q); a.history.more = true; a.history.revisions.forEach((r) => { r.changes = r.undo = ${JSON.stringify(changes)}; r.cause = 'a-word-without-any-space-'.repeat(8); }); return a; }`);
    await show('daemonset', 'shop', 'log-agent', 'history');
    await sees('many changes: "and 8 more"', `document.querySelector(".panel-more summary")?.textContent === "and 8 more" && ${panelSays('There are older ones too.')}`);
    await run('document.querySelector(".panel-more summary").focus()');
    await press('Enter');
    await wait(1500);
    check('it opens with the keyboard and stays open', await run('document.querySelector(".panel-more").open && document.activeElement.matches(".panel-more summary")'));
    await run(`${back(OTHER)}.click()`);
    await must('the dialog', `${DIALOG}.open`);
    await run('document.querySelector("#dialog .panel-more summary").click()');
    await wait(1500);
    check('also in the dialog', await run('document.querySelector("#dialog .panel-more").open'));
    check('OnDelete says who replaces the pods', await run(dialogSays('Pods are replaced only when you delete them.')));
  }

  async function look() {
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    for (const theme of ['light', 'dark']) for (const [width, height] of [[1280, 800], [390, 844], [320, 700]]) {
      await size(width, height);
      await open(theme);
      await showHistory('deployment', 'shop', 'web');
      const fits = (id) => `(p => p.scrollWidth <= p.clientWidth && document.documentElement.scrollWidth <= innerWidth && [...p.querySelectorAll("button, h2, h3, code")].every((b) => !b.offsetWidth || b.getBoundingClientRect().right <= innerWidth + 1))(document.getElementById("${id}"))`;
      check(`${theme}: the history fits at ${width}`, await run(fits('panel')));
      check('motion off: nothing moves in it', await run('document.getAnimations().filter((a) => a.effect.target.closest("#panel")).length === 0'));
      await shot(`history-${width}-${theme}`);
      await run(`${back(OTHER)}.click()`);
      await must('the dialog', `${DIALOG}.open && ${DIALOG}.getAnimations().length === 0`);
      check(`${theme}: the dialog fits at ${width}`, await run(fits('dialog')));
      await shot(`history-dialog-${width}-${theme}`);
    }
    await send('Emulation.setEmulatedMedia', { features: [] });
  }

  async function readOnly() {
    await size(1280, 900);
    await send('Page.navigate', { url: 'about:blank' });
    await send('Page.navigate', { url: `${file}#n=18&readonly&light` });
    await must('the read-only cluster', 'window.bench?.store.status.phase === "live"');
    await run(`bench.source.history = async () => ({ ok: true, history: { uid: ${workload('Deployment/shop/web')}.uid, generation: ${workload('Deployment/shop/web')}.generation, more: false, revisions: [2, 1].map((revision) => ({ revision, name: 'web-' + revision, hash: '', created: null, current: revision === 2, cause: '', images: ['web:' + revision], changes: [], undo: [] })) } })`);
    await show('deployment', 'shop', 'web', 'history');
    await must('the history', back(OTHER));
    await run(`${back(OTHER)}.click()`);
    await must('the lock box', 'document.querySelector(".action-dialog-unlock button")');
    await run('Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text) => { window.copied = text; } } })');
    await run('document.querySelector(".action-dialog-unlock button").click()');
    await sees('the command that allows changes can be copied', 'window.copied === "./kubequarium -allow-write fixture-readonly" && document.querySelector(".action-dialog-unlock button").innerText === "Copied"');
    await shot('readonly-dialog');
    await sees('read-only: the command, but no confirm button', `${DIALOG}.open && !${YES}.checkVisibility() && ${dialogSays('This cluster is read-only here')} && ${dialogSays('--to-revision=1')}`);
  }

  await size(1280, 900);
  const parts = { goBack, heal, firstStep, changedMeanwhile, pause, answers, look, readOnly };
  for (const [name, part] of Object.entries(parts)) if (!process.argv[3] || process.argv[3].split(',').includes(name)) await part();
});
process.exit(passed ? 0 : 1);
