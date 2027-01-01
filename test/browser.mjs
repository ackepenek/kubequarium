// Opens dist/index.html as a file in headless Chrome: the demo starts, shows every state and takes all three actions.
// Usage: node test/browser.mjs OUTPUT_FOLDER [PAGE]
import { resolve } from 'node:path';
import { inChrome } from './chrome.mjs';
import { STATES } from '../web/state.js';

const page = `file://${resolve(process.argv[3] || 'dist/index.html')}`;
const passed = await inChrome(async ({ send, run, until, press, size, shot, check }) => {
  const is = async (name, expression, ms) => check(name, await until(expression, ms));
  const text = (selector) => `(document.querySelector(${JSON.stringify(selector)})?.innerText ?? '')`;
  const click = (selector) => run(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const go = async (hash) => run(`location.hash = ${JSON.stringify(hash)}`);

  await size(1280, 800);
  await send('Page.navigate', { url: page });
  await is('the demo starts by itself', 'document.body.dataset.phase === "live" && document.body.dataset.screen !== "picker" && document.querySelector(".boxes-pod")');
  await shot('1-overview');

  // Every state can be seen, sooner or later
  await run('window.seen = new Set(); window.look = setInterval(() => document.querySelectorAll(".lists-state").forEach((cell) => seen.add(cell.innerText.trim())), 50)');
  await go('#c=demo:&v=pods');
  for (const { label } of Object.values(STATES)) await is(`the demo shows "${label}"`, `[...seen].some((cell) => cell.startsWith(${JSON.stringify(label)}))`, 45_000);
  await run('clearInterval(look)');
  await shot('2-pods');

  // The shortcuts
  for (const [key, name] of Object.entries({ w: 'workloads', p: 'pods', s: 'services', n: 'nodes', e: 'events', o: 'overview' })) {
    await press('g', key);
    await is(`g ${key} opens ${name}`, `location.hash.includes('v=${name}') || ('${name}' === 'overview' && !location.hash.includes('v='))`);
  }
  await press('/');
  await is('/ goes to the search', 'document.activeElement.matches("#topbar input")');
  await press('g', 'w');
  check('letters in the search are text', await run('document.activeElement.value === "gw"'));
  await press('Escape', 'Escape');
  await run('document.activeElement.blur()');
  await press('?');
  await is('? opens the help', 'document.getElementById("help").open');
  await shot('3-help');
  await press('g', 'w');
  check('no shortcut works behind the help', await run('!location.hash.includes("v=workloads")'));
  await click('#help input');
  await press('Escape');
  await is('Esc closes the help', '!document.getElementById("help").open');
  await run('document.activeElement.blur()');
  await press('g', 'w');
  check('with the switch off, letters do nothing', await run('!location.hash.includes("v=workloads")'));
  await press('?');
  check('also not "?"', await run('!document.getElementById("help").open'));
  await click('.topbar-help'); await click('#help input'); await press('Escape');

  // Walking with the keyboard
  await go('#c=demo:&v=pods');
  await until('document.querySelector(".lists-open")');
  const at = 'document.activeElement.dataset?.id';
  await press('j');
  await is('j goes to the first row', `${at}`);
  const first = await run(at);
  await press('j');
  await is('j goes to the next row', `${at} && ${at} !== ${JSON.stringify(first)}`);
  await press('k');
  await is('k goes back', `${at} === ${JSON.stringify(first)}`);
  await press('Enter');
  await is('Enter opens the panel and gives it the focus', 'document.activeElement.closest("#panel")');
  for (const [key, tab] of [['l', 'Logs'], ['v', 'Events'], ['s', 'Summary']]) {
    await press(key);
    await is(`${key} opens ${tab}, and the focus stays in the panel`, `${text('#panel [aria-selected=true]')}.startsWith('${tab}') && document.activeElement.closest('#panel')`);
  }
  await run('getSelection().selectAllChildren(document.querySelector("#panel .long-name"))');
  check('a long name is copied in one line', await run(`{ const data = new DataTransfer(), copy = new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }); document.querySelector('#panel .long-name').dispatchEvent(copy); !copy.defaultPrevented || data.getData('text/plain') === document.querySelector('#panel .long-name').textContent; }`));
  await press('Escape');
  await is('Esc closes the panel and goes back to the row', `document.getElementById('panel').hidden && ${at} === ${JSON.stringify(first)}`);

  // The three actions
  const change = async (name, place, button, isDone) => {
    await go(place);
    await until(`[...document.querySelectorAll('.panel-actions .button')].some((b) => b.innerText.trim() === '${button}')`);
    await run(`[...document.querySelectorAll('.panel-actions .button')].find((b) => b.innerText.trim() === '${button}').click()`);
    if (button === 'Scale') await click('#dialog [aria-label*="ore"]');
    await shot(`4-${button.split(' ')[0].toLowerCase()}`);
    await click('.action-dialog-buttons .button:last-child');
    await is(`${name}: accepted`, `!document.getElementById('dialog').open && /accepted the change/.test(${text('#toast')})`);
    if (button !== 'Delete pod') check(`${name}: the toast does not cover the panel`, await run('document.querySelector(".toast").getBoundingClientRect().right <= document.getElementById("panel").getBoundingClientRect().left'));
    await is(`${name}: done`, isDone, 45_000);
  };
  const demo = '#c=demo:&v=workloads&sel=';
  await go('#c=demo:&v=workloads');
  await until('document.querySelector(".lists-open")');
  const id = await run('[...document.querySelectorAll("tr")].find((r) => /Deployment/.test(r.innerText) && /\\b(\\d+) of \\1 ready/.test(r.innerText)).querySelector(".lists-open").dataset.id');
  const [, ns, name] = id.split('/');
  await change('scale', `${demo}deployment/${ns}/${name}`, 'Scale', `/\\bDone\\b/.test(${text('#panel')})`);
  await change('restart', `${demo}deployment/${ns}/${name}`, 'Restart', `/\\bDone\\b/.test(${text('#panel')})`);
  await go(`#c=demo:&v=pods&ns=${ns}`);
  await until('document.querySelector("h1").innerText === "Pods" && document.querySelector(".lists-open")');
  const pod = await run(`[...document.querySelectorAll('.lists-open')].map((l) => l.dataset.id).find((i) => i.startsWith(${JSON.stringify(`${ns}/${name}`)}))`);
  await change('delete', `#c=demo:&v=pods&ns=${ns}&sel=pod/${pod}`, 'Delete pod', `![...document.querySelectorAll('.lists-open')].some((l) => l.dataset.id === ${JSON.stringify(pod)} && !l.closest('.lists-gone'))`);

  await size(390, 844);
  await go('#c=demo:');
  await is('no sideways scroll on a phone', 'document.querySelector(".overview-place") && document.documentElement.scrollWidth <= innerWidth');
  await shot('5-phone');
});
process.exit(passed ? 0 : 1);
