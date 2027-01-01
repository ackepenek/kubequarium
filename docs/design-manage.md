# Manage everything

Approved on 2026-12-29 after an independent UX review (scores: understand 7, look 6, find 5, do 5, consistent 4).
The older design files stay. Where they differ, this file wins.

Goal: a user restarts a workload from any view in 3 clicks or fewer, repairs `lab/typo` without opening History, finds any object by name from any view, and deletes 5 pods with one dialog.

## 1. Rules for all parts

- An action is seen without hover, has a word on it, and is where the problem is. A broken thing never has fewer actions than a healthy one.
- One menu: `objectItems(ctx, sel)` of `web/object-menu.js`, opened with `ctx.menu.open({ anchor, title, items })`. Nobody builds a second list of items. Right click and `m` open it on every row, card and box.
- Changes go only through `ctx.openAction` (one object) or the bulk dialog (many objects). Always a dialog, never at once.
- Plain words first, the Kubernetes word beside them. Never say "all is well" about something that was not looked at.
- Keyboard, screen reader, touch, 390 px, dark theme, motion off. Text contrast at least 4.5.
- 300 pods: 95 % of frames in 20 ms or less. No listener per row or box.
- Values that can be secret (env, args, annotations, ConfigMap data) leave the Go program only when the user asks for them with a click. Secrets are never read.

## 2. Wave 1, web

**Overview** (`overview.js`, `boxes.js`, `scene.css`, `story.css`, `story-art.js`)
- Each row of the help list has the "Actions" button too, for nodes "Details" at least. Boxes and cards use `objectItems`; `shelfItems` and `boxItems` go away. A pod without a workload has the button too.
- A search never changes the health: the title, the guide and the sun speak about the namespace choice, not about the search. With a search the page says "3 pods match "web"", and only the lists are filtered. A starting pod is not "fine".
- One count everywhere: "11 things need help: 2 nodes, 9 workloads". The guide counts the same things ("1 of 11"). A box near its limit is a hint, not counted.
- The guide is about half as high, so that shelves are visible at 1400 x 850 in the demo. The cartoon stays.
- Pods that are lost with a node are grouped under that node, not listed one by one.
- Cards are compact: "Actions" is on the line of the name. It never covers the name.

**Panel and guide** (`panel.js`, `panel-views.js`, `panel.css`, `guide.js`, `history.js`, `rollout-view.js`, `action-dialog.js/.css`, new `unlock.js`)
- Image, crash and config problems of a workload with an older revision: the first step is "Go back to revision 2 (typo:1.4.0)", and it opens the rollback dialog directly. The history is read once when the panel shows such a problem, not watched. No older revision, no history right, or a paused workload: the old steps, or the reason.
- The guide never says that going back surely helps.
- Actions stand under the title as outlined buttons with icons. The danger one is last.
- Nodes get steps: what the condition means, which workloads are touched, a message to copy. A closed node: "Somebody closed it for new pods (cordon)".
- The service panel starts with a small drawing: service, rope, boxes. A break is named: no pod matches (with the labels that were wanted, and pods with nearly the same labels), or no pod is ready ("Requests to it fail now").
- The locked dialog shows the command that unlocks (`-allow-write CONTEXT`) with a copy button. `unlock.js` is the only place with this text, and the top bar uses it too.

**Lists** (`lists.js`, `lists-columns.js`, `lists.css`, new `bulk.js`, `bulk.css`)
- Each row that can be opened has "Actions" at its end. At small widths only the icon, with a name.
- Checkboxes in Workloads and Pods. Space toggles, Shift selects a range, the head box takes all shown rows. A bar shows "5 selected", the actions that all of them know, and "Clear". One dialog lists all objects, what will happen, and pods that nobody makes again (extra tick). It sends one request after the other with `source.act`, shows the state per object, goes on after an error, and can be stopped. Selected objects keep their uid: an object that was replaced is skipped and told.
- Services get a filter "Problems". Events are grouped by object and reason, with plain words, a count and the last time. Normal events are calm.

**Finder and frame** (`finder.js`, `finder.css` new; `app.js`, `topbar.js/.css`, `base.css`, `help.js`, `nav.js`, `picker.js`, `style.css`)
- Ctrl+K (also Cmd+K) and a visible button: search over all loaded objects and views of all kinds. Results show the drawing or icon, name, kind, namespace, state. Enter opens; a second key (shown on the row) opens the menu with the actions. Words like "restart web" put that action first. Exact, then start, then middle. At most 50 rows. Problems win a tie.
- The search of a view stays. If a view finds nothing, it says where else: "Found in Workloads (1), Pods (2)", as links.
- Fix: comma after "Live", "A. namespaces" at 1024 px, the navigation at 390 px, and a chosen namespace that is easy to miss.

`style.css`, `app.js` and `help.js` belong to the finder agent. It imports `bulk.css` too.

## 3. Go interface (wave 1, Go; used by wave 2, web)

- Ingress watch as in `design-map.md` section 2, message kind `ingress`, and `apiService.notReadyToo`.
- `GET /api/object?context&kind&ns&name[&values=1]` gives `{ yaml, hidden, resourceVersion }`. Kinds: Pod, Deployment, StatefulSet, DaemonSet, Job, CronJob, Service, Ingress, Node, ConfigMap. Without `values=1` the values of env, args, command, annotations and ConfigMap data are `<hidden>`, and `hidden` counts them. `managedFields` and the annotation `kubectl.kubernetes.io/last-applied-configuration` are never sent. No Secret.
- `GET /api/configmaps?context[&ns]` gives `{ items: [{ id, ns, name, created, immutable, keys: [{ name, bytes }] }], more }`. Read on demand, not watched, at most 500, no values.
- `POST /api/action`, kind `Node` with `ns` "": `cordon`, `uncordon` (a patch with a test of the uid). Kind `Pod`: `evict`, with `uid`, by the eviction API, so disruption budgets count. A budget that says no: code `budget`, with the message.
- A drain is not one request: the page cordons, then evicts pod by pod.
- The rule stays: one request, one allowed change (`writeOnly`), only with `-allow-write` and the key.
- `test/cluster.yaml`: rights and examples. `test/web/contract.json` is updated.

## 4. Wave 2, web

- `map` view as in `design-map.md`, a separate page and not the start page. One namespace at a time. With all namespaces: one tile per namespace with its health, and only the broken ways are drawn. Nodes are not drawn; a chosen pod names its ship.
- Panel tab "YAML" (read-only, copy, "Show values" with a warning), and view "ConfigMaps".
- Node actions: Cordon, Uncordon, Drain. The drain dialog lists what moves, what stays (DaemonSet, static pods), and what nobody makes again (extra tick). The ship empties box by box, a budget makes a box wait, and the user can stop.

## 5. Wave 3, needs its own design

YAML edit, and a terminal in a container (exec). Both can change anything, so they come after a review of waves 1 and 2.

## 6. State after wave 1 (2026-12-30)

- All of section 2 and 3 is built. `store.ingresses` exists; a refused ingress list is not a problem of the page (`EXTRA` in `store.js`).
- The program always prints an address with `#key=...`. `GET /api/object?...&values=1` needs the header `X-Kubequarium-Key`, else 401 `badkey`. The key alone allows no change. With `-namespace`, cordon is refused (`outside`): the page hides it there.

## 7. State after wave 2 (2026-12-30)

- All of section 4 is built. The YAML shows the names of Secrets that an object uses, but never their values; `SECURITY.md` says so. Only the list of Ingresses leaves these names out.
- The gull tells broken ways after the problems of nodes and pods (`breaksToTell` in `ways.js`). Pods that are not ready are not told a second time. Broken ways are not rows of the help list: their place is the map.
- With all namespaces the map also draws the ways that the search finds, and the chosen one.
- Browser tests of YAML, ConfigMaps and drain: `test/web/manage.browser.mjs`.
- Not tried on a real cluster yet.
