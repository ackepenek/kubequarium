# Kubequarium v2: the calm version

This file changes `design.md` sections 4, 5 and 6. Where they differ, this file wins. Section 10 of `design.md` still wins over all.
See it: open `docs/overview-v2.html`. The switch at the bottom right changes theme, cluster size and panel. `#dark&busy&panel` in the address does the same.

## 1. Verdict

The figures are good. The screen shouts because every pod, every shelf and every namespace gets its own full set of scenery in full colour, and because each problem is shown twice.

## 2. Principles

1. **Colour is for problems.** Red and yellow are the only strong colours in the content. Healthy boxes are pale wood and mint.
2. **One fact, one place.** A workload is in the help list or on a shelf, never in both.
3. **One scene, not thirteen.** Scenery belongs to a group, not to each item. A line must have a meaning.
4. **Space and alignment make groups, not boxes in boxes.**
5. **Quiet, but alive.** Healthy boxes only blink. A problem moves when it changes.

## 3. Root causes

Measured on Overview, 1440x900, the real cluster (26 pods, 7 problems). "Before" is the running app, "after" is the mock-up.

| Rank | Root cause | Evidence | Before | After |
|---|---|---|---|---|
| 1 | **Scenery is repeated for each item, in full colour.** Each card has a rail and a floor, each namespace has water, two waves and a crane. None of it tells a state | Scenery parts on the first screen | 32 | 6 |
| | | Part of the screen with clear colour (HCL chroma over 15 %), light / dark | 25.7 % / 24.7 % | 2.9 % / 2.7 % |
| 2 | **Each problem is said twice.** A help card, then a red card with a red box and a red line in the namespace. In `trouble` the same 6 names stand again right below | Loud boxes / coloured texts, for 7 problems | 14 / 14 | 7 / 7 |
| | | Height of the content | 1279 px | fits in 900 px |
| 3 | **Healthy is as loud as broken.** Same dark outline, same strong fill, planks, badge | Shapes drawn (SVG parts) | 379 | 157 |
| | | Animations at one moment | 12 to 13 | 0 to 1 |
| 4 | **Boxes in boxes, and no common grid.** Page, water, card, floor, pod. Help cards are 232 wide, workload cards 176 or wider, so no edges line up, and big empty blue areas stay | Filled or framed areas over 28 px high | 32 | 12 |
| | | Different line weights | 21 | 13 |
| 5 | **The frame competes with the content.** Three outlined controls and a boxed label in the bar, the wheel three times, a count for each view | Wheels / kind icons on the first screen | 3 / 20 | 1 / 6 |

The number of different colours is about the same (22 and 21). The problem was never the palette. It was the area and the places where colour is used.

In the panel, "Keeps crashing" is said twice and the number of restarts four times (sentence, proof, facts, container), on a large red area.

## 4. Changes, in this order

Changes 1 to 5 give most of the effect. Each can be shipped alone.

### Change 1. Tokens and the quiet box (`base.css`, `figure.css`, `figure.js`)

Change:

| Token | Light | Dark |
|---|---|---|
| `--bg` frame: bar and menu | `#f7f8fa` | `#0d151d` |
| `--surface` content and panel | `#ffffff` | `#121c26` |
| `--sunk` row under the pointer, selected row | `#f0f3f6` | `#1a2631` |
| `--line` | `#e4e9ee` | `#22303d` |
| `--muted` | `#5a6d80` | `#94a6b7` |

Add:

| Token | Light | Dark | Use |
|---|---|---|---|
| `--pick` | `#e8edf2` | `#1d2a36` | Open view, search field |
| `--q-wood` / `--q-edge` | `#dcbd94` `#8f7a60` | `#5e4a35` `#93805f` | Frame and outline of a quiet box |
| `--q-fine` / `--q-calm` / `--q-wait` | `#c9ebe3` `#eceff2` `#cfe0f7` | `#28524f` `#26323d` `#22364f` | Front: ready, finished, starting |
| `--q-face` | `#3f566b` | `#b9cbd8` | Face of a quiet box |
| `--plank-line` | `#dcc5a6` | `#57462f` | Shelf |

`--ink`, `--accent` and all `--bad*` and `--warn*` tokens stay.

Contrast, computed (WCAG). Text needs 4.5, shapes 3.

| Pair | Light | Dark |
|---|---|---|
| `--ink` on `--surface` / `--sunk` | 14.85 / 13.33 | 14.95 / 13.36 |
| `--muted` on `--surface` / `--bg` | 5.34 / 5.02 | 6.88 / 7.35 |
| `--muted` on `--sunk` / `--pick` | 4.79 / 4.53 | 6.15 / 5.84 |
| `--bad-t` on `--surface` / `--sunk` | 6.54 / 5.87 | 8.65 / 7.72 |
| `--warn-t` on `--surface` / `--sunk` | 6.89 / 6.18 | 11.47 / 10.24 |
| `--accent` on `--surface` | 6.13 | 8.50 |
| `--on-accent` on `--accent` | 6.13 | 9.01 |
| `--q-edge` on `--surface` (outline) | 4.10 | 4.50 |
| `--q-face` on `--q-fine` / `--q-calm` / `--q-wait` | 5.98 / 6.61 / 5.68 | 5.23 / 7.84 / 7.37 |
| `--fig` on `--bad` / `--warn` (face) | 5.07 / 9.25 | 6.35 / 9.55 |

The shelf is decoration and has no contrast rule.

**Quiet box:** a class `quiet` on the figure for the tones `fine`, `calm` and `wait`. Frame line 2, front line 1.2, cheeks 30 %, no eye highlight.
**All boxes under 48 px:** no planks (`.gr`) and no badge, if the state stands next to it as text. Exception: `image` keeps its "?", because an empty outline alone looks broken.
**48 px and more:** full detail, as decided in section 10. The panel shows it at 64.

Remove: the ink outline on healthy boxes.
Test: the contrast test covers all pairs above. A ready box at 42 px has no `.gr` and no `.badge` on the screen.

### Change 2. Overview: a help list, not help cards (`overview.js`, `scene.css`)

Remove: the cards, their borders and coloured left edges, "1 pod", the line "Each box is a pod..." with its link (the `?` button has the same text).

- Title: "7 of 26 pods need help", h1 28/36. All fine: "All 26 pods are fine".
- One row per **workload**, 52 high, a 1 px `--line` between rows. The whole row is one button.
- Columns, gap 16: figure 42, name and muted namespace 220, state 150 (600, `--bad-t` or `--warn-t`), reason in a few words (muted, takes the rest, one line), count 100 to the right.
- The reason is the shortest fact of `explain.js`: "Exit code 3, restarted 54 times".
- The count only shows when the workload has more than one pod: "25 of 28 ready". "0 of 1 ready" says nothing new.
- More than one state in a workload: the worst one is the state, the reason ends with "and 1 out of memory".
- Order: red, yellow, then name. Up to 8 rows: all. More: 6 rows and "Show all 21".
- Content narrower than 860 (panel open): no reason column. Under 800 screen width: row 64 high, two lines.

Test: 7 problems give exactly 7 loud figures on the page. The columns have the same left edge in all rows.

### Change 3. Overview: one shelf per namespace (`overview.js`, `scene.css`, `scene-art.js`)

Remove from Overview: water, waves, crane, rail, trolley, plank floor, white cards, namespace icon, "7 workloads", kind icon and kind word.

- Namespace name: Baloo 2, 700, 18/24. Space above 36.
- **The shelf is the pier now:** one line, 4 high, `--plank-line`, under all workloads of the row. It is the only scenery, and it means "same namespace".
- Grid: `repeat(auto-fill, minmax(176px, 1fr))`, column gap 0 so that the shelf does not break, row gap 20. Under 800: two columns.
- One place: boxes 42 (they stand on the shelf), name 14/20 600, line 12/16 muted: "3 of 3 ready", "Finished", "2 of 3 ready, 1 starting".
- **At most 4 boxes.** More pods: 3 boxes and "+25", a link to Pods with this workload as filter. A pod that starts or leaves comes first, so that it is never hidden.
- A workload with a problem is **not** on the shelf. A namespace with nothing left gets one line: "All 6 workloads need help, see above".
- A pod that starts hangs 6 px above the shelf on its hook.
- The kind stays in the `title`, in the name for screen readers, in Workloads and in the panel.

**No jumping:** a workload goes to the help list at once. It goes back only after 60 s without a problem. A pod that crashes in a loop must not travel up and down.

Test: the page has no element of the classes `water`, `wave`, `crane`, `rail`, `quay`. No place has more than 4 boxes. A workload name appears once in the content.

### Change 4. Overview: system and nodes as lines (`overview.js`)

Remove: the closed piers with their buttons, the ships on Overview.

Lines at the end, 44 high, `--line` on top: label 88 wide, muted text, link "Show" on the right.

- "System: 8 workloads in kube-system and local-path-storage, all fine". Show opens their shelves in place.
- "Nodes: kubequarium-control-plane is ready, 25 of 110 pods", or "All 6 are ready, 131 of 660 pods". Show opens Nodes.
- A node with a problem is a row in the help list, on top, with the small ship as its figure. A problem in a system namespace is a row there too.

Content: at most 1160 wide with 40 padding, in the middle.

Test: at 1440x900 the test cluster fits without a scroll bar. At 1920 no line is longer than 1080.

### Change 5. The frame (`topbar.js`, `topbar.css`, `nav.js`, `base.css`)

- Bar and menu share `--bg`. No line between them. The content is one surface with a 1 px line and one round corner (12).
- **One wheel**, 32, in the bar. It is the sign of the connection: it turns, stands or hangs askew as today. Overview gets its own icon: two boxes on a shelf (path in the mock-up, goes into `kind-icons.js`).
- Bar: wheel and name; cluster (600) / namespace, without borders and without the words "Cluster" and "Namespace" (they stay in the `aria-label`); "Live, read-only" as muted text 12/16, still a button that explains it. Right: search 280 wide, filled with `--pick`; Motion, theme and help as icons only, `--muted`.
- "Changes allowed" and every state that is not live use `--warn-t` or `--bad-t` in the same place. This one must not be quiet.
- Menu 208 wide, rows 36, no counts. Open view: `--pick` and `--ink`, not blue.
- Phone: as today, with the same quiet look. The mock-up does not show the namespace, search and theme there, but they must stay.

Test: one `.wheel` on the page. The bar has no border on any control. Each icon button has an `aria-label` and a `title`.

### Change 6. The panel (`panel.css`, `panel-views.js`)

Width 440 (was 480). Header as today: the figure at 64 in full detail is the one big character on the screen.

Remove: the red area, "Proof" as a list, the facts State and Restarts, the second state in Containers.

1. State, 16/24 600 in its colour. One or two sentences that contain the proof (exit code, restarts). What to try, as a list. **One main button**, "Read the log".
2. Facts: one column, label 120 wide and muted, rows 28.
3. Containers: name, image and memory limit, "Logs". State and restarts only when there is more than one container.
4. Closed: "Message from Kubernetes", "Conditions" with "2 not met", "Labels". Nothing is lost, it is one click away.
5. Foot: Scale, Restart, Delete as quiet buttons with the lock. The dialog keeps its red button.

Open tab: `--ink` with a 2 px line, not blue. Logs and Events stay. In light, the log area uses `--sunk` with `--ink` (13.33), not a black block. `--log-bg` and `--log-ink` change in light only.

Test: the state label is written once in the summary. The panel of `crash` fits in 844 px without scrolling.

### Change 7. Lists (`lists.css`, `lists-columns.js`)

Not in the mock-up. The tables are the calmest part today, so only remove:

- The frame around the table, and the icons in the headers.
- The kind icon in front of Workload and Node. It stays in the column Kind, and in Events.
- The green of "Ready": muted text. Green on 19 rows hides the 7 that matter.
- Chips: no borders. Open chip `--pick`, 600. A click target of 32 high stays.
- Healthy state icons use the quiet tokens. The small signs at 20 px stay: here they carry the state.

Test: in Pods the only coloured texts are problems and links.

### Change 8. Nodes, empty, loading, picker

The harbour lives here, where there is room and nothing competes.

- Nodes: the ship stays, with quiet boxes. No waves that move. The waiting strip loses the rail over the full width.
- The crane and one strip of water stay for: no pods in a namespace, and the first loading screen. One time per screen.
- Picker and help stay. The help text "A blue area is a namespace" becomes "A shelf is a namespace".

## 5. Motion

| | Before | Now |
|---|---|---|
| Healthy boxes | 6 moves, up to 8 boxes at once | `blink` only, one box every 1.5 s. `hop` when the pointer is on it |
| Problems | A move every 5 s each | One move when it appears or changes, then still. `noroom` hangs still |
| Water, waves, crane load, ship | Loops | Off |
| Wheel | As today | As today |
| `wake`, `cheer`, `lower`, `lift`, `land` | As today | As today: they show a change |
| Workload goes to or from the help list | New | Fade 150 ms. It does not fly |

Reduced motion, the switch Motion, hidden tab and stale data: nothing moves, as today.
Test: 5 s after loading, `document.getAnimations().length` is at most 2 on a healthy or a broken cluster without changes.

## 6. Where this overrules `design.md`

| Old rule | New | Reason |
|---|---|---|
| 4.3: all pods of a workload are drawn | At most 4 | 139 equal faces are a wallpaper. The count says it better, Pods lists them all, Nodes draws them |
| 4.3: a problem is on a card and in its pier | Only in the help list | Root cause 2 |
| 4.3: "the count is red" | Text on shelves is never coloured | Only healthy workloads are there |
| 2.2: blue area is a namespace | The shelf is | Blue covered most of the coloured area |
| 5.2: h2 20/28, panel title 14 | h2 18/24, panel title 16/24 | Six text styles: 28, 18, 16, 14 (400 and 600), 12 |
| 6.3: eight boxes move in each tick | One | Constant motion pulls the eye from the list |

Section 10 is kept: wooden frame with painted front, vectors only, full detail from 48 px, drawings only in the figure modules, the name.

## 7. Risks

- **Fewer faces.** On a large healthy cluster the page is less of an aquarium. If it is missed: allow 8 boxes in a place that spans two columns. Do not bring back cards or water.
- **A workload changes its place** when it breaks. The 60 s rule and the line "see above" must be there from the first day.
- **The kind is not visible on Overview.** If people miss it, write it in the small line: "StatefulSet, 2 of 2 ready". Do not add the icon.
- **"Read-only" is quieter.** It is safe, because the opposite, "Changes allowed", is in yellow.
- Tests in `test/browser.mjs` and `test/live.mjs` look for old classes and texts ("need help" stays, `.overview-help-card`, piers, `.panel-proof`). They must change together with the code.

## 8. Decisions after the review (2026-12-24)

- Motion that shows a change stays: a new pod comes down on its hook, a deleted one is lifted, a recovered workload cheers, a box reacts to the pointer. A pod that starts swings, because it waits. Nothing else loops.
- Healthy boxes blink, look around, or make a small hop. One box each 0.9 s.
- A recovered workload stays in the help list for 60 s with "Fine again".
- A node with a problem has a small ship in the help list. Nodes that are down stand before nodes with a warning.
- The panel is 440 wide, and 520 on screens from 1600.
- Healthy pods keep the facts State and Restarts in the panel, because no sentence says them.
- Built: all eight changes.

## 9. The guide (2026-12-24)

Goal: somebody who does not know Kubernetes finds the way with the pictures.

- The gull on the overview tells one problem at a time in plain words, with a cartoon. "Show me what to do" opens the panel.
- The panel has the same cartoon and the steps. One step is open, its button does the work, then the next one opens.
- Only one cartoon plays: the one of the overview stops while the panel is open. All stop with motion off, and each still picture says the same.
- The words of Kubernetes stand under "Facts for experts".
- Texts and steps are in `web/guide.js`, drawings in `web/story-art.js`, moves in `web/story.css`.
- Boxes with a problem show their move again now and then. This changes section 8.
