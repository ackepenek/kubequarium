// Opens the demo in bench.html in headless Chrome: the YAML tab, the ConfigMaps, and the drain of a node.
// Usage: node test/web/manage.browser.mjs OUTPUT_FOLDER [--only=SECTION]. The folder has bench.html, made by "node build.mjs --bench --out DIR".
import { resolve } from 'node:path';
import { inChrome } from '../chrome.mjs';

const file = `file://${resolve(process.argv[2])}/bench.html`, only = process.argv.find((arg) => arg.startsWith('--only='))?.slice(7);
const LOOKS = [['wide', 1280, 'light'], ['phone', 390, 'dark']];

const passed = await inChrome(async ({ send, run, until, size, shot, check }) => {
  const is = async (name, expression, ms = 5000) => check(name, await until(expression, ms));
  const open = async (hash, source = 'source=demo') => {
    await send('Page.navigate', { url: 'about:blank' });
    await send('Page.navigate', { url: `${file}#${source}&${hash}` });
    if (!await until('window.bench?.store.status.phase === "live" && bench.store.pods.size > 0')) throw new Error(`${hash} does not open`);
  };
  const button = (text, root = 'document') => `[...${root}.querySelectorAll('button')].find((b) => b.checkVisibility() && b.innerText.trim() === '${text}')`;
  const press = async (text, root) => { if (!await until(`${button(text, root)} && !${button(text, root)}.disabled`)) throw new Error(`No button ${text}`); await run(`${button(text, root)}.click()`); };
  const go = (route) => run(`bench.nav.go(${JSON.stringify(route)})`);
  const NO_SCROLL = 'document.documentElement.scrollWidth <= innerWidth';

  // ---- YAML: hidden first, shown only after a warning, and gone with the tab ----

  async function yaml() {
    const text = 'document.querySelector(".yaml-body").innerText', secret = 'document.querySelector(".yaml-secret").innerText';
    for (const [name, width, theme] of LOOKS) {
      await size(width, 844);
      await open(`v=pods&${theme}`);
      const pod = await run('(({ ns, name }) => ({ kind: "pod", ns, name }))([...bench.store.pods.values()].find((p) => p.ns === "shop"))');
      await go({ sel: pod, tab: 'yaml' });
      await is(`${name}: the YAML is there, with hidden values`, `/kind: Pod/.test(${text}) && ${text}.includes('<hidden>') && / hidden\\./.test(${secret})`);
      await shot(`manage-yaml-${name}`);
      await press('Show values');
      await is(`${name}: it warns first, and shows nothing yet`, `/can be passwords/.test(${secret}) && ${text}.includes('<hidden>') && document.activeElement.innerText.trim() === 'Cancel'`);
      await press('Show them');
      await is(`${name}: then the values are there`, `/kind: Pod/.test(${text}) && !${text}.includes('<hidden>') && /Values are shown/.test(${secret})`);
      await go({ tab: 'summary' });
      await go({ tab: 'yaml' });
      await is(`${name}: another tab hides them again`, `/kind: Pod/.test(${text}) && ${text}.includes('<hidden>')`);
      check(`${name}: no sideways scroll`, await run(NO_SCROLL));
    }
  }

  // ---- ConfigMaps ----

  async function configmaps() {
    const rows = '[...document.querySelectorAll("#view tbody tr")]';
    for (const [name, width, theme] of LOOKS) {
      await size(width, 844);
      await open(`v=configmaps&${theme}`);
      await is(`${name}: the list is there`, `${rows}.length > 1`);
      await shot(`manage-configmaps-${name}`);
      check(`${name}: no sideways scroll`, await run(NO_SCROLL));
      const all = await run(`${rows}.length`), first = await run(`${rows}[0].querySelector('td, th').innerText.trim().split('\\n')[0]`);
      await go({ q: first });
      await is(`${name}: the search finds one by its name`, `${rows}.length >= 1 && ${rows}.length < ${all} && ${rows}.some((r) => r.innerText.includes(${JSON.stringify(first)}))`);
      await run(`${rows}[0].querySelector('td, th').click()`);
      await is(`${name}: a click opens its keys`, '/Keys \\(\\d+\\)/.test(document.getElementById("panel").innerText)');
      await press('Open YAML');
      await is(`${name}: its values are hidden`, '/kind: ConfigMap/.test(document.querySelector(".yaml-body").innerText) && document.querySelector(".yaml-body").innerText.includes("<hidden>")');
    }
  }

  // ---- drain ----

  const box = 'document.querySelector("dialog[open] .action-dialog-box")', heading = 'document.getElementById("drain-title")?.textContent';
  const openDrain = async (node) => {
    await go({ view: 'nodes', sel: { kind: 'node', ns: '', name: node } });
    await press('Drain', 'document.getElementById("panel")');
    await is(`the dialog asks about ${node}`, `${heading} === 'Drain ${node}?' && ${box}`);
  };
  const closed = (node) => `bench.store.nodes.get('${node}').unschedulable`;
  // Says yes to what will not come back, if that is asked.
  const confirm = async () => { await until(`!/Looking for local data/.test(${box}.innerText)`); await run(`(() => { const t = ${box}.querySelector('.action-dialog-risk input'); if (t.checkVisibility() && !t.checked) t.click(); })()`); await press('Drain', box); };

  async function drain() {
    for (const [name, width, theme] of LOOKS) {
      await size(width, 844);
      await open(`v=nodes&${theme}`);
      const node = await run('[...bench.store.pods.values()].find((p) => p.name.startsWith("db-") && !bench.store.nodes.get(p.node).unschedulable).node');
      await openDrain(node);
      await until(`!/Looking for local data/.test(${box}.innerText)`);
      check(`${name}: it says what moves, what stays, and the command`, await run(`${box}.querySelectorAll('.bulk-scroll > .bulk-list li').length > 0 && /Stays \\(\\d+\\)/.test(${box}.innerText) && /kubectl .*drain/.test(${box}.querySelector('code').textContent)`));
      check(`${name}: the dialog fits`, await run(`${NO_SCROLL} && ${box}.scrollWidth <= ${box}.clientWidth`));
      await shot(`manage-drain-${name}`);
      await press('Cancel', box);
      check(`${name}: Cancel changes nothing`, await until(`!${box}`) && !await run(closed(node)));

      await openDrain(node);
      await confirm();
      await is(`${name}: the node closes first`, `${closed(node)} && ${heading} === 'Draining ${node}'`);
      await is(`${name}: a budget makes a pod wait, with the words for it`, `/Its budget says no/.test(${box}.innerText)`, 15000);
      await shot(`manage-drain-waits-${name}`);
      await press('Stop', box);
      await is(`${name}: Stop ends it, and says that the node is still closed`, `${heading} === 'The drain of ${node} stopped' && /You stopped it/.test(${box}.innerText) && ${closed(node)} && ${button('Open it again', box)}`, 15000);
      check(`${name}: what was not sent is told`, await run(`/Not moved/.test(${box}.innerText)`));
    }
  }

  // Until the end, with the budget. Only one time, because the budget takes a while.
  async function empty() {
    await size(1280, 844);
    await open('v=nodes&light');
    const node = await run('[...bench.store.pods.values()].find((p) => p.name.startsWith("db-") && !bench.store.nodes.get(p.node).unschedulable).node');
    await openDrain(node);
    const stays = await run(`Number(${box}.innerText.match(/Stays \\((\\d+)\\)/)[1])`);
    await confirm();
    await is('the node gets empty, also with a budget', `${heading} === '${node} is drained'`, 60000);
    check('only what stays is on it', await run(`[...bench.store.pods.values()].filter((p) => p.node === '${node}').length`) === stays);
    await press('Open it again', box);
    await is('the way back asks first', `/${node}/.test(document.querySelector('dialog[open]').innerText) && /Uncordon|Open/.test(document.querySelector('dialog[open]').innerText) && ${closed(node)}`);
  }

  // In a read-only cluster the dialog gives only the command.
  async function locked() {
    await size(1280, 844);
    await open('v=nodes&light', 'n=18&readonly');
    const node = await run('[...bench.store.pods.values()].find((p) => p.node).node');
    await openDrain(node);
    await is('read-only: no button drains, and the command is there', `!${button('Drain', box)} && ${button('Close', box)} && /kubectl .*drain/.test(${box}.querySelector('code').textContent)`);
    await press('Close', box);
    check('read-only: the node is as before', !await run(closed(node)));
  }

  const sections = { yaml, configmaps, drain, empty, locked };
  if (only && !sections[only]) throw new Error(`No section ${only}. There are: ${Object.keys(sections).join(', ')}`);
  for (const [name, section] of Object.entries(sections)) if (!only || only === name) await section();
});
process.exit(passed ? 0 : 1);
