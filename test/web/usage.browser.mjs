// Opens bench.html in headless Chrome: CPU and memory on the boxes, the ships, the list and the panel.
// Usage: node test/web/usage.browser.mjs OUTPUT_FOLDER. It has bench.html, made by "node build.mjs --bench --out DIR".
import { resolve } from 'node:path';
import { inChrome, wait } from '../chrome.mjs';

const file = `file://${resolve(process.argv[2])}/bench.html`;

const passed = await inChrome(async ({ send, run, until, size, shot, check }) => {
  const open = async (hash, ready) => {
    await send('Page.navigate', { url: 'about:blank' });
    await send('Page.navigate', { url: `${file}#${hash}` });
    check(`${hash} opens`, await until(`window.bench?.store.usage && ${ready}`));
  };
  const box = (name) => `[...document.querySelectorAll('#view .boxes-pod')].find((b) => b.getAttribute('aria-label').startsWith('${name}'))`;
  const height = (name, part) => `${box(name)}.querySelector('${part}').getBoundingClientRect().height`;
  await size(1280, 900);

  await open('n=18&light', box('migrate'));
  await wait(1000); // the boxes fill up
  check('a box is as full as its memory', await run(`(r => r > .8 && r < .95)(${height('migrate', '.lv')} / ${height('migrate', '.fr')})`));
  check('a full box sweats, others do not', await run(`getComputedStyle(${box('migrate')}.querySelector('.sw')).display === 'block' && [...document.querySelectorAll('#view .boxes-pod .sw')].filter((s) => getComputedStyle(s).display !== 'none').length === 1`));
  check('readers hear it', await run(`${box('migrate')}.getAttribute('aria-label').endsWith('close to its memory limit')`));
  check('it is not in the list of problems', await run('![...document.querySelectorAll(".overview-row")].some((r) => r.textContent.includes("migrate"))'));
  await run(`[...Array(20)].some(() => { if (/almost full/.test(document.querySelector('.guide h2').textContent)) return true; document.querySelector('.guide-next').click(); })`);
  check('the gull tells it', await run('/migrate is almost full/.test(document.querySelector(".guide h2").textContent)'));
  await shot('usage-overview');
  await run('document.querySelector(".guide-go").click()');
  check('the gull opens the pod', await until('/Close to its memory limit/.test(document.querySelector("#panel").innerText)'));
  check('the panel has a bar for memory and for CPU', await run('document.querySelectorAll("#panel .panel-bar").length === 2'));
  await wait(400);
  await shot('usage-panel');

  for (const theme of ['light', 'dark']) {
    await open(`n=300&v=nodes&${theme}`, 'document.querySelectorAll(".nodes-card").length > 3');
    await wait(1000);
    check(`${theme}: a loaded ship lies deeper`, await run(`(depth => depth('node-1') > depth('node-a'))((name) => new DOMMatrix(getComputedStyle([...document.querySelectorAll('.nodes-card')].find((c) => c.querySelector('.nodes-open').textContent === name).querySelector('.nodes-ship')).transform).f)`));
    check(`${theme}: the words say it too`, await run('/8 CPU, \\d+ % used/.test(document.querySelector(".nodes-facts").textContent)'));
    await shot(`usage-nodes-${theme}`);
  }

  for (const width of [1440, 1280, 1000, 390]) {
    await size(width, 900);
    await open('n=18&v=pods&light', 'document.querySelector(".lists-open")');
    check(`the list has room for the names at ${width}`, await run('document.querySelector("td.lists-name").clientWidth >= 150 && document.documentElement.scrollWidth <= innerWidth'));
    if (width >= 1280) check(`CPU and memory are in the list at ${width}`, await run('document.querySelector("td.lists-memory").clientWidth > 0 && document.querySelector("td.lists-cpu").clientWidth > 0'));
    await shot(`usage-list-${width}`);
  }

  await size(1280, 900);
  await open('n=18&v=pods&state=partly&light', 'document.querySelector(".lists-open")');
  check('without Metrics Server the list says why, and has no empty columns', await run('/no Metrics Server/.test(document.querySelector(".lists-foot").textContent) && document.querySelector("td.lists-memory").clientWidth === 0'));
  await run('bench.nav.go({ view: "overview" })');
  check('and the boxes are empty', await until('document.querySelector("#view .boxes-pod")') && await run('[...document.querySelectorAll("#view .boxes-pod")].every((b) => !b.hasAttribute("data-near") && b.style.getPropertyValue("--full") === "0")'));
});
process.exit(passed ? 0 : 1);
