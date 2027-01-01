// Opens bench.html in headless Chrome: the frame, the address, the connection states and the drawings.
// Usage: node test/web/foundation.browser.mjs OUTPUT_FOLDER [PAGE]
// PAGE is made by "node build.mjs --bench --out DIR". Default: OUTPUT_FOLDER/bench.html
import { resolve } from 'node:path';
import { inChrome } from '../chrome.mjs';

const file = `file://${resolve(process.argv[3] || `${process.argv[2]}/bench.html`)}`;

const passed = await inChrome(async ({ send, run, until, size, shot, check }) => {
  const is = async (name, expression) => check(name, await until(expression));
  const open = async (hash, ready = 'document.body.dataset.phase') => {
    await send('Page.navigate', { url: 'about:blank' });
    await send('Page.navigate', { url: `${file}#${hash}` });
    await until(`location.protocol === 'file:' && document.readyState === 'complete' && ${ready}`);
  };
  const view = 'bench.nav.get().view';

  await size(1280, 800);
  for (const n of [18, 300]) {
    await open(`n=${n}&light`);
    await is(`${n} pods are in the store`, `bench.store.pods.size === ${n}`);
    await shot(`bench-${n}`);
  }
  check('one wheel, and no border in the bar', await run('[...document.querySelectorAll(".wheel")].filter((w) => w.checkVisibility()).length === 1 && [...document.querySelectorAll("#topbar :is(button, input)")].every((b) => ["rgba(0, 0, 0, 0)"].includes(getComputedStyle(b).borderTopColor) || getComputedStyle(b).borderTopWidth === "0px")'));
  check('each button of the bar has a name and a title', await run('[...document.querySelectorAll("#topbar button.icon-only")].every((b) => b.ariaLabel && b.title)'));
  check('the page has its own icon', await run('document.querySelector("link[rel=icon]").href.startsWith("data:image/svg+xml,")'));
  for (const [i, name] of ['overview', 'map', 'workloads', 'pods', 'services', 'configmaps', 'nodes', 'events'].entries()) {
    await run(`document.querySelectorAll('#menu-items a')[${i}].click()`);
    await is(`view ${name}`, `${view} === '${name}' && document.getElementById('view').innerText.length`);
  }
  await run('history.back()');
  await is('back goes to the last view', `${view} === 'nodes'`);
  await run('bench.nav.go({ sel: { kind: "pod", ns: "shop", name: "x" } })');
  await is('a selection opens the panel', '!document.getElementById("panel").hidden');
  await run('history.back()');
  await is('back closes the panel', 'document.getElementById("panel").hidden');

  await run('location.hash = "#key=secret"');
  await is('a pasted key keeps the place', 'bench.nav.key() === "secret" && bench.nav.get().view === "nodes" && !location.hash.includes("secret")');
  await run('window.old = true; location.reload()');
  await is('reload keeps the place and the key', '!window.old && ' + 'bench.nav.key() === "secret" && bench.nav.get().view === "nodes" && bench.store.pods.size === 300');

  for (const state of ['live', 'loading', 'partly', 'stale', 'noanswer', 'down', 'login']) {
    await open(`state=${state}`);
    await is(`state ${state}`, `document.body.dataset.phase === '${state}'`);
  }
  await open('state=namespace');
  await is('state namespace', 'document.body.dataset.phase === "namespace"');
  await run('bench.nav.go({ ns: "shop" })');
  await is('the chosen namespace is read alone', 'bench.source.ns === "shop" && bench.store.status.phase === "live" && [...bench.store.pods.values()].every((p) => p.ns === "shop")');
  await open('state=namespace&ns=shop');
  await is('after a reload it is not asked again', 'bench.source.ns === "shop" && bench.store.status.phase === "live"');

  await open('state=picker', 'document.body.dataset.screen');
  await is('without a cluster there is only the picker', 'document.body.dataset.screen === "picker" && !document.getElementById("topbar").checkVisibility() && !window.bench.source');
  await open('c=nope', 'document.body.dataset.screen');
  await is('an unknown cluster shows the picker', 'document.body.dataset.screen === "picker"');
  await open('source=demo');
  await is('the demo opens', 'bench.source.demo && bench.store.status.phase === "live"');

  await open('n=18');
  for (const change of ['add', 'remove', 'crash', 'ready', 'many']) await run(`bench.change("${change}")`);
  await is('changes arrive', 'bench.store.pods.size === 19');

  for (const width of [320, 390, 800, 1100, 1440]) {
    await size(width, 800);
    await is(`no sideways scroll at ${width}`, 'document.documentElement.scrollWidth <= innerWidth');
  }
  await size(390, 844); await shot('bench-phone');

  for (const theme of ['light', 'dark']) for (const scale of [1, 2, 3]) {
    await size(1280, 1500, scale);
    await open(`figures&${theme}`, 'document.querySelector("svg") && document.fonts.status === "loaded"');
    await shot(`figures-${theme}-${scale}x`);
  }
});
process.exit(passed ? 0 : 1);
