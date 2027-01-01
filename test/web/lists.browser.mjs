// Opens bench.html in headless Chrome: the menu of a row, the selection, the bar and the dialog for many objects.
// Usage: node test/web/lists.browser.mjs OUTPUT_FOLDER [PAGE] [PART]
// PAGE is made by "node build.mjs --bench --out DIR". Default: OUTPUT_FOLDER/bench.html
// PART: rows, bulk, safety or look (the screenshots). Default: all.
import { resolve } from 'node:path';
import { inChrome, wait } from '../chrome.mjs';

const file = `file://${resolve(process.argv[3] || `${process.argv[2]}/bench.html`)}`;
const wants = (part) => !process.argv[4] || process.argv[4] === part;

const passed = await inChrome(async ({ send, run, until, size, shot, check }) => {
  const sees = async (name, expression) => check(name, await until(expression));
  const must = async (what, expression) => { if (!await until(expression)) throw new Error(`waited too long: ${what}`); };
  const open = async (hash) => {
    await send('Page.navigate', { url: 'about:blank' });
    await send('Page.navigate', { url: `${file}#${hash}` });
    await must(hash, 'window.bench && document.querySelector(".lists-open")');
  };
  const CODES = { Enter: 13, Escape: 27, ' ': 32, ArrowDown: 40, ArrowRight: 39, ArrowLeft: 37, m: 77 };
  const key = async (name, modifiers = 0) => {
    const event = { key: name, code: name === ' ' ? 'Space' : name, windowsVirtualKeyCode: CODES[name], modifiers };
    await send('Input.dispatchKeyEvent', { type: 'keyDown', ...event, ...(name.length === 1 && { text: name }), ...(name === 'Enter' && { text: '\r' }) });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
  };
  const mouse = async (expression, { button = 'left', modifiers = 0 } = {}) => {
    await run(`(${expression}).scrollIntoView({ block: "center" })`);
    const [x, y] = await run(`(b => [b.x + b.width / 2, b.y + b.height / 2])((${expression}).getBoundingClientRect())`);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button, clickCount: 1, modifiers });
  };
  const SHIFT = 8;
  const rowOf = (name) => `[...document.querySelectorAll("tbody tr")].find((row) => row.querySelector(".lists-open").dataset.id.split("/").pop().startsWith("${name}"))`;
  const boxOf = (name) => `${rowOf(name)}.querySelector(".lists-pick input")`, actOf = (name) => `${rowOf(name)}.querySelector(".lists-act button")`;
  const nth = (n) => `document.querySelectorAll(".lists-pick input")[${n}]`; // 0 is the box in the head
  const DIALOG = 'document.querySelector("dialog.bulk:not(.drain)")', BAR = 'document.querySelector(".bulk-bar")', MENU = 'document.querySelector(".pop-menu")';
  const picked = '[...document.querySelectorAll("tr[data-picked] .lists-open")].map((link) => link.dataset.id.split("/").pop())';
  const items = `[...${MENU}.querySelectorAll("[role=menuitem]")].map((item) => item.dataset.key).join()`;
  const YES = `${DIALOG}.querySelector(".action-dialog-buttons .button:last-child")`, NO = `${DIALOG}.querySelector(".action-dialog-buttons .button:nth-child(2)")`;
  const says = (text) => `${DIALOG}.innerText.includes(${JSON.stringify(text)})`;
  const states = `[...${DIALOG}.querySelectorAll("li")].map((li) => li.dataset.state || "").join()`;
  // Counts what reaches the source. With hold each answer waits for reply().
  const spy = (hold = false) => run(`{ const source = bench.source, act = source.act; window.sent = []; source.act = (a) => { sent.push(a); return ${hold} ? new Promise((r) => { window.reply = r; }) : act(a); }; }`);
  const pick = async (...names) => { for (const name of names) await run(`${boxOf(name)}.click()`); };
  const ask = async (verb) => {
    await run(`${BAR}.querySelector("[data-key=${verb}]").click()`);
    await must(`dialog ${verb}`, `${DIALOG}.open`);
  };

  async function testRows() {
    await open('n=18&v=workloads&key=k');
    check('each row has a button with a word', await run('[...document.querySelectorAll("tbody tr")].every((row) => row.querySelector(".lists-act").innerText.trim() === "Actions")'));
    await mouse(actOf('web'));
    await sees('it opens the one menu, and not the panel', `${MENU} && ${items} === "details,history,scale,restart,pause" && !bench.nav.get().sel`);
    await key('Escape');
    await sees('Esc closes it, and the focus goes back', `!${MENU} && document.activeElement === ${actOf('web')}`);
    await mouse(`${rowOf('web')}.querySelector(".lists-name")`, { button: 'right' });
    await sees('the right button opens it too', `${MENU} && ${items}.startsWith("details,history")`);
    await key('Escape');
    await run(`${rowOf('web')}.querySelector(".lists-open").focus()`);
    await key('m');
    await sees('and the letter m', `Boolean(${MENU})`);
    await key('Escape');
    await key('ArrowRight');
    check('the arrow goes to the button of the row', await run(`document.activeElement === ${actOf('web')}`));
    await key('ArrowDown');
    check('down stays in the column', await run('document.activeElement.closest(".lists-act") !== null'));

    await open('n=18&v=services&f=problems');
    check('services have a filter for problems', await run('document.querySelector("[data-key=f-problems]").getAttribute("aria-pressed") === "true" && [...document.querySelectorAll("td.lists-pods")].every((cell) => /^None$|^0 of/.test(cell.innerText))'));
    check('services have no boxes', await run('!document.querySelector(".lists-pick")'));
    await mouse('document.querySelector(".lists-act button")');
    await sees('a service has its menu', `${MENU} && ${items} === "details"`);

    await open('n=18&v=events');
    const event = (id, count) => run(`bench.store.apply({ kind: "event", type: "SET", object: { id: "${id}", time: new Date().toISOString(), ns: "shop", kind: "Pod", name: "gone-1", reason: "BackOff", message: "Back-off restarting failed container", count: ${count}, warning: true } })`);
    await event('x1', 2);
    await event('x2', 3);
    await sees('events of one object with one reason are one row', `[...document.querySelectorAll("tbody tr")].filter((row) => row.innerText.includes("gone-1")).length === 1 && ${rowOf('BackOff')} && document.querySelector('[data-id="Pod/shop/gone-1/BackOff"]').closest("tr").querySelector(".lists-count").innerText === "5"`);
    check('in plain words, with the word of Kubernetes', await run('/Keeps stopping.*BackOff/.test(document.querySelector(\'[data-id="Pod/shop/gone-1/BackOff"]\').closest("tr").innerText.replace(/\\s+/g, " "))'));
    check('an object that is gone has no actions', await run('document.querySelector(\'[data-id="Pod/shop/gone-1/BackOff"]\').closest("tr").querySelector(".lists-act").innerText.trim() === "Gone"'));
  }

  async function testBulk() {
    await open('n=18&v=pods&key=k');
    await mouse(nth(2));
    await mouse(nth(5), { modifiers: SHIFT });
    await sees('shift takes the range', `${picked}.length === 4 && ${BAR}.innerText.includes("4 selected") && !String(getSelection())`);
    check('a box opens nothing', await run('!bench.nav.get().sel'));
    check('the head box shows "some"', await run(`${nth(0)}.indeterminate`));
    await mouse(nth(0));
    await sees('the head box takes all', `${picked}.length === document.querySelectorAll("tbody tr").length && ${nth(0)}.checked`);
    await mouse(nth(0));
    await sees('and gives all back, and the bar goes', `${picked}.length === 0 && ${BAR}.hidden`);
    await run('document.querySelectorAll(".lists-open")[1].focus()');
    await key(' ');
    await key('ArrowDown');
    await key('ArrowDown');
    await key(' ', SHIFT);
    await sees('space selects, and with shift a range', `${picked}.length === 3`);
    await key('Escape');
    await sees('Esc clears the selection', `${picked}.length === 0 && ${BAR}.hidden`);

    await open('n=18&v=workloads&key=k');
    check('a job cannot be selected', await run('[...document.querySelectorAll("tbody tr")].every((row) => row.querySelector(".lists-pick input").disabled === /Job/.test(row.querySelector(".lists-kind").innerText))'));
    await spy();
    await pick('web', 'fail-forbidden', 'migrate');
    await ask('restart');
    check('the dialog lists all, with cluster and namespaces', await run(`${says('Restart 3 workloads?')} && ${says('fixture-cluster')} && ${says('shop and zz-answers')} && ${DIALOG}.querySelectorAll("li").length === 3 && document.activeElement === ${NO}`));
    await wait(450);
    await mouse(YES);
    await sees('it goes on after an error', `${states}.split(",").sort().join() === "accepted,accepted,failed"`);
    check('one request for each, with the known fields only', await run('sent.length === 3 && sent.every((a) => Object.keys(a).sort().join() === "kind,name,ns,verb")'));
    check('it says how it went', await run(`${says('2 accepted, 1 failed.')} && ${says('Your user may not do this.')} && document.activeElement === ${NO}`));
    await run(`${NO}.click()`);
    await sees('what failed stays selected', `!${DIALOG}.open && ${picked}.join() === "fail-forbidden"`);

    await open('n=22&v=pods&key=k');
    await spy();
    await pick('debug-shell');
    const others = await run('[...bench.store.pods.values()].filter((p) => p.ownerKind !== "Pod" && p.ownerKind !== "Node" && p.phase !== "Terminating").slice(0, 4).map((p) => p.name)');
    await pick(...others);
    await ask('delete');
    check('a pod that nobody makes again needs a tick', await run(`${YES}.disabled && ${says('I know that debug-shell will not come back')}`));
    await run(`${DIALOG}.querySelector("input").click()`);
    const uids = await run(`["debug-shell", ...${JSON.stringify(others)}].map((name) => [...bench.store.pods.values()].find((p) => p.name === name).uid).sort().join()`);
    await run(`${YES}.click()`);
    await sees('five pods go with one dialog', `${says('5 accepted.')}`);
    check('each with its uid', await run('sent.map((a) => a.uid).sort().join()') === uids);
  }

  async function testSafety() {
    await open('n=22&v=pods&key=k');
    await spy(true);
    const names = await run('[...bench.store.pods.values()].filter((p) => p.ownerKind === "Deployment" && p.phase !== "Terminating").slice(0, 4).map((p) => p.name)');
    await pick(...names);
    await ask('delete');
    await run(`${YES}.click()`);
    await sees('the button is "Stop" while it sends', `${NO}.textContent === "Stop" && sent.length === 1`);
    await key('Escape');
    check('Esc stops, and does not close', await run(`${DIALOG}.open && ${NO}.textContent === "Stopping..."`));
    await run('reply({ ok: true, generation: null })');
    await sees('after "Stop" nothing is sent', `${says('1 accepted, 3 not sent.')} && sent.length === 1`);
    await run(`${NO}.click()`);
    await sees('the rest stays selected', `!${DIALOG}.open && ${picked}.length === 3`);

    await ask('delete');
    const second = await run(`[...${DIALOG}.querySelectorAll("li")][1].dataset.key`);
    await run(`${YES}.click()`);
    await must('the first request', 'sent.length === 2');
    await run(`{ const pod = bench.store.pods.get("${second}"); bench.store.apply({ kind: "pod", type: "SET", object: { ...pod, uid: "another" } }); reply({ ok: true, generation: null }); }`);
    await sees('a pod that was replaced is skipped', `${states} === "accepted,skipped,sending" && ${says('took its place')}`);
    await run('bench.nav.go({ context: "fixture-readonly", ns: "", sel: null })');
    await sees('another cluster closes the dialog', '!document.querySelector("dialog.bulk:not(.drain)[open]") && bench.store.status.phase === "live"');
    await run('window.before = sent.length; reply({ ok: true, generation: null })');
    await sees('the end is told, with the name of the old cluster', 'document.getElementById("toast").innerText.includes("Delete in fixture: 2 accepted, 1 skipped.")');
    check('and nothing more was sent', await run('sent.length === before'));
    check('the selection is gone', await run(`${picked}.length === 0 && ${BAR}.hidden`));

    await must('rows', 'document.querySelector("tbody .lists-pick input:not(:disabled)")');
    await run(`${nth(1)}.click()`);
    await ask('delete');
    check('read-only: no confirm button, but the command that unlocks', await run(`!${YES}.checkVisibility() && ${says('-allow-write')} && ${says('Copy commands')}`));

    await open('n=22&v=pods&key=k');
    await spy(true);
    await pick(...names);
    await ask('delete');
    await run(`${YES}.click()`);
    await must('the first request', 'sent.length === 1');
    await run('bench.nav.go({ view: "nodes" })');
    await run('reply({ ok: true, generation: null })');
    await sees('another view stops it', 'document.getElementById("toast").innerText.includes("1 accepted, 3 not sent.") && sent.length === 1 && !document.querySelector("dialog.bulk:not(.drain)")');

    await open('n=22&v=pods&key=k');
    await pick(...names);
    await run(`bench.nav.go({ q: ${JSON.stringify(names[0])} })`);
    await sees('the bar tells about rows that a search hides', `${BAR}.innerText.includes("4 selected") && ${BAR}.innerText.includes("3 not shown now")`);
    await ask('delete');
    check('and the dialog too', await run(says('3 of the 4 you selected are not shown in the list now.')));
    await run(`bench.store.apply({ kind: "pod", type: "DELETED", object: { id: [...bench.store.pods.values()].find((p) => p.name === "${names[1]}").id } })`);
    await sees('a pod that vanishes is left out, with the reason', `${says('Delete 3 pods?')} && ${says('Left out (1)')} && ${says('It does not exist any more.')}`);
    await run('bench.store.apply({ kind: "cluster", type: "ERROR", object: { code: "unreachable", text: "timeout" } })');
    await sees('old data turns the button off', `${YES}.disabled && ${says('The data is old')}`);
    await key('Escape');
    await sees('and the bar too', `!${DIALOG}.open && ${BAR}.innerText.includes("3 selected") && ${BAR}.innerText.includes("1 went away") && ${BAR}.querySelector("[data-key=delete]").disabled`);
    await run('bench.nav.go({ q: "", ns: "shop" })');
    await sees('another namespace clears the selection', `${picked}.length === 0 && ${BAR}.hidden`);
  }

  async function takePictures() {
    const still = () => must('it stands still', 'document.getAnimations().filter((a) => a instanceof CSSTransition).length === 0');
    for (const theme of ['light', 'dark']) {
      for (const [width, height] of [[1400, 850], [390, 844]]) {
        await size(width, height);
        for (const view of ['workloads', 'pods', 'services', 'events']) {
          await open(`source=demo&v=${view}&${theme}`);
          await wait(300);
          if (view === 'pods' || view === 'workloads') { await run(`${nth(2)}.click(); ${nth(4)}.click()`); await must('bar', `!${BAR}.hidden`); }
          await still();
          await shot(`lists-${view}-${theme}-${width}`);
        }
        await open(`n=22&v=pods&key=k&${theme}`);
        await pick('debug-shell', 'web', 'kube', 'crash');
        await ask('delete');
        await still();
        await shot(`lists-delete-${theme}-${width}`);
        await open(`n=18&v=workloads&key=k&${theme}`);
        await pick('web', 'fail-forbidden', 'migrate');
        await ask('restart');
        await run(`${YES}.click()`);
        await must('the end', says('1 failed'));
        await shot(`lists-sent-${theme}-${width}`);
      }
    }
    await size(1024, 800);
    await open('source=demo&v=workloads&light&sel=deployment/shop/web');
    await run(`${nth(2)}.click()`);
    await still();
    await shot('lists-panel-1024');
    await size(1400, 850);
    await open('source=demo&v=pods&light&sel=pod/shop/debug-shell');
    await run(`${actOf('debug-shell')}.click()`);
    await still();
    await shot('lists-panel-1400');
    await open('n=22&v=pods&readonly&light');
    await pick('debug-shell', 'web');
    await ask('delete');
    await still();
    await shot('lists-readonly');
  }

  await size(1400, 850);
  if (wants('rows')) await testRows();
  if (wants('bulk')) await testBulk();
  if (wants('safety')) await testSafety();
  if (wants('look')) await takePictures();
});
process.exit(passed ? 0 : 1);
