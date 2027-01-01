// Checks the running program against the kind cluster of the README, with the apps of cluster.yaml.
// It only reads: a change is blocked in the browser, and the test never confirms a dialog.
// Usage: node test/live.mjs OUTPUT_FOLDER [URL] [CONTEXT]
import { inChrome } from './chrome.mjs';

const [, , , url = 'http://127.0.0.1:7878', context = 'kind-kubequarium'] = process.argv;
const base = `${url}/#c=${encodeURIComponent(context)}`;
const KINDS = { web: 'Deployment', db: 'StatefulSet', 'log-agent': 'DaemonSet', done: 'Job', report: 'CronJob' };
const PROBLEMS = { crash: 'Keeps crashing', hungry: 'Out of memory', typo: 'Image missing', forgetful: 'Settings missing', dizzy: 'Not ready', giant: 'No node has room', quitter: 'Keeps stopping' };

const passed = await inChrome(async ({ send, run, until, press, size, shot, check }) => {
  const json = JSON.stringify;
  const is = async (name, expression, ms) => check(name, await until(expression, ms));
  const text = (selector) => `(document.querySelector(${json(selector)})?.innerText ?? '')`;
  const loaded = 'performance.getEntriesByType("resource").map((r) => r.name).filter((name) => /^(http|ws)/.test(name))'; // the font is inside the page
  const live = '["live", "partly"].includes(document.body.dataset.phase)';
  const open = async (place, ready) => {
    await send('Page.navigate', { url: 'about:blank' });
    await send('Page.navigate', { url: `${base}${place}` });
    if (!await until(`${live} && ${ready}`)) check(`${place || 'overview'} opens`, false);
  };
  const row = (id) => `[...document.querySelectorAll('.lists-open')].find((link) => link.dataset.id.startsWith(${json(id)}))?.closest('tr')`;
  const podOf = (workload) => (['quitter', 'two', 'web', 'db'].includes(workload) ? 'shop/' : 'trouble/') + workload;

  await send('Network.enable');
  await send('Network.setBlockedURLs', { urls: ['*/api/action*'] });
  await size(1280, 800);

  // The choice of a cluster
  await send('Page.navigate', { url });
  await is('the user must choose a cluster (1)', 'document.querySelector(".picker-row")');
  await until(`${loaded}.length`);
  check('nothing is read before the choice (1)', await run(`${loaded}.join() === ${json(`${url}/api/info`)}`));
  await shot('live-picker');
  await run(`[...document.querySelectorAll('.picker-row')].find((b) => b.querySelector('b').textContent === ${json(context)}).click()`);
  await is('the overview gets live', `${live} && /need help/.test(${text('h1')})`);
  await run('document.head.append(Object.assign(document.createElement("script"), { textContent: "window.injected = true" }))');
  check('an injected script does not run (7)', !await run('window.injected'));
  for (const label of Object.values(PROBLEMS)) await is(`the overview says "${label}" (10)`, `${text('.overview-help')}.includes(${json(label)})`, 60_000);
  await until(`document.querySelectorAll('.overview-row').length === ${Object.keys(PROBLEMS).length}`, 60_000);
  check('7 problems give 7 loud boxes, and no scenery', await run('[...document.querySelectorAll("#view .fig:not(.quiet)")].filter((f) => !f.closest(".guide")).length === 7 && !document.querySelector("#view :is(.water, .wave, .crane):not([hidden] *)")'));
  check('no workload stands in two places', await run('(names => new Set(names).size === names.length)([...document.querySelectorAll(".overview-who b, .overview-open")].map((n) => n.textContent))'));
  await size(1440, 900);
  check('the guide and all problems are in the first view at 1440 x 900', await until('[document.querySelector(".guide"), [...document.querySelectorAll(".overview-row")].at(-1)].every((n) => n.getBoundingClientRect().bottom <= innerHeight)'));
  await size(1280, 800);
  await shot('live-overview');

  // Lists
  await open('&v=workloads', row('Deployment/shop/web'));
  for (const [name, kind] of Object.entries(KINDS)) check(`${kind} ${name} is listed (9)`, await run(`${row(`${kind}/shop/${name}`)}?.innerText.includes(${json(kind)})`));
  check('the job "done" is finished (9)', await run(`${row('Job/shop/done')}.innerText.includes('Finished')`));
  await shot('live-workloads');
  await open('&v=services', row('shop/web'));
  check('a service shows its ready pods (14)', await run(`/3 ready/.test(${row('shop/web')}.innerText)`));
  check('a service without a match has a warning (14)', await run(`${row('shop/nobody')}.querySelector('.tone-warn')?.innerText === 'None'`));

  // Details and logs
  await open('&v=pods', row('trouble/crash'));
  for (const [name, label] of Object.entries(PROBLEMS)) {
    await run(`${row(podOf(name))}.querySelector('.lists-open').click()`);
    await is(`${name}: title, proof and what to try (12)`, `${text('.panel-title')}.startsWith(${json(name)}) && ${text('.panel-problem h3')} === ${json(label)} && document.querySelector('.panel-proof li')?.textContent && document.querySelector('.panel-tries li')`, 60_000);
  }
  await run(`${row('trouble/crash')}.querySelector('.lists-open').click()`);
  await press('l');
  await is('a crashed pod shows its last run (13)', `/fatal: cannot start/.test(${text('.log-scroll')}) && /exit code 3/.test(${text('.log-scroll')})`, 30_000);
  await shot('live-logs');
  await run(`${row('shop/two')}.querySelector('.lists-open').click()`);
  await is('two containers can be chosen, or all (13)', '[...document.querySelectorAll(".log-select option")].length === 3');
  await run('{ const s = document.querySelector(".log-select"); s.value = "*"; s.dispatchEvent(new Event("change")); }');
  await is('all containers write into one log (13)', 'new Set([...document.querySelectorAll(".log-name")].map((n) => n.textContent)).size === 2', 30_000);

  // The dialogs, never confirmed
  await open('&v=workloads&sel=deployment/shop/web', 'document.querySelector(".panel-actions .button")');
  await run('document.querySelector(".panel-actions .button").click()');
  await is('the dialog names the context and the namespace (16)', `document.getElementById('dialog').open && ${text('.action-dialog-target')}.includes(${json(context)}) && ${text('.action-dialog-target')}.includes('shop')`);
  check('the command names the file and the context (16)', await run(`/^kubectl --kubeconfig '\\/.+' --context '.+' -n shop scale deployment\\/web --replicas=3$/.test(document.querySelector('.action-dialog-command code').textContent)`));
  const writable = await run(`${text('.topbar-lock')}.includes('Changes allowed')`);
  check('without permission there is no confirm button (16)', writable || await run('!document.querySelector("#dialog .button.main:not([hidden]):last-child, #dialog .danger")?.checkVisibility()'));
  await shot('live-dialog');
  await press('Escape');
  await is('Esc closes only the dialog', '!document.getElementById("dialog").open && !document.getElementById("panel").hidden');

  // What only the program knows: it hides values, and it never reads a Secret
  const ask = (path, query) => run(`fetch('/api/${path}?' + new URLSearchParams(${json({ context, ...query })})).then(async (r) => ({ status: r.status, ...await r.json() }))`);
  const web = await ask('object', { kind: 'Deployment', ns: 'shop', name: 'web' });
  check('the YAML of a workload has no command', web.status === 200 && web.hidden > 0 && /kind: Deployment/.test(web.yaml) && !/tick/.test(web.yaml));
  const settings = await ask('object', { kind: 'ConfigMap', ns: 'shop', name: 'web-settings' });
  check('the YAML of a ConfigMap has names but no values', settings.status === 200 && /color: <hidden>/.test(settings.yaml) && !/teal|hello/.test(settings.yaml));
  check('values need the key', (await ask('object', { kind: 'ConfigMap', ns: 'shop', name: 'web-settings', values: 1 })).code === 'badkey');
  check('a Secret is refused', (await ask('object', { kind: 'Secret', ns: 'shop', name: 'any' })).code === 'invalid');
  const maps = await ask('configmaps', { ns: 'shop' });
  check('the ConfigMaps are listed with sizes', maps.items?.some((m) => m.id === 'shop/web-settings' && m.keys.some((k) => k.name === 'color' && k.bytes === 4)) && !/teal|hello/.test(json(maps)));

  // Nodes, a reload, a phone
  await open('&v=nodes', 'document.querySelector(".nodes-deck .boxes-pod")');
  check('the node is ready (15)', await run(`${text('.nodes-state')}.includes('Ready')`));
  await shot('live-nodes');
  await open('&v=pods&ns=shop&sel=pod/shop/two', 'document.querySelector(".panel-containers")');
  await run('location.reload()');
  await is('a reload keeps cluster, view, namespace and selection (8)', `${live} && ${text('h1')} === 'Pods' && ${text('.panel-title')} === 'two' && ${text('.topbar-namespace')}.includes('shop')`);
  await size(390, 844);
  for (const view of ['overview', 'pods', 'events']) {
    await open(`&v=${view}`, 'document.querySelector("#menu [aria-current]")');
    await is(`on a phone the menu shows the open view: ${view}`, '(() => { const { left, right } = document.querySelector("#menu [aria-current]").getBoundingClientRect(); return left >= 0 && right <= innerWidth; })()');
  }
  for (const width of [320, 390, 800, 1100, 1440]) {
    await size(width, 800);
    await is(`no sideways scroll at ${width} (27)`, 'document.documentElement.scrollWidth <= innerWidth');
  }
  check('the page talks only to its program (7)', await run(`${loaded}.length && ${loaded}.every((name) => name.startsWith(${json(`${url}/api/`)}))`));
});
process.exit(passed ? 0 : 1);
