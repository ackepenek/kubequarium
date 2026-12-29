# Kubequarium v0.2 design spec

Two files make up this spec. `docs/figure.html` is the reference for **shapes, colours and keyframes**: open it in a browser, and copy its marked blocks. This file is the reference for **behaviour and everything else**. If numbers differ, `figure.html` wins for drawing and this file wins for behaviour.

Words: *user* is the person at the browser. *Context* is a kubeconfig context. *Workload* is a Deployment, StatefulSet, DaemonSet, Job or CronJob.

---

## 1. Critique

### 1.1 What is wrong today

Seen in the running app at 1400x763 and 390x844, on the context `kind-kubequarium`.

| # | Problem | Evidence |
|---|---|---|
| 1 | The fish has no link to Kubernetes. The user asked "why fish?" | Three gray upside down fish are a crash, an out of memory and a missing image. Only a text bubble tells them apart, and the bubbles overlap each other |
| 2 | The scene hides facts | 18 pods sit in one pile above one reef. No workload names, no counts, no namespace borders |
| 3 | The same thing is shown three times | With a pod open, events are in the drawer, in "Technical details" and in "What just happened". Logs are shown twice |
| 4 | The side panel takes 350 px on every screen | The events table has 1050 px left. "Namespace" breaks into "Nam/espa/ce" |
| 5 | Phone tables cannot be read | At 390 px the header breaks into one letter per line, and the tabs cover it |
| 6 | Selecting a pod hides the list | The drawer takes half of the height. Six rows stay visible |
| 7 | Story words replace the real words | "This fish lost its notes" cannot be searched or told to a colleague |
| 8 | A crash loop changes its name | The same pod is "fainted" in one screenshot and "keeps fainting" in another, because the reason switches between `Error` and `CrashLoopBackOff` |
| 9 | Basics are missing | No StatefulSets, DaemonSets, Jobs, CronJobs or services. No container choice, previous logs, log search, pause or copy. No conditions. No actions |

Keep: the live stream, the request allowlist, small views instead of full objects, problem explanations with proof, "no cluster before you choose", the demo.

### 1.2 Lessons from other tools

- **Show what the user may do.** Headlamp lists "UI controls that reflect user permissions" and "Cancellable create, update, and delete operations" ([README](https://raw.githubusercontent.com/kubernetes-sigs/headlamp/main/README.md)). We go further: the lock is always visible, and a locked action still gives the kubectl command.
- From memory, not checked: Headlamp has one menu entry per resource kind and one table per entry. That is complete, but the user must already know where to look. We start with "what needs help".
- From memory, not checked: k9s is loved for the keyboard, and Lens for the detail panel that keeps the list visible. We take both.
- Single letter shortcuts need an off switch, a remap, or must work only on focus ([WCAG 2.1.4](https://www.w3.org/WAI/WCAG22/Understanding/character-key-shortcuts.html)).
- A browser opens at most 6 event streams to one HTTP/1.1 host, over all tabs ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/EventSource)). See 8.4.

---

## 2. The figure

### 2.1 Decision: a harbour, with one change

**A pod is a cargo box with a face.** We keep the harbour idea and fix three faults in it.

| Fault in the first idea | Fix |
|---|---|
| "Container" already has a meaning: a pod *has* containers | The UI text never calls the figure a container. It is always "pod". The harbour is only a picture |
| A pod is in a namespace *and* on a node. A box cannot be on a pier and on a ship at once | Two views of the same pods. Overview: piers. Nodes: ships. No view mixes them |
| One crane for all pods is a queue. It would show old news | Each workload card has its own rail and trolley. The picture never waits for an animation |

Rejected: fish (no meaning), animals and robots (cute, same lack of meaning), a 3D harbour (hard to read, hard to make accessible, 0.5 MB of Three.js). "Harbor" as a product name is rejected too: it is a known CNCF image registry (from memory). The name stays Kubequarium. A new name is a separate question for the user.

### 2.2 Mapping

| Picture | Kubernetes | Meaning of the change |
|---|---|---|
| Cargo box | Pod | |
| Box on the hook | Pod that is not placed yet, or is leaving | Up in the air = no running containers, or not for long |
| Box on the quay | Pod with containers on a node | |
| Sign on the box | Which state it is | 10 signs, see 2.3 |
| Card with rail and quay | Workload | The trolley shows only while a pod hangs |
| Pier (blue area) | Namespace | |
| Ship with boxes | Node with its pods | Green ready, yellow no new pods, red not ready |
| Ship's wheel | The app and its connection | Turns: connecting. Still: live. Askew with a cross: not connected |

Two rules carry the whole language:

1. **The colour says if it needs you.** Green, blue and gray never do. Yellow and red always do.
2. **The sign says which state it is.** Only `ready` has no sign. Up to 24 px the sign stands in the place of the face, because both do not fit.

A pod keeps one colour for its state. Namespaces and workloads have no colours of their own, because they already have places and names.

**The box is a wooden crate. The user picks one of two versions, both on the sheet:**

| Version | Wood | State colour | Share of the small box in the state colour |
|---|---|---|---|
| **A, painted crate (recommended)** | Frame with nails | The whole front, painted planks | about 60 percent |
| B, wooden crate | Planks on the whole box | Face plate, and metal corners from 25 px up | about 45 percent |

A is recommended because problems must be found among 120 or more small boxes, and there the coloured area counts most. B looks more like the wheel at 64 px. States, signs, poses, motion and sizes are the same in both. The user chose A (section 10), so `figure(state, size)` in `web/figure.js` draws only A. From 48 px up it adds small metal corners and highlights, which are not on the sheet (section 10, number 2).

Wood is never a state. It is in every box, so it says nothing about one of them. An ink line always stands between wood and state colour.

### 2.3 Pod states

`podState(pod, now, store)` in `web/state.js` returns one key. The first match wins.

| Order | Key | Label in the UI | Rule | Kind |
|---|---|---|---|---|
| 1 | `leaving` | Leaving | `phase` is `Terminating` | calm |
| 2 | `done` | Finished | `phase` is `Succeeded` | calm |
| 3 | `unknown` | Unknown | `phase` is `Unknown`, or its node exists and is not ready | warn |
| 4 | `noroom` | No node has room | reason `Unschedulable` | warn |
| 5 | `image` | Image missing | reason `ImagePullBackOff`, `ErrImagePull`, `InvalidImageName`, `ErrImageNeverPull` | bad |
| 6 | `config` | Settings missing | reason `CreateContainerConfigError` | bad |
| 7 | `oom` | Out of memory | reason `OOMKilled`, or *flapping* and the last stop had the reason `OOMKilled` | bad |
| 8 | `crash` | Keeps crashing | reason `CrashLoopBackOff`, or *flapping* | bad |
| 9 | `warming` | Getting ready | reason `Unhealthy` for less than 30 s | wait |
| 10 | `notready` | Not ready | reason `Unhealthy` | warn |
| 11 | `failed` | Failed | any other reason, or `phase` is `Failed` | bad |
| 12 | `starting` | Starting | `phase` is `Pending` | wait |
| 13 | `ready` | Ready | `ready` is true | fine |
| 14 | `warming` | Getting ready | everything else | wait |

**Flapping** fixes critique 8. A container is flapping when both are true:

- `restarts >= 2`
- It is `waiting`, or `terminated` with an exit code that is not 0, or it has been running for less than 60 s (`now - startedAt`). `terminated` with exit code 0 counts only if Kubernetes will start the container again:

| Container | `terminated` with exit code 0 |
|---|---|
| Init container | Never flapping. It did its work, also when it failed before |
| Sidecar (an init container with its own `restartPolicy: Always`) | Counts as stopped; `restarts >= 2` is still needed. Kubernetes starts it again, whatever the policy of the pod is |
| Other container | Flapping only if its policy is `Always`: its own `restartPolicy` if it has one, else the one of the pod. With `OnFailure` or `Never` it is finished |

The time since the last stop is **not** used. The back-off grows to 5 minutes, so a waiting pod would lose its state in the middle of a loop. When a container runs for 60 s without a stop, the loop is over for the UI and the normal rules decide.

The "last stop" is `exitCode` and `reason` when the container is terminated now, else `lastExitCode` and `lastReason`. It has two forms with the same key `crash` and the same drawing:

| Exit code of the last stop | Label | Meaning |
|---|---|---|
| not 0 | Keeps crashing | The program stops with an error |
| 0 | Keeps stopping | The program ends without an error, but Kubernetes expects it to run on |

Exit code 0 needs this rule, because `convert.go` skips a container that ended with 0 and the pod would look "Not ready" between two runs. `leaving` and `done` come first, so a finished pod is never flapping, also when its sidecar is stopped at the end. If one container flaps, the pod does. The first one in the list decides, init containers first.

Known limit: a container with two or more old restarts shows "Keeps crashing" or "Keeps stopping" for the first 60 s after any new restart, for example after a node reboot. This is accepted.

While a flapping container runs, the text adds "Running again since 8 s".

The result depends on the time, and nothing arrives when it changes. So `nextCheck(pod, now)` returns when it can change next (30 s for `notready`, 60 s for flapping) or `null`. The store sets one timer for the earliest time and then reports `pod` as changed.

"Problem" means kind `warn` or `bad`. All counts and filters use this one definition. The exact Kubernetes reason is always shown next to the label in lists and details: "Keeps crashing" and, muted, `CrashLoopBackOff`.

### 2.4 The wheel and the kinds

**The wheel** is the sign of the app: 28 px in the top bar next to the name, 96 px on the picker. **Never smaller than 20 px, and a wheel that shows a state always has its word next to it:** at 16 px it looks like a gear. (The sheet shows 16 px only to compare.) The page icon in the browser tab is therefore the `ready` box, as an inline `data:` SVG. It has eight wooden spokes with handles, and a cargo box as hub. The face in the hub does not turn with the wheel. States: 4.10. Motion: 6.2.

**Kind icons** explain the kind. They stand **next to the name, never instead of it**. The signs are the ones that Kubernetes users know, redrawn in our style, on one shared badge of our own: a round wooden porthole with bolts. **Up to 24 px there is no badge, no disc and no ring:** the sign alone fills the grid, with ink outline and wood fill. Wood is not a state colour, so an icon never looks like an alarm.

| Kind | Sign | From |
|---|---|---|
| Pod | Cube | Kubernetes set |
| Deployment | Round arrow | Kubernetes set |
| StatefulSet | Barrel of data, dashed copies behind | Kubernetes set |
| DaemonSet | Card on a deck, dashed copies behind | Kubernetes set |
| Job | Blocks in steps | Kubernetes set |
| CronJob | The same blocks with a clock | Kubernetes set |
| Service | One box joined to three below | Kubernetes set |
| Node | Cubes and a gear. Their seven-sided shape is left out | Kubernetes set |
| Namespace | Dashed border | Kubernetes set |
| Workload (menu entry) | Crane with a cube | Own idea |
| Event | Ship's bell | Own idea |

Small signs leave things out: StatefulSet is only the barrel, DaemonSet only the card on its deck, Node one cube and a gear, CronJob three blocks behind a big clock.

Checked on a 1x screen at 20 and 16 px in light, dark and gray; the pictures are on the sheet. All pairs look different. The closest pair is Job and CronJob: in gray, 27 and 29 percent of the pixels differ clearly in light, 17 and 18 percent in dark. After a change to a small sign, look at it again at 1x.

The pod **kind** is the cube, one pod **object** is the crate with its state. A list row of a pod shows the crate, a menu entry or column header shows the cube.

Sizes: 20 px in the menu, workload cards and pier headers; 16 px in cells, table headers, links and node cards; 40 px in the panel header. In the menu, Overview has the still wheel. When the menu shows only icons (800 to 1099 px), each one has its name as tooltip and `aria-label`.

### 2.5 Origin and trademarks

- All drawings in `docs/figure.html` were drawn by us. Nine kind icons use the ideas of the Kubernetes Icons Set. No file or path data was copied. The Kubernetes logo was not used in any form.
- The icon set (github.com/kubernetes/community, folder `icons`) may be used under Apache-2.0 or CC-BY-4.0. We use CC-BY-4.0 and give credit: **"Icon ideas based on the Kubernetes Icons Set (CC-BY-4.0), redrawn."** The line stands in `README.md`, in the header comment of `web/kind-icons.js` and in the help dialog.
- The Kubernetes logo is a registered trademark of The Linux Foundation. The app does not show it. Do not add it later, also not in a changed form.
- To stay clearly different: no blue badge with seven sides, no wheel with seven spokes, no white wheel on blue. Our wheel has eight spokes, handles, wood colour, ink lines, and a box with a face.
- "Kubernetes" is used only as plain text, to say what the app works with.
- README gets these lines in step 3: "For use with Kubernetes. Not affiliated with or endorsed by The Linux Foundation. Icon ideas based on the Kubernetes Icons Set (CC-BY-4.0), redrawn."
- This is a design rule, not legal advice. Nobody searched for similar marks.

---

## 3. Structure, navigation and flows

### 3.1 Structure

Views in the left menu, in this order: **Overview, Workloads, Pods, Services, Nodes, Events**. One detail panel on the right, the same for all views. Three small overlays: cluster menu, action dialog, keyboard help.

The address holds the place, so reload, back and bookmarks work:

`/#c=CONTEXT&v=pods&ns=shop&q=web&f=problems&sel=pod/shop/web-abc&tab=logs`

- `c` missing: show the cluster picker. `c=demo:` is the demo. A colon keeps it apart from a real context called `demo`.
- `v` one of `overview workloads pods services nodes events`. Default `overview`.
- `sel` is `KIND/NS/NAME`, kind in lower case: `pod deployment statefulset daemonset job cronjob service node`. Nodes have an empty namespace: `node//NAME`. Every part is URI encoded.
- `key` is special, see 7.2.
- A view change, a cluster change and opening a panel add a history entry. Typing in the search replaces the entry.

### 3.2 Flows

**A. First start.** 1. Open the page. The picker shows all contexts. Nothing was contacted. 2. Choose one. The wheel turns. 3. Overview fills in while data arrives. The top bar shows the cluster, the namespace and the lock.

**B. "Something is broken."** 1. Overview says "6 pods need help". Below it is one help card per workload and state. 2. Click a card. The panel opens at Summary: what happened, the proof, what to try. 3. Tab Logs. For a crashed container it opens the output of the last run. 4. Close with Esc. The list is as it was.

**C. "Show me the logs of X."** 1. `/`, type a part of the name. 2. Enter moves the focus to the **first match**: the first row in a list, the first matching box in Overview and Nodes. Enter again opens it. 3. `l` opens Logs. If nothing matches, the focus stays in the search and "Nothing matches" is announced.

**D. Change the namespace.** `n`, type, Enter. All views follow. The choice stays for this cluster in the address.

**E. Restart a workload.** 1. Open the workload. 2. "Restart". 3. The dialog names the context and the cluster and shows the command. 4. Confirm. 5. New boxes come down and old ones go up. The panel shows "Restarting: 2 of 3 new pods ready".

**F. No permission for all namespaces.** 1. The cluster refuses to list pods in all namespaces. 2. The view asks: "You may not read all namespaces here. Which one do you want?" with an input. 3. The stream starts again with this namespace.

### 3.3 Keyboard

| Key | Action |
|---|---|
| `/` | Search. Then Enter or Down: go to the first match |
| `g` then `o w p s n e` | Go to Overview, Workloads, Pods, Services, Nodes, Events (second key within 1 s) |
| `c`, `n` | Cluster menu, namespace menu |
| Up, Down, `k`, `j` | Previous, next row |
| Enter | Open the row or box |
| `s`, `l`, `v` | Panel tab: Summary, Logs, eVents |
| Esc | Close the top overlay, then the panel, then clear the search |
| `?` | Keyboard help |

- Letter keys do nothing while an input has focus or with Ctrl, Alt or Meta.
- The help has a switch "Letter shortcuts". Off is saved in `localStorage`. Arrows, Enter and Esc always work.
- Tab order: skip link "Go to content", top bar, menu, view, panel.
- A list or a stack is one tab stop (roving `tabindex`). In a stack, Left and Right go to the next pod, Up and Down to the next stack.
- An opened panel does not take the focus from a list row, so Up and Down can walk through pods. Opened with Enter, it gets the focus on its title. Esc gives the focus back to the row.
- Dialogs use `<dialog>` with `showModal()`: the browser keeps the focus inside.

---

## 4. Screens

### 4.1 Frame

| Part | Size at 1100 px and wider |
|---|---|
| Top bar | height 56, padding 0 16, gap 12 |
| Menu | width 200, items 36 high, radius 8, kind icon 20, count on the right (12/16 muted) |
| View | the rest, padding 20 24, scrolls by itself |
| Panel | width 480, at 1600 px and wider 600. It pushes the view, it does not cover it |

| Width | Change |
|---|---|
| 800 to 1099 | Menu becomes 56 wide with icons and tooltips. Panel covers the view with shadow, width 480 |
| under 800 | Menu becomes a row under the top bar that scrolls sideways, 44 high. Panel covers the full screen. Rows become cards (4.4). Top bar: wheel, cluster, search icon, lock icon. Namespace moves into the menu row, first item. Motion switch and theme button are its last items |

No body scroll and no sideways page scroll at any width from 320 px.

**Top bar, left to right:** wheel and name; cluster button "Cluster **kind-kubequarium**"; namespace button "Namespace **All**"; search input 280 wide with a "/" hint; space; connection; lock; motion switch; theme button.

- **Cluster menu:** same list as the picker, plus "Demo cluster". Changing it closes the old streams and clears all data before the first new byte is shown.
- **Namespace menu:** a combobox: input on top, "All namespaces" first, then names from A to Z, each with its count of problem pods. Shows at most 200, the input filters. Names come from the `namespace` stream. If that is forbidden, from the pods seen.
- **Search:** filters the current view by name, namespace, workload, node, image and state label. Several words must all match. In Events also reason and message. It shows "12 of 300" inside the input.
- **Connection:** the wheel at 20 px and a word, see 4.10. The wheel next to the name has the same state.
- **Lock:** closed lock "Read-only" or open lock "Changes allowed" in `--warn-soft` with `--warn-t` text. Click opens a short text: why, and the flag to change it.

### 4.2 Cluster picker

A centred column, 560 wide, top 12vh. Above it: the wheel at 96 px, still. After a choice the picker closes, and Overview turns its wheel until the first pods arrive (4.3).

- Title "Which cluster do you want to see?" Text: "Nothing is contacted before you choose."
- One row per context, 64 high: context name (600), cluster name (muted), tags "current in kubectl" and lock state. Filter input when there are more than 8.
- Last row, set apart: "Demo cluster. Pretend data, safe to break."

| State | Shows |
|---|---|
| Loading | The wheel turns. Three gray rows, no movement |
| No contexts | "No cluster found in your kubeconfig." and `./kubequarium -kubeconfig FILE`. Demo row stays |
| Kubeconfig error (`info.error`) | The error text and "Try again". Demo row stays |
| Context in the address does not exist | Picker, with "The context X is not in your kubeconfig." |

### 4.3 Overview

From top to bottom:

1. **Title.** "6 pods need help" or "All 18 pods are fine". While loading: "Reading the cluster".
2. **Help cards** in one row that wraps to at most 2 rows, then "Show all 14". Card 232 wide, padding 12, left edge 4 px in the state text colour: figure 48, state label, workload name, "2 pods". One card per workload and state. Order: bad, warn; then name. Click opens the workload, or the pod if there is only one.
3. **Piers.** One per namespace, from A to Z. Namespaces `kube-*` and `local-path-storage` come last. Header 56 high: kind icon, name, "3 workloads", crane drawing on the right. A system pier without problems is closed: only its header with "Show 6 workloads".
4. **Nodes strip.** One small ship per node, 300 wide, without boxes: name, state, "6 of 110 pods". At most 12, then "Show all nodes".

**Workload card:** padding 10 11 0, radius 12. Line 1: kind icon 20 and name (one line; long names lose their middle, see 4.4). Line 2, one line: the kind word and the count, "StatefulSet, 2 of 2 ready", red or yellow when a pod is a problem. If line 2 is too long, the kind word is cut first, with "…". The count is never cut. The full line is in the `title` and in the name for screen readers. Below: rail, stack, quay. Cards stand from left to right, 12 apart, aligned at the top. They do not stretch: water shows between and after them. Rail, trolley, quay and crane are the same wood as the boxes, with ink lines. The card itself stays `--surface`, so text and state colours stay clear.

**A card is only as wide as its pods.** Columns: 1 to 6 pods stand in one row, with a width for at least 2. More pods: `max(6, ceil(sqrt(3 * n)))`, a block about three times as wide as high. Width = columns x (slot + 4) + 20, at least 176, at most the pier. So six small workloads need a pier about 1142 px wide for one row, else two rows, and 120 pods need 7 rows. While the view is open, a card may get wider but not narrower. It gets narrower only when namespace, search or box size changes.

- Pods with the same workload go into one card. Jobs of a CronJob share the CronJob card. Static pods and pods without an owner get a card each, with the Pod icon. An owner of an unknown kind gets a card from the pod data only, with the Workload icon and without actions.
- Order of cards and boxes: by name; boxes by creation time, then name. **A state change never moves a box.**
- Finished pods: the newest 3 are drawn, the others are text: "+12 finished".

**Size of boxes,** one size for the whole view, by the number of pods that match namespace and search:

| Pods | Box | Slot |
|---|---|---|
| 1 to 24 | 64 | 64 |
| 25 to 60 | 48 | 48 |
| 61 to 120 | 32 | 32 |
| over 120 | 20 | 24 |

The size changes only when the count passes a limit by 10 percent, or when the namespace or search changes. A card draws at most 150 boxes: problems first, then the oldest. The rest is a button "+240 ready", which opens the Pods list for this workload. The whole view draws at most 600.

**Box:** a `button`, min 24x24. Name for screen readers: "web-abc, Ready". Hover or focus for 300 ms: a tooltip with the name, label, reason, restarts, node. Click opens the panel. The selected box has a 3 px `--accent` ring.

| State | Shows |
|---|---|
| Loading | Piers appear as data arrives. Boxes that exist already appear without `lower`. Before the first data: the wheel at 64 px turns over an empty pier |
| Empty cluster or namespace | An empty quay and "No pods in shop." With a search: "Nothing matches 'abc'." and "Clear search" |
| Workload with 0 pods | Card with an empty quay: "Scaled to 0", "No jobs yet" or "Suspended" |

### 4.4 Lists: Workloads, Pods, Services, Events

One table component. Header 36 high, sticky. Rows 40 high, one line. Cells 14/20, padding 0 12. `table-layout: fixed`, widths below. Hover `--sunk`. Selected `--accent-soft` with a 3 px `--accent` left edge. Problem rows have no tint: the icon and the coloured label are enough.

| List | Columns (width in px, `*` takes the rest) | First order |
|---|---|---|
| Workloads | state icon 36, Name *, Kind 130 (icon and word), Namespace 140, Pods 120 ("3 of 4 ready"), Images 220, Age 64 | problems, then name |
| Pods | state icon 36, Name *, State 230 (label and muted reason), Restarts 80, Workload 150, Node 150, Age 64 | problems, then name |
| Services | Name *, Namespace 140, Type 110, Address 150, Ports 160, Pods 120 ("3 ready", "none") | name |
| Events | warning sign 24, Age 64, Object 260, Reason 150, Message * (2 lines), Count 64 | newest |

- The namespace column hides when one namespace is chosen. In Pods, the namespace is a muted prefix `shop /` when all are shown.
- Columns that do not fit hide from the right side in this order: Images, Node, Workload, Restarts. Use container queries, because the panel changes the width.
- Long names lose their middle: the last 11 characters always stay (`kube-contr…control-plane`). The full name is in the `title`.
- Kind icons, 16 px, stand before the word in: the Kind column, links to a workload, node or service, the object of an event, and the headers Workload, Node and Namespace.
- Click on a header sorts, second click turns the order. `aria-sort` is set. While the pointer is over the table or a row has focus, rows do not change place. New rows wait behind a button "3 new rows".
- **Filter chips** above the table. Pods: All, Problems, Not ready, Finished. Workloads: All, Problems, and one per kind. Events: All, Warnings. Each has a count.
- 500 rows are drawn, then "Show 500 more".
- State icon of a workload: the worst state among its pods, 20 px. Order: bad, warn, wait, fine, calm.
- Under 800 px a row is a card with two lines: icon and name; then state, namespace and age. Height 60. No header.

| State | Shows |
|---|---|
| Loading | Rows as they arrive, under them "Reading...". Before the first: 6 gray rows |
| Empty | "No services in shop." With a filter: "Nothing matches." and "Clear filters" |
| Forbidden | "You may not read services in this cluster." and the ClusterRole rule that is missing. Other views still work |

### 4.5 Nodes

Cards min 340 wide. Header: kind icon, name, state text. Then the ship from `figure.html` with 32 px boxes on deck (20 px when over 24 on one ship, at most 60, then "+14"). Under the ship a line: version, CPU, memory, "6 of 110 pods". The hull is wood. Only the painted band along the deck has the colour of the node state.

- Tone: `fine` ready. `warn` with the text "No new pods" when `unschedulable`. `bad` "Not ready". Pressure conditions add the text "Low on memory", "Low on disk" or "Too many processes" and tone `warn`.
- With one namespace chosen, only its boxes have full opacity. The others are 30 percent and not in the tab order. The count stays for all pods we can see.
- If pods are read for one namespace only, the count text is "6 pods in shop".
- Pods without a node wait on a strip on top: "Waiting for a node", with the `noroom` and `starting` boxes.
- Forbidden: "You may not read nodes. Pods still show the name of their node."

### 4.6 Detail panel

Header 72 high: figure 64 for a pod, kind icon 40 for all others, name (600, wraps), "Pod in shop", buttons Copy name, Expand, Close. Expand makes the panel fill the view area. Below: tabs 40 high. Below: content with padding 16, scrolls by itself. Action buttons are at the bottom, 56 high, always visible.

**Pod, tab Summary**

1. Problem box (only for a problem): `--bad-soft` or `--warn-soft`, radius 12. Title, one or two sentences, "Proof" as a list, "What to try". Text from 4.9.
2. Facts, two columns: State, Ready since, Node (link), Workload (link), Restarts, Pod IP, Age. Services that select this pod (links).
3. Containers: one row each: name, image, state, restarts, last exit code and reason, memory limit. Init containers first, marked "init".
4. Conditions: table with name, True or False, reason, since. A false `Ready`, `ContainersReady`, `PodScheduled` or `Initialized` has the sign `bang`.
5. Labels, closed by default.

**Pod, tab Logs:** see 4.7. **Pod, tab Events** with a count: newest first, age, reason, count, message. Empty: "No recent events. Kubernetes usually forgets them after one hour." (default of the API server, from memory).

**Workload:** Summary: worst problem of its pods; "3 of 4 ready", updated, available; the progress line of 7.5; paused; schedule and last run for a CronJob; images; conditions; its pods as 32 px boxes with names. Tab Events: events of the workload and its pods. No Logs tab: a pod list with "Logs" links.

**Service:** type, address, ports (`80 to http, TCP`), selector, and the pods that match it as boxes. "No pod matches this selector" is a warning. Without a selector: "This service has no selector, so Kubequarium cannot see its pods."

**Node:** state, conditions, version, capacity, its pods as a list.

If the object goes away while the panel is open, the panel stays with "This pod is gone", the last data and the last logs. Buttons are off. If its workload has pods, a link "Show the pods of web".

### 4.7 Logs

Toolbar, 40 high, wraps: container select; "Previous run" switch; find input with "3 of 17" and arrows; "Only matches" switch; Pause; Copy; Wrap switch; Time switch.

- Text 12.5/20 mono on `--log-bg`. Text is `textContent`, never HTML. Colour codes are removed.
- First container: the first one with a problem, else the first normal one. "All containers" is in the select when there is more than one, and gives a `[name]` prefix.
- **Previous run** is on only if the container has restarted. It loads one time and ends with "End of the previous run. Exit code 3."
- A crashed container that waits shows its last run. The note says: "This is the last run. It stopped with exit code 3."
- Buffer 2000 lines. When the user scrolls up, the view stays, and a button shows "124 new lines". Pause does the same by hand.
- Find: Enter next, Shift+Enter previous. Matches have `--warn` background with `--fig` text, the current one also a 2 px `--log-ink` outline.
- Copy takes the lines in the buffer, or only the matches if "Only matches" is on. Feedback: "Copied 312 lines".
- DOM: add lines in one batch per animation frame, at most 2000 line nodes, `content-visibility: auto` on blocks of 100.

| State | Shows |
|---|---|
| Opening | "Opening the log..." after 300 ms |
| No lines yet | "The container runs, but it wrote nothing yet." |
| Not started | "The container has not started. See Summary." |
| Forbidden | "You may not read logs in this namespace." |
| Lost | Lines stay. A line says "Connection lost. Trying again." After it is back: "Connected again. Lines may be missing." |

### 4.8 Action dialog

See section 7.

### 4.9 Problem texts

`web/explain.js` returns `{ title, text, proof[], tries[] }`. No story words. Proof lines are what Kubernetes says: reason, exit code, restarts, message.

| State | Text | What to try |
|---|---|---|
| `crash` | The program starts, stops with an error, and Kubernetes starts it again. It has restarted {n} times. | Read the log of the last run. Check the last change of {workload} |
| `crash`, exit code 0 | The program ends without an error, and Kubernetes starts it again. It has restarted {n} times. | A {kind} needs a program that keeps running. For work that ends, use a Job. If events show "Liveness probe failed", check that probe |
| `oom` | The program used more memory than its limit of {limit} Mi, so it was stopped. (No limit known: "than it could get") | Raise the memory limit, or find out why it needs more |
| `image` | The node cannot download the image {image}. | Check the name and the version. If the registry is private, check the pull secret |
| `config` | The pod needs a ConfigMap or Secret that does not exist: {message} | Create it, or correct the name |
| `noroom` | No node can take this pod: {message} | Lower its requests, free some room, or add a node |
| `notready` | The program runs, but its readiness check fails. Services do not send traffic to it. | Read the log. Check the readiness probe |
| `failed` | The program stopped with exit code {code}. (No code: "The pod failed: {message}") | Read the log |
| `unknown` | The node {node} does not answer, so the real state is not known. | Check the node |

A reason that we do not know shows `failed` with the raw reason and message. Never guess.

### 4.10 Connection states

One rule: **old data is never shown as live data.** The store finds the state, one time for all modules.

A kind is **settled** when it is synced or has an error. So a forbidden kind does not keep the app in "Reading". Each of the five workload sources counts as its own kind. An error of the kind `cluster` comes before all others and nothing else follows it, so the store sets it as the error of **every** kind. The next `link UP` removes it. The **first match** from top to bottom is the state:

| Order | State | When | Top bar | View |
|---|---|---|---|---|
| 1 | `down` | The event stream to the local program is closed | wheel `off`, "Not connected" | Bar: "Kubequarium does not run any more. Start it again in your terminal." Old data as in `stale`. Tries again every 3 s |
| 2 | `login` | A kind has the error `unauthorized` | wheel `off`, "Login needed" | "Your login for this cluster does not work. Log in again in your terminal, then try again." with the error and "Try again". Old data as in `stale` |
| 3 | `stale` | Pods were synced once, and now have the error `unreachable` or `other` | wheel `off`, "Old data" | Bar: "The cluster does not answer. This is how it was at 14:03." All motion stops. Scene opacity 60 percent. Actions off |
| 4 | `noanswer` | Pods were never synced and have the error `unreachable` or `other` | wheel `off`, "No answer" | Full view: "The cluster does not answer." For `other`: "Kubequarium cannot open this cluster." Both with the error, "Try again", "Choose another cluster" |
| 5 | `namespace` | Pods have the error `forbidden` or `outside` | wheel `on`, "Partly live" | The question of flow F. If one namespace is read already: "You may not read pods in shop." and the same input. For `outside`: "Kubequarium was started for the namespace shop only." and a button "Show shop", no input |
| 6 | `loading` | One or more kinds are not settled | wheel `wait` turns, "Reading" | Data as it arrives |
| 7 | `partly` | All settled, one or more with an error | wheel `on`, "Partly live" | Only the views of these kinds show a bar with the reason |
| 8 | `live` | All synced, no errors | wheel `on`, "Live" | Normal |

An error goes away with the next `OK` or `SYNCED` of this kind. An error does not undo `SYNCED`, only `link UP` does. So after an `OK`, a kind that was never synced on this connection is not settled, and a synced one is live again.

Bars are `role="status"`, 40 high, on top of the view.

---

## 5. Visual system

### 5.1 Colour

All values are in the `TOKENS` block of `figure.html`. Theme: `data-theme="light"` or `"dark"` on `<html>`. Default is the system setting; the button saves the choice in `localStorage`.

| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg` / `--surface` / `--sunk` | `#f3f6f9` `#ffffff` `#e8eef3` | `#0e1a26` `#162534` `#0a141e` | Page, card, hover |
| `--line` / `--line-strong` | `#cfd9e2` `#71859a` | `#2b3e50` `#7088a0` | Divider, border of inputs |
| `--ink` / `--muted` | `#14293d` `#4d6277` | `#e8f0f7` `#a3b6c8` | Text |
| `--accent` / `--on-accent` / `--accent-soft` | `#0b63b0` `#ffffff` `#dcebf9` | `#7cbcf5` `#0a1622` `#1d3a55` | Focus, links, main button, selected |
| `--fine` / `--fine-t` | `#7fd0c4` `#0b665a` | `#58b3a6` `#7fd9cb` | Fill, text |
| `--wait` / `--wait-t` | `#a9c9f0` `#22589b` | `#86aede` `#a9cdf6` | Fill, text |
| `--warn` / `--warn-t` / `--warn-soft` | `#ffc24d` `#7f5000` `#fff1d1` | `#f0b03f` `#ffcb66` `#3a2e14` | Fill, text, box |
| `--bad` / `--bad-t` / `--bad-soft` | `#f0705c` `#b3261e` `#fde5e0` | `#ee7462` `#ff9e90` `#41211f` | Fill, text, box |
| `--calm` / `--calm-t` | `#ccd5dd` `#4d6277` | `#8a9bab` `#a3b6c8` | Fill, text |
| `--fig` / `--rim` | `#14293d` `#14293d` | `#0a1622` `#7088a0` | Face and lines on a state colour, ring of the sign |
| `--wood` / `--plank` / `--cream` | `#c08a55` `#ead2af` `#fff8ea` | `#a97a4a` `#54402c` `#7a5c3d` | Crates, wheel, scene / badge of the kind icons / light parts of the signs |
| `--metal` / `--light` | `#aab6c1` white 50 % | `#8294a5` white 33 % | Corners and highlights of a box from 48 px up |
| `--edge` / `--edge-small` / `--grain` | `#14293d` `#14293d` `#8a5a30` | `#e8f0f7` `#8fa5ba` `#d3a873` | Outline of wood, the same up to 24 px, ropes and plank lines |
| `--water` `--wave` | see file | see file | Only decoration, never meaning |
| `--log-bg` / `--log-ink` | `#10202f` `#e4edf5` | `#0a141e` `#e4edf5` | Logs |

Contrast, computed with the WCAG formula. Text needs 4.5, shapes 3.

| Pair | Light | Dark |
|---|---|---|
| ink on bg / surface / sunk | 13.69 / 14.85 / 12.70 | 15.27 / 13.53 / 16.12 |
| ink on accent-soft / warn-soft / bad-soft | 12.23 / 13.26 / 12.35 | 10.20 / 11.54 / 12.47 |
| muted on bg / surface / sunk / accent-soft | 5.82 / 6.31 / 5.39 / 5.20 | 8.44 / 7.48 / 8.91 / 5.64 |
| muted on warn-soft / bad-soft | 5.63 / 5.24 | 6.38 / 6.90 |
| accent on surface / bg / accent-soft / water | 6.13 / 5.65 / 5.05 / 4.51 | 7.69 / 8.68 / 5.80 / 5.21 |
| on-accent on accent | 6.13 | 9.01 |
| fine-t, wait-t, warn-t, bad-t on surface | 6.86, 7.15, 6.89, 6.54 | 9.41, 9.46, 10.37, 7.82 |
| warn-t on warn-soft, bad-t on bad-soft | 6.15, 5.43 | 8.85, 7.21 |
| warn-t, bad-t on accent-soft | 5.67, 5.38 | 7.82, 5.90 |
| fig on fine / wait / warn / bad / calm (face, small sign) | 8.29 / 8.70 / 9.25 / 5.07 / 9.99 | 7.31 / 7.93 / 9.55 / 6.35 / 6.39 |
| ink on plank / cream / wood (lines of the kind icons) | 10.14 / 14.05 / 4.95 | 8.50 / 5.32 / 3.27 |
| edge / edge-small on surface (outline of a box) | 14.85 / 14.85 | 13.53 / 6.13 |
| edge / fig on wood | 4.95 / 4.95 | 3.27 / 4.84 |
| grain on surface (rope) | 5.86 | 7.13 |
| line-strong on surface / bg / sunk | 3.80 / 3.51 / 3.25 | 4.24 / 4.79 / 5.05 |
| log-ink on log-bg | 13.96 | 15.67 |

- Boxes: the outline and the line between wood and front do the work in both themes. **Never remove them.** Draw boxes only on `--surface`.
- State colour next to wood is weak without that line: warn 1.87 / 1.97, bad 1.02 / 1.31, fine 1.67 / 1.51. The line reaches 4.95 / 4.84 on wood and at least 5.07 on every state colour.
- Wood and the yellow warning: wood is darker and has much less colour (OKLCH chroma 0.096 against 0.147 in light, 0.087 against 0.144 in dark). Do not make `--wood` lighter or more yellow.
- In dark mode small boxes use `--edge-small`. A white outline on 120 boxes is louder than the state colour.
- Wheel: it is read by its ink lines on the surface (14.85 and 13.53), not by the wood.
- `--line-strong` on `--water` is 2.79 and 2.87: do not put controls or hooks on water.

### 5.2 Type, space, shape

| Token | Value |
|---|---|
| Heading font | Baloo 2, 700, already a dependency (one file, 19 KB). Only for h1, h2 and the name |
| Text font | `system-ui, sans-serif`. Tables need a calm font. No new dependency |
| Mono | `ui-monospace, monospace` |
| Sizes | h1 28/36, h2 20/28, h3 14/20 600, text 14/20, small 12/16, log 12.5/20 |
| Numbers | `font-variant-numeric: tabular-nums` in tables and counts |
| Space | 4, 8, 12, 16, 20, 24, 40 |
| Radius | 8 control, 12 card, 16 pier and dialog |
| Shadow | `--shadow`, only for things that float: menus, tooltip, dialog, covering panel |
| Control | 36 high, under 800 px 44 high |
| Focus | `outline: 3px solid var(--accent); outline-offset: 2px`, on every control and every box |

### 5.3 Icons

Inline SVG, round line ends. Three families, all in `figure.html` except the last:

- State signs: `SIGNS`, 12 px grid. `MINI_SIGN` has simpler lines for `oom` and `config` up to 24 px. The small `oom` box is also bulged and has burst lines, so it differs from `config` by its outline.
- Wheel and kind icons: block `WHEEL AND KIND ICONS`, 48 px grid with the porthole, and a 20 px grid without it up to 24 px.
- Interface icons: 16 px grid, stroke 1.8, in `web/icons.js`: search, lock, unlock, sun, moon, copy, expand, close, pause, play, check, chevron, up, down, minus, plus.

No emoji. Each icon-only button has an `aria-label` and a `title`.

---

## 6. Motion

### 6.1 Rules

1. Motion shows a change, a state, or life. A pod that failed for good lies still. The only pure decoration is the water.
2. **Healthy moves are small and quick. Problem moves are big and slow.** Healthy: at most 4 units up, 2.5 degrees or 9 percent. Problems: up to 20 degrees or 14 percent. So the eye goes to the problem first. `wake` and `cheer` are bigger, because they are changes.
3. The picture is never late. A new state replaces the old drawing at once. A running animation is cancelled, not waited for.
4. Data that exists when the page connects, or comes after a reconnect, appears without motion. Motion starts for a kind after its `SYNCED`.
5. Only `transform` and `opacity` are animated, with the Web Animations API.
6. `prefers-reduced-motion: reduce`, the motion switch on "off", stale data or a hidden tab: no animation at all.
7. **Motion switch.** A visible button in the top bar, with the pause or play icon and the name "Motion" (`aria-pressed`). It calls `setMotion(on)`, which cancels all running animations, stops the director and sets `data-motion="off"` on `<html>` for the CSS transitions. Off looks the same as reduced motion. The choice is saved in `localStorage` as `motion`, and `app.js` applies it before the first drawing. If the system asks for reduced motion, the system wins: the switch shows "off" and cannot be turned on, with the reason as tooltip. This is needed because the loops run longer than 5 seconds (WCAG 2.2.2).

### 6.2 Changes of state

Names, keyframes and easing are in `MOVES`, `EASE` and `AT` in `figure.html`. Offsets are in units of the 48 grid. `play()` multiplies them by 20/48 for the small drawing and uses its own origins, so a move has the same proportion at each size. A small box without eyes moves its sign for `look` and `blink`.

| Trigger | Move | Duration | Easing | What the user sees | Reduced motion |
|---|---|---|---|---|---|
| New pod | `lower`, then the loop of its state | 900 ms | move `.6,0,.3,1` | Box comes down from the rail on the hook | Box is there, 2 s ring in `--accent` |
| `starting` to `warming` | `land` | 280 ms | out `.2,.8,.2,1` | Hook goes, box sits down | New drawing |
| any to `ready` | `wake` | 480 ms | out | Eyes open, one small jump, green | New drawing |
| All pods of a workload become ready, and it was not so before | `cheer`, box after box, 70 ms apart, at most 24 boxes | 560 ms each | out | A wave of jumps along the quay | Nothing |
| to `crash`, or `restarts` goes up in `crash` | `retry` | 1200 ms | ease-in-out | Stands up, shakes, falls | New drawing |
| to `oom`, or `restarts` goes up in `oom` | `swell` | 800 ms | move | Swells until it bursts | New drawing |
| to `image` | `seek` | 1200 ms | ease-in-out | Outline fades and comes back | New drawing |
| to `config` | `look` | 1400 ms | move | Eyes look left and right | New drawing |
| to `notready` | `wobble` | 1100 ms | ease-in-out | Box sways on the quay | New drawing |
| to `noroom` | `swayFar` loop | 2400 ms per swing | ease-in-out | Swings wide on the hook | New drawing |
| to `failed` | `topple` | 500 ms | in `.5,0,.9,.4` | Falls once and stays | New drawing |
| to `done` | `nod` | 700 ms | ease-in-out | Nods twice | New drawing |
| to `unknown` | `fade` | 1600 ms | ease-in-out | Fades and comes back | New drawing |
| Pod deleted | `lift`, then the slot closes | 600 ms, slot 200 ms | in | Hook lifts it away | Removed at once |
| Wheel, to `loading` | `turn` loop | 4 s per turn | linear | Turns | Stands, with the word |
| Wheel, to `live`, `partly` or `namespace` | `settle` | 600 ms | out | Runs out and stands still | Stands |
| Wheel, to `down`, `login`, `stale` or `noanswer` | `slip`, one time | 900 ms | ease-in-out | Slips, then hangs askew | Hangs askew |

- `leaving` lasts as long as the pod is `Terminating`: the box hangs still. `lift` runs only when the pod is really deleted.
- A deleted pod that was never `leaving` also gets `lift`. During `lift` it is `aria-hidden` and has no tab stop.
- The trolley stands above the first hanging box of the first row and slides there in 300 ms. No hanging box: no trolley. Box size 20: no trolley.
- The wheel is the one thing that may still play `slip` when the data is stale.

### 6.3 At rest

- `sway` (starting) and `swayFar` (noroom) loop, for at most **24** boxes that are visible on the screen.
- **The director** (`createDirector`) is one timer, every 1200 ms. In each tick it picks **up to 8** visible boxes at rest and gives each one move from `IDLE`, by chance. The starts are spread over the tick, so boxes never move in step. A healthy box rests at least 3 s between two moves, a problem 5 s. At most 4 of the 8 are problems, and they are picked first.
- Healthy life has six moves: `blink`, `blink2`, `peek` (looks around), `hop`, `hum` (rocks) and `stretch`. With 24 pods each one moves about every 4 s. With 300 visible pods, about 7 boxes start a move in each second, and a few problem pods still move about every 5 s each.
- `failed` and `leaving` are never picked: they are final.
- The water moves by 5 percent of its width (about 60 px, one wave) in 9 s, only for piers on the screen. A paler row behind it moves the other way in 14 s.
- The load of a crane swings by 5 degrees, and a ship goes up and down by 3 px. Both only on the screen.
- A box under the pointer makes its small move at once.

The figure sheet replays also `topple` and `lift`, so that they can be judged. The app follows the limits here.

### 6.4 Limits

| Limit | Value |
|---|---|
| Moves that change state, at once | 24. More: only a 150 ms fade |
| New or deleted pods in one update | Over 12 in one card: no `lower` or `lift`, a 150 ms fade |
| Box size 20 | All moves, scaled. Eyes are only 1.3 px, so `hop`, `hum` and `stretch` carry most of the life |
| Off screen (`IntersectionObserver`) | No animation |

Measured with the real app (step 7 of 9.6): 300 pods in Overview, 222 boxes of 20 px on the screen at 1280x800, Chrome 158, Intel i7-1265U with 10 cores, power mode "balanced". The kind cluster and the desktop of the user were running too. Each run starts after the first second. "95 %" is the time that 95 percent of the frames stay under.

| Chrome renders with | Runs | 95 % (ms) | Empty page | Load | Result |
|---|---|---|---|---|---|
| Graphics chip (Iris Xe), like a user | 5 of 10 s | 16.8, 16.7, 16.7, 16.7, 16.8 | 16.7 to 16.8 | 2.1 to 3.5 | passed, 5 of 5. About 1 core |
| The processor only | 5 of 5 s | 16.8, 16.8, 16.8, 16.7, 16.8 | 16.7 to 16.8 | 2.6 to 3.9 | passed, 5 of 5 |
| The processor only | 5 of 10 s | 16.7, 16.8, 33.4, 50.0, 50.0 | 16.7 to 16.8 | 4.9 to 7.7 | **failed**, 2 of 5 |

Without a graphics chip the page needs 5 to 7 cores, and every single motion costs most of that: one swinging crane alone needs 5 to 6, because Chrome then puts the whole screen together on the processor. So fewer moves would not help much there. The page before step 3 was about the same, measured in turns with this one (246, 272, 214, 207 frames in 5 s against 295, 210, 180, 198). The switch "Motion" brings it down to under 1 core. Phones: not measured.

### 6.5 Interface motion

Panel opens 200 ms (out), closes 140 ms (in). Dialog 160 ms, opacity and 8 px. Menu 120 ms. Toast 200 ms. Rows and numbers do not move. Reduced motion: 0 ms.

---

## 7. Write actions

### 7.1 Gating

All four must be true, and the Go program checks the first three for every request:

1. The program was started with `-allow-write CONTEXT`. The flag can be repeated. A name that is not in the kubeconfig stops the start with an error.
2. The request has the right key (7.2).
3. The request is exactly one of the three actions of 7.3. With `-namespace`, its namespace must be this one, else `outside`.
4. The user confirmed the dialog. The data is live.

| Case | Buttons |
|---|---|
| Context without the flag | Visible, with a lock icon. They open the dialog with "This cluster is read-only here", the command, "Copy command", and no confirm button |
| Allowed | Normal. The top bar shows "Changes allowed" |
| Action not possible | Disabled, with the reason as text below, see 7.3 |
| Demo | Allowed, on the pretend cluster only |

### 7.2 The key

Today other users of the same computer can open the page. Reading stays like this. Writing must not. So:

- With `-allow-write`, the program makes a random key of 32 bytes at start and prints `http://127.0.0.1:7878/#key=...`.
- `web/nav.js` reads `key` at load **and on every `hashchange`**, before it reads the route. So pasting the address into an open tab works. It saves the key in `sessionStorage` and removes it from the address with `replaceState`. A pasted `#key=...` replaces the whole hash, so `nav.js` keeps the last route in memory: if the new hash has only a key, it puts the **last route back** (cluster, view, namespace, selection). At load there is no last route, and the picker opens. Then it tells its listeners. `nav.key()` returns it. No other module reads it from the address.
- The page sends the key only as the header `X-Kubequarium-Key`.
- The server compares in constant time. It also needs `Content-Type: application/json` and an `Origin` header that is equal to its own address. The checks of `localOnly` stay.
- A tab without a key shows "Read-only in this tab. To make changes, open the address from your terminal."

### 7.3 The actions

| Action | For | Not possible when (text) | Command, after the prefix |
|---|---|---|---|
| Scale | Deployment, StatefulSet | | `-n NS scale deployment/NAME --replicas=N` |
| Restart | Deployment, StatefulSet, DaemonSet | Paused: "This deployment is paused." | `-n NS rollout restart deployment/NAME` |
| Delete pod | Pod | Static pod: "The node manages this pod." Already leaving: "It is already leaving." | `-n NS delete pod NAME` |

**The command must reach the same cluster in any terminal.** A context name alone is not enough: another kubeconfig can have the same name for another cluster. So the prefix always names the file, also when no flag was used:

| Where the kubeconfig came from | Prefix |
|---|---|
| `-kubeconfig FILE` | `kubectl --kubeconfig '/abs/FILE' --context 'C'` |
| `$KUBECONFIG` with one file | the same, with this file |
| `$KUBECONFIG` with several files | `KUBECONFIG='/abs/a:/abs/b' kubectl --context 'C'` |
| Default | `kubectl --kubeconfig '/home/me/.kube/config' --context 'C'` |

`main.go` makes the paths absolute at start, drops empty parts, keeps the order, and gives the list to `info.kubeconfig`. The program itself reads these same absolute paths. The separator between files is the one of the system, `info.pathSeparator`.

Shell quoting, only in `ui.kubectl`: paths and the context always stand in single quotes. Other values stay plain if they have only `A-Za-z0-9._:/@-`, else they are quoted too. A single quote inside becomes `'\''`. A value with a line break or another control character gives no command, but the text "This name cannot be shown as a safe command." The commands are for a POSIX shell.

What the server sends to Kubernetes:

- Scale: `PATCH .../deployments|statefulsets/NAME/scale`, merge patch `{"spec":{"replicas":N}}`. N from 0 to 500.
- Restart: `PATCH .../deployments|statefulsets|daemonsets/NAME`, strategic merge patch that sets only the pod template annotation `kubectl.kubernetes.io/restartedAt` to the time now (RFC 3339).
- Delete: `DELETE .../pods/NAME` with the precondition `uid`. So a new StatefulSet pod with the same name is safe.
- After a scale or restart the server returns the `metadata.generation` of the workload. The answer to a restart has it. The answer to a scale does not (`Scale` has no generation), so the server sends one `GET` for the workload. If this `GET` fails, the change is still accepted, and `generation` is `null`.

### 7.4 The dialog

Width 480, radius 16. Content from top to bottom:

1. Title: "Scale web?", "Restart web?", "Delete pod web-abc?"
2. A box in `--sunk` with three lines: "Context **C**", "Cluster **its cluster name in the kubeconfig**", "Namespace **shop**". Context and cluster are both shown, also when they are equal.
3. What will happen:
   - Scale: a number input with minus and plus, "From 3 to 5 pods". The boxes are drawn: new ones as outlines, leaving ones gray (at most 20). Hint: "An autoscaler can change this number back." To 0: checkbox "I know that web will stop", needed. StatefulSet: "Scale only when all its pods are healthy." ([Kubernetes docs](https://kubernetes.io/docs/tasks/run-application/scale-stateful-set/))
   - Restart: "All 3 pods are replaced, step by step." With the strategy `OnDelete`: "Pods are replaced only when you delete them." With `Recreate`: "All pods stop first. web will be down for a moment." With a partition: "Only pods with the number {partition} or higher are replaced."
   - Delete with owner: "web makes a new pod." Without owner: "**Nothing makes this pod again.**" and a checkbox, needed. Last ready pod of its workload: "This is the only ready pod."
4. "Same as" and the command in mono, wrapped, with Copy. It follows the number.
5. Buttons: Cancel, and the action word: "Scale to 5", "Restart", "Delete pod". Delete is `#b3261e` with white (6.54), dark `#ff9e90` with `#0a1622` (9.16).

The focus starts on Cancel, for Scale on the number. Enter in the number does not confirm. If the live number changes, "From 3" follows. If the object goes away, the confirm button is off.

### 7.5 Progress and result

- Sending: the button shows "Sending..." and is off. Cancel is off, because the request is already on its way. Timeout 15 s: "No answer. The change may or may not have happened. Check the state."
- Accepted: the dialog closes. A toast: "web: Kubernetes accepted the change." The panel shows a progress line from live data: "Scaling: 4 of 5 ready", "Restarting: 2 of 3 new pods ready". Done: the line turns into "Done" for 5 s. After 5 minutes: "This takes long. See the pods."
- **When is it done?** Right after the answer the browser still holds the old object, and its numbers look finished. So nothing is judged before the *gate* is open: `workload.generation >= result.generation` and `workload.observedGeneration >= workload.generation`. Before that the line says "Waiting for Kubernetes". Then all conditions of the row must be true:

| Kind | Restart is done | Scale to N is done |
|---|---|---|
| Deployment | `updated == desired`, `replicas == updated`, `available == desired` | the same, and `desired == N` |
| StatefulSet, `RollingUpdate` | `updated >= desired - partition`, `replicas == desired`, `available == desired` | `desired == N`, `replicas == N`, `available == N`. `updated` does not count: a partition can keep old pods on purpose |
| DaemonSet, `RollingUpdate` | `updated == desired`, `available == desired` | cannot be scaled |
| StatefulSet or DaemonSet, `OnDelete` | never "Done". After the gate: "Saved. A pod changes only when you delete it: 1 of 3 are new." | StatefulSet: as above |

- Special cases, checked before the table:
  - `generation` is `null`, or somebody changed the workload again (`workload.generation > result.generation`): "Accepted. Kubequarium cannot follow this change exactly." Never "Done".
  - A Deployment with the condition `Progressing` = False: "Kubernetes gave up waiting. See the pods."
- Delete is done when the pod with this `uid` is gone.
- `web/progress.js` holds this logic as pure functions. It is the only place that may say "Done".
- Failed: the dialog stays open with a `--bad-soft` box:

| Code | HTTP | Text |
|---|---|---|
| `readonly` | 403 | This cluster is read-only here. |
| `outside` | 403 | Kubequarium was started for the namespace {ns} only. |
| `badkey` | 401 | This tab has no right to change things. Open the address from your terminal. |
| `unauthorized` | 401 | Your login for this cluster does not work. Log in again in your terminal, then try again. |
| `invalid` | 400 | The request is not valid: {message} |
| `forbidden` | 403 | Your user may not do this in {ns}. {message} |
| `gone` | 404 | It does not exist any more. |
| `conflict` | 409 | It changed in the meantime. Look again, then try again. |
| `rejected` | 422 | The cluster refused it: {message} |
| `unreachable` | 502 | The cluster did not answer. Check the state before you try again. |
| `timeout` | none, `source.act` makes it after 15 s | No answer. The change may or may not have happened. Check the state. |

No automatic retry of a write, ever. The server writes one line per write to the terminal: time, context, action, object, result.

---

## 8. Technical notes

### 8.1 Rendering: DOM with inline SVG

| | DOM and SVG | Canvas | WebGL (now) |
|---|---|---|---|
| Focus, names, click | From the browser | By hand | By hand |
| Sharp at 16 px, light and dark | Yes, with CSS tokens | By hand | Hard |
| 300 boxes | A few thousand small nodes, measured fast enough | Fast | Fast |
| Same drawing in tables | Yes | No | No |

There is no free camera. The page scrolls. Remove Three.js.

Update boxes by key (pod id). Change a slot only if its state or size changed. Never rebuild a whole card for one pod.

### 8.2 What to keep, change, delete

- Keep: `kube.go` transport idea, `watch.go` informers, `logs.go` readers, `localOnly`, the build into one file, the `test/chrome.mjs` helper.
- New front end in `web/`. The old one in `src/` works until the last step.
- Delete in the last step: `src/`, `three`, `test/core.test.js`, `test/live-source.test.js`, `test/live.mjs.orig`, the endpoints `/api/contexts`, `/api/stream`, `/api/logs`.

**CSP.** `script-src 'unsafe-inline'` goes away. At start the program computes the SHA-256 of the text between `<script>` and `</script>` of each embedded page and sends `script-src 'sha256-...'` for it. A page has exactly one script and no `on...` attributes; the start fails with a clear error if the program finds another number of scripts. `style-src 'unsafe-inline'` stays, because box and card sizes are style attributes. The other directives stay. The page opened as a file has no CSP and still works.

### 8.3 New Kubernetes resources and fields

Reading, `GET` only. Add to `allowed` and to the ClusterRole `kubequarium` in `test/cluster.yaml` with `get, list, watch`:

| API group | Resources | Why |
|---|---|---|
| core | `services`, `namespaces` | Services view, namespace menu |
| `apps` | `statefulsets`, `daemonsets` | Workloads |
| `batch` | `jobs`, `cronjobs` | Workloads |

Also `GET` of one Deployment or StatefulSet by name, only for the generation after a scale (7.3). The role needs nothing new for it.

Writing, in a **separate** ClusterRole `kubequarium-write`, and a separate transport `writeOnly` that is made only for one accepted action:

| Verb | Resource |
|---|---|
| patch | `deployments/scale`, `statefulsets/scale` |
| patch | `deployments`, `statefulsets`, `daemonsets` |
| delete | `pods` |

`patch` on a deployment can change everything in it. Kubernetes has no smaller right for a restart. So the program, not the role, is the limit: it builds the body itself and never takes one from the browser.

New fields in the browser: pod uid, labels, IP, creation time, conditions, and the containers with state. Workload selector, conditions, images, generations. Service address, ports, selector. Node version, capacity, conditions. The paths of the kubeconfig files, but never their content. **Never:** environment values, commands and arguments, annotations (they can hold a full copy of the object with its environment), volumes, Secrets. ConfigMap and Secret names may appear in Kubernetes messages. README must say "API server address" instead of "Addresses", because pod and service addresses are shown now.

CPU and memory come from Metrics Server (`metrics.k8s.io`), every 15 s, because it has no watch. They are extra: without them the status of the connection stays the same, the boxes stay empty, and the page says why. A box fills in steps of 10 percent of the memory limit of its fullest container. From 90 percent it is yellow and sweats, but it is not in the list of problems: only the gull tells it. A ship lies deeper with the larger share of CPU and memory.

Not read on purpose: EndpointSlices, autoscalers. ReplicaSets and ControllerRevisions are read only for the History tab, see `design-rollout.md`. "Pods of a service" is a match of labels, and the UI says "match", not "endpoints".

### 8.4 Limits and safety

- `-namespace` limits every endpoint: `/api/watch`, `/api/log` and `/api/action`. Another namespace gets `outside`. (Today `/api/logs` does not check this.)
- **Errors of a login.** HTTP 401 is `unauthorized`. A login program that fails gives no 401. client-go returns a text that starts with `getting credentials:` (exec programs), or contains `failed to refresh token`, `No valid id-token` or `did not contain an id_token` (OIDC). These are `unauthorized` too. Seen in client-go v0.38.0, `exec.go:369` and `oidc.go:239-266`. The texts are not a stable API, so package A adds a test with a login program that fails. HTTP 403 is `forbidden`. Network errors, timeouts and 5xx are `unreachable`. The rest is `other`.
- One tab uses 1 stream, and 1 more for open logs. The browser allows 6 for all tabs. Close the log stream 30 s after the tab is hidden, open it again when it is visible. If `/api/info` or a stream does not answer in 8 s: "Too many Kubequarium tabs are open, or the program does not answer."
- Render at most every 100 ms. Data goes into the store at once.
- Set text only with `textContent`. SVG text comes only from `figure()`, `wheel()`, `kindIcon()`, `icon()` and `scene-art.js`, whose inputs are fixed keys and numbers.
- All data of the old cluster is dropped on a cluster change. Late answers are ignored.

---

## 9. Acceptance criteria and build plan

### 9.1 Acceptance criteria

Test cluster: kind with `test/cluster.yaml`. The letters say which package proves them. F is step 1, I is step 3.

**Safety**

1. (A) No request leaves the program for a cluster before the user chooses it.
2. (A) The read transport blocks every method except GET, and every path that is not on the list. Tests include `secrets`, `configmaps`, `pods/x/exec`, `pods/x/proxy`, `services/x/proxy`.
3. (A) Without `-allow-write`, each action returns `readonly` and nothing is sent to Kubernetes.
4. (A) With the flag: a missing or wrong key, a wrong `Origin`, or another content type is refused, and nothing is sent.
5. (A) The write transport lets only the exact method and path of the accepted action through. An action for context X never reaches context Y. With `-namespace shop`, watch, logs and actions for another namespace are refused with `outside`.
6. (A) A pod with environment values, arguments and an annotation `last-applied-configuration`: none of these strings is in the stream.
7. (A, all) The page loads nothing from the network except `/api/*`. `script-src` has only the hash of the script, no `'unsafe-inline'`, and an injected inline script does not run (browser test). No browser errors.

**Functions**

8. (B) The user can choose a cluster and a namespace, and reload keeps both, the view and the selection. Pasting an address with `#key=` into an open tab turns changes on, the key is gone from the address, and cluster, view and selection are the same as before.
9. (D) Workloads lists all five kinds. The finished job `done` shows as "Finished".
10. (F) `podState` gives, for the test cluster: `crash` crash, `hungry` oom, `typo` image, `forgetful` config, `dizzy` notready, `giant` noroom, `web` ready.
11. (F) With a fake clock: a crash loop that goes `Error`, `CrashLoopBackOff` for **5 minutes**, running for 5 s, `Error` stays `crash` all the time. With `OOMKilled` it stays `oom`. With exit code 0 and the policy `Always` it stays `crash` with the label "Keeps stopping", also for a sidecar in a pod with `OnFailure`. **Not** flapping: an init container that failed twice and then ended with 0 (the pod is `ready`), and a container that ended with 0 after two failures in a pod with `OnFailure`. After 60 s of running it becomes `ready` without a new message.
12. (B, D) For each state of 10, and for `failed`, `unknown` and "Keeps stopping" (from the fixture), the panel shows title, proof with the raw reason, and what to try.
13. (A, D) Logs: container choice, all containers, previous run, find, only matches, pause, copy. A crashed pod shows its last run.
14. (D) Services shows the ready pods that match. A service without a match shows a warning.
15. (C) Nodes shows ready, no new pods and not ready with colour, text and form.
16. (B, F) Scale, restart and delete: the dialog has context, cluster, namespace and the right command. A read-only cluster has no confirm button. Unit tests of `ui.kubectl` for the four rows of 7.3, a path with a space and a path with a single quote. Each text runs in `sh` with a fake `kubectl` that prints its arguments and `$KUBECONFIG`: they are equal to the input.
17. (B) Each failure code of 7.5 shows its text, and the dialog stays open.
18. (B) "Done" is never shown for the old object after a restart. Unit tests of `progress.js`: gate closed; gate open but old pods left; done; for Deployment, StatefulSet with and without partition, DaemonSet and `OnDelete`; `null` generation; a newer change.
19. (F, B, C, D) All eight states of 4.10 look as in section 4. When stale, actions are off, and no animation runs except one `slip` of the wheel. F tests the order: a forbidden kind gives `partly`, not `loading`; a `cluster` error gives `noanswer` or `login`, not `loading`; `outside` on pods gives `namespace`; with two problems the higher row wins. A forbidden StatefulSet source does not stop the clean-up of Deployments.
20. (B) A cluster change shows no object of the old cluster, also when an old answer comes late.

**Design**

21. (C) With 300 pods (fixture), at 1280x800: all boxes of a card are visible without a click, problems can be found by form in a gray screenshot, and in headless Chrome 95 percent of frames in 5 s are 20 ms or less, after the first second.
22. (C) `lower`, `land`, `wake` play for a new pod, `lift` for a deleted one, `cheer` when a workload becomes fully ready. Existing pods do not play them on load or reconnect.
23. (C) The limits of 6.4 hold: count `document.getAnimations()` with 300 pods and 100 changes at once. At 20 px no resting move shifts the middle of a box by more than 4 px. With 300 healthy visible pods, at least 3 boxes start a move in each second.
24. (all, B for the switch) With reduced motion, `document.getAnimations()` is empty. The same after "Motion" is switched off, and after a reload.
25. (C) A state change does not move any other box. In Overview at 1280 px, the pier `trouble` of the test cluster (six workloads) needs at most 2 rows.
26. (all) Every function works with the keyboard only. The focus is always visible. Letter shortcuts can be turned off. In each view, Enter in the search goes to the first match.
27. (all) No sideways page scroll and no covered text at 320, 390, 800, 1100 and 1440 px.
28. (F) Unit test: the text pairs of 5.1 reach 4.5 and the shape pairs 3, read from `base.css`.
29. (all) Kind icons stand only next to the name of the kind or object. No Kubernetes logo or icon file is in the project. The credit line of 2.5 is in README, in `web/kind-icons.js` and in the help dialog.
30. (I) `dist/index.html` opened as a file shows the demo. The demo can do all three actions and shows every pod state.
31. (I) `npm test` passes. The live test passes on the kind cluster as user `kubequarium-viewer`. README has the lines of 2.5.

### 9.2 Rules for parallel work

The project is not a git repository. All engineers work in the same folder.

- A package changes **only the files it owns**. All other files are read-only. A needed change goes to the integration engineer as a written request.
- Files of step 1 are frozen after step 1, except the ones handed over in the tables below.
- Nobody except step 1 and step 3 writes to `dist/` or to `./kubequarium`. Use `node build.mjs --out DIR` and `go build -o DIR/kubequarium .` with a DIR outside the project.
- Do not use port 7878: the app of the user runs there. A uses 7881, B 7882, C 7883, D 7884.
- No change to `package.json`, `go.mod` or `README.md` in step 2. No new dependencies.

### 9.3 Step 1: contracts (one engineer, alone)

The old UI stays at `/` and works. The new one is at `/next`.

**Files made or changed**

| File | Content |
|---|---|
| `build.mjs`, `package.json` | Builds `src/` to `dist/index.html` and `web/` to `dist/next.html`. `--out DIR` for another folder. `--bench` also writes `bench.html`. `npm test` also runs `test/web/*.test.js` |
| `api.go` | All new JSON types of 9.4. Frozen |
| `api_test.go`, `test/web/contract.json` | One full example of each JSON type. The Go types and the fixture are tested against it |
| `web/index.html`, `web/app.js`, `web/main.js` | Mount points, `start()` and the entry. Frame of 4.1 with menu |
| `web/name.js`, `web/style.css`, `web/stub.js` | The name of the app. The list of all CSS files: scripts do not import CSS, so Node can load them. The stub, deleted in step 3 |
| `web/base.css`, `web/figure.css`, `web/figure.js`, `web/kind-icons.js`, `web/scene-art.js` | Copied from the marked blocks of `figure.html` |
| `web/state.js`, `web/store.js`, `web/nav.js`, `web/ui.js`, `web/icons.js` | Real, with tests in `test/web/foundation.test.js` |
| `web/fixtures.js`, `web/bench.js`, `test/web/foundation.browser.mjs` | Fixture source, test page and its browser test |
| Stubs | Every file that packages A to D own, with the right exports. A UI stub shows its own name. `web/motion.js` is not a stub: it has `play` and `createDirector` from `figure.html`, and a working `setMotion`. Go files and tests of the packages have no stub |

Handed over after step 1: `main.go` and `server.go` to A (step 1 only adds the route `/next` and the second embed).

Done when: `npm test` passes, `/` is unchanged, `/next` shows the frame with stubs, `bench.html` shows them with 18 and 300 fixture pods. Criteria 10, 11, 16 (`ui.kubectl`), 19 (order), 28.

### 9.4 The contracts

**HTTP**

```
GET  /api/info                                     -> info
GET  /api/watch?context=C[&ns=NS]                  -> event stream of message
GET  /api/log?context=C&ns=NS&pod=P&container=X[&previous=1]   -> event stream of logLine
     container=* means all containers
POST /api/action?context=C   header X-Kubequarium-Key   body: action   -> result or problem
```

- `/api/info` always answers 200. A kubeconfig that cannot be read gives `contexts: []` and `error`. No kubeconfig at all gives `contexts: []` and `error: null`. A file named with `-kubeconfig` that does not exist is an `error`. With `-allow-write`, the program does not start if the kubeconfig cannot be read.
- With the flag `-namespace`, `ns` must be empty or the same, else `outside`. An event stream sends this as an error message, because a browser cannot read the body of a failed stream.
- Old endpoints stay until step 3.

```ts
info    = { namespace: string,             // from the flag, "" for all
            contexts: [{ name, cluster: string, current, writable: boolean }],
            kubeconfig: [string], pathSeparator: ':' | ';',      // absolute paths, for the command of 7.3
            error: null | { code: 'kubeconfig'|'program'|'file', message } }   // the page makes the last two itself
result  = { ok: true, generation: number | null }                // null for a deleted pod, see also 7.3
problem = { code: string, message: string }                      // codes of 7.5
message = { kind, type: 'SET'|'DELETED'|'SYNCED'|'OK'|'ERROR', object?, source? }   // DELETED: only object.id counts
          // kind: namespace node workload service event pod, or 'cluster' for errors before the first kind
          // type ERROR: object is { code: 'forbidden'|'unauthorized'|'unreachable'|'outside'|'other', text }
          // kind 'workload' has five sources. Its SYNCED, OK and ERROR carry
          // source: 'Deployment'|'StatefulSet'|'DaemonSet'|'Job'|'CronJob'. Each source syncs by itself
logLine = { container: string, time?: string, line?: string, note?: string,
            code?: 'forbidden'|'outside'|'notstarted'|'gone'|'other'|'lost', end?: { exitCode: number|null } }
action  = { verb: 'scale'|'restart'|'delete', kind: 'Deployment'|'StatefulSet'|'DaemonSet'|'Pod',
            ns, name: string, replicas?: number, uid?: string }     // unknown fields are refused

pod = { id: 'NS/NAME', uid, ns, name, owner, ownerKind, node, image, phase, ready, notReadySince,
        restarts, exitCode, reason, message, memLimitMi,          // as today, now also for finished pods
        restartPolicy: 'Always'|'OnFailure'|'Never',
        created, ip, labels: {}, conditions: [condition], containers: [container] }
condition = { type, status: 'True'|'False'|'Unknown', reason, message, since }
container = { name, image, init, ready: boolean, restartPolicy: string,   // its own, "" if not set
              state: 'waiting'|'running'|'terminated', reason, message,
              startedAt, exitCode, restarts, memLimitMi, lastExitCode, lastReason, lastFinishedAt }
workload = { id: 'KIND/NS/NAME', uid, kind, ns, name, created,
             desired, ready, updated, available, replicas, partition: number,
             generation, observedGeneration: number, paused, suspended: boolean,
             strategy, schedule, lastRun, active, succeeded, failed,
             owner,                                             // a Job: name of its CronJob, or ""
             images: [string], selector: {}, conditions: [condition] }
service = { id: 'NS/NAME', ns, name, created, type, clusterIP, external: [string], selector: {},
            ports: [{ name, port, target, nodePort, protocol }] }
node = { id, name, created, ready, unschedulable: boolean, version, cpu, memoryMi, maxPods, conditions: [condition] }
namespace = { id, name, phase }
event = as today
```

- `containers` comes from the pod spec, init containers first. One without a status yet is `waiting` with an empty reason.
- `logLine.line` can be `""`: the container wrote an empty line.
- Times are RFC 3339 text or `null`. Lists and maps are never `null`. Numbers that a kind does not have are 0. `partition` is 0 when it is not set.
- DaemonSet: `desired` is `desiredNumberScheduled`, `updated` is `updatedNumberScheduled`, `replicas` is `currentNumberScheduled`, `available` is `numberAvailable`, `ready` is `numberReady`.
- `owner` of a pod of a Job stays the Job name. The front end finds the CronJob with `workload.owner`. `selector` has only `matchLabels`.

**Source** (`live-source.js`, `demo-source.js`, `fixtures.js` all return this)

```js
createLiveSource(context, { ns, key, info, open, fetch, later, now }) // B. key is a function: () => nav.key()
                                                                      //    the last four can be faked
createDemoSource({ later, random, now })                              // A
createFixtureSource(count, { state })                                 // F. count 18 or 300. state: see bench
// returns
{ name: string, demo: boolean, writable: boolean, ns: string,  // ns: the only one that is read, or ''
  subscribe(fn),             // fn(message), and { kind: 'link', type: 'UP' | 'DOWN' }. Returns stop()
  logs({ ns, pod, container, previous }, fn),  // fn(logLine), and { reset: true } on each connect. Returns stop()
  act(action),               // Promise of { ok: true, generation } or { ok: false, code, message }. Never throws
  tools,                     // demo and fixture: [{ label, run() }], live: []
  close() }
```

`subscribe` never calls `fn` before it returns. On `link UP` the source sends everything again. The source only passes messages on. **The store cleans up:** after the `SYNCED` of a kind it removes objects that did not come since the last `link UP`. Workloads are cleaned up for each source alone: after `SYNCED` with `source: 'Job'`, only objects with `kind: 'Job'`. A kind with an error keeps its old objects, and does not stop the others. `podState` does the 30 s rule. After `close()` a source is silent.

**Store, state, navigation, UI helpers** (F)

```js
createStore() -> { pods, workloads, services, nodes, namespaces, events,      // Maps by id
  status,                    // { phase: 'down'|'login'|'stale'|'noanswer'|'namespace'|'loading'|'partly'|'live',
                             //   since: Date|null,
                             //   kinds: { pod: { synced, syncs, error: null | { code, text } }, ...,
                             //            'workload/Deployment': {...}, ... } }   one entry per workload source
                             //   syncs: how many times it synced. Motion runs only if synced is true
                             //   and syncs is the same as in the last call (6.1, rule 4)
  version,                   // a number that grows with each change
  apply(message), clear(),   // clear() calls the listeners at once
  on(fn) }                   // fn(changed: Set of kinds and 'status'), at most every 100 ms. Returns off()
                             // 'pod' also when only the state of a pod can be another one: time, or its node

state.js: `now` is always a number in ms. STATES[key] is { label, tone }
podState(pod, now, store) -> key of STATES            isProblem(key) -> boolean
nextCheck(pod, now) -> time | null                    stateText(pod, now, store) -> label, also "Keeps stopping"
worst(keys) -> key                                    workloadOf(pod, store) -> { id, kind, ns, name, workload|null }
podsOf(workloadId, store) -> pod[]                    servicesOf(pod, store), podsOfService(service, store)
matches(kind, object, route, store, now) -> boolean   // namespace, search and filter, for all views. route.filter:
       //   pod: problems notready finished. workload: problems deployment statefulset daemonset job cronjob. event: warnings
culprit(pod, now) -> container | null                 // the one that explains the state, also the first one for the logs
rawReason(pod, now) -> string                         // what Kubernetes calls it, "" if nothing
nodeState(node) -> { tone, text }                     find(route.sel, store) -> object | null
nav: { get() -> route, go(patch, { replace }), href(patch) -> '#...', on(fn) -> off, key() -> string }
       // go() decides alone between a new history entry and a replaced one (3.1). Use href for links
       // another view clears the filter, another kind in sel sets tab to 'summary', unless the patch has them
route = { context, view, ns, q, filter, sel: { kind, ns, name } | null, tab }   // sel.kind in lower case, tab 'summary' by default
ui.js: el(tag, props, ...children), draw(svgText) -> Element, longName(name) -> Element, age(time, now), bytes(mi), splitName(name), copy(text) -> Promise of true or false,
       toast(text, tone), announce(text), menu(anchor, content) -> close, stateLabel(pod, store, now) -> Element,   // label and muted reason, without the box
       theme(), setTheme('light'|'dark'),
       kindLabel(kind, text) -> Element,              // icon 16 and text
       kubectl(action, context, info) -> string | null   // null: cannot be shown as a safe command
```

**UI modules.** Each export is `mount(root, ctx) -> { destroy() }`. `ctx = { store, nav, source(), info(), loadInfo(), openAction(action), openHelp(), openCluster(context), openNamespace(ns), focusFirst(), now() }`. A module listens to `store.on` and `nav.on` by itself and removes everything in `destroy()`. `ctx.focusFirst()` calls the optional `focusFirst()` that the current view returns next to `destroy()`; lists, overview and nodes return it, and it returns `true` if something got the focus. If not, `ctx.focusFirst()` says "Nothing matches".

- `info()` is `null` while it loads. The picker is mounted again when it changes. `loadInfo()` is "Try again" in the picker.
- `openCluster` with the open context connects again: this is "Try again" in 4.10.
- `openNamespace(ns)` sets `route.ns`, for the namespace menu and for flow F. `app.js` decides if the source must open again: only if the cluster refuses to list all namespaces, or with the flag `-namespace`. `source().ns` is the namespace that is read, `route.ns` the one that is shown.
- With another cluster or another read namespace, `app.js` clears the store and mounts topbar, notice, view and panel again.
- `app.js` sets `data-screen` (`picker`, `cluster`) and `data-phase` (4.10) on `<body>`. It also announces new problems.

| Mount point in `web/index.html` | Module | Owner |
|---|---|---|
| `#picker` | `web/picker.js` | B |
| `#topbar`. Under 800 px also `#menu-start` (namespace) and `#menu-end` (motion, theme, help) | `web/topbar.js` | B |
| `#notice`: bars of 4.10, the question of flow F, and the bar with the buttons of `source.tools`. `data-full` on it hides `#view`, for a full view | `web/notice.js` | B |
| `#view` when overview | `web/overview.js` | C |
| `#view` when nodes | `web/nodes.js` | C |
| `#view` for the four lists | `web/lists.js`, called as `mount(root, ctx, view)` | D |
| `#panel`. The module hides it itself, so that it can close with a move. `data-wide` is Expand | `web/panel.js` | D |
| `#dialog`, a `<dialog>` | `web/action-dialog.js`, exports `mount` and `open(action)` | B |
| `#help`, a `<dialog>` | `web/help.js`, returns `open()`. It also owns the shortcuts of 3.3 | step 3 |
| `#toast`, `#live` (`aria-live="polite"`) | `web/ui.js` | F |

`web/action-dialog.js` also exports `writeLock(ctx) -> 'open' | 'readonly' | 'nokey'`: why changes are off. The top bar and the panel use it.

Shared pod boxes: `web/boxes.js`, for overview and nodes.

Progress: `web/progress.js` (B) exports `track(action, result)`, `progress(id, store, now) -> { text, tone, done } | null`, and the pure `judge(action, result, workload) -> 'waiting'|'running'|'done'|'stuck'|'unclear'|'ondelete'`. The panel of D shows `progress(...)`.

Motion: `web/motion.js` (C) exports `play(svg, name)`, `transition(slot, oldState, newState)`, `createDirector(boxes)`, `setMotion(on)`, `motionState() -> 'on'|'off'|'system'` and `onMotion(fn) -> off` (loops must start again by hand). C uses all of it. `picker.js` and `topbar.js` use `play` for the wheel, and `topbar.js` uses `setMotion` for the switch. Class names in CSS start with the module name (`lists-`, `panel-`). Global classes only in `base.css`, and the drawings in `figure.css`.

Drawings: `figure(state, size)`, `hangs(state)` (needs a rail and a trolley), `wheel(link, size)`, `kindIcon(kind, size)`, `icon(name)` and, in `scene-art.js`, `crane() wave() cabin() hull(tone)` return SVG text. Rail, trolley, quay, water and sea are classes of `figure.css`. No other file may have `<svg`, `<path` or a wood token: a test checks it. `scene.css` only places things.
 `announce` says new problems, at most one text in 5 s: "2 more pods need help".

**Bench page:** `bench.html#n=300&v=pods&state=live&dark` mounts the real app on the fixture source, or with `source=demo` on the demo. `state`: `live loading empty namespace partly stale noanswer down login`, and `picker`. More switches are in the head of `web/bench.js`: `readonly`, `info=`, `figures` (all drawings). `window.bench` has `source`, `store`, and `change(name)` with `add`, `remove`, `crash`, `ready`, `many`. In the fixture every action works, and an object called `fail-CODE` returns that code. After a restart the fixture keeps the old object for 2 s, as a real cluster can. It has every pod state, every workload kind, two containers in one pod, a "Keeps stopping" pod, a sidecar that keeps stopping, and the two pods of criterion 11 that must not flap.

### 9.5 Step 2: four packages in parallel

**Package A: Go program and demo**

- Owns: `main.go`, `server.go`, `kube.go`, `watch.go`, `convert.go`, `logs.go`, `kube_test.go`, new `actions.go`, `actions_test.go`, `convert_test.go`, `test/cluster.yaml`, `web/demo-source.js` and `test/web/demo-source.test.js`.
- Builds: new endpoints, resources, `-allow-write`, key, write transport, generation, error codes, kubeconfig paths, CSP hash. Adds the ClusterRoles to `test/cluster.yaml`, and a Service, a StatefulSet, a DaemonSet, a CronJob, a pod with two containers, and a Deployment that ends with exit code 0. The user applies this file to the cluster.
- Builds also the demo cluster behind the source API of 9.4: every pod state, all three actions, and the tools "Cause trouble", "Stop a node" and "Fix everything".
- Old endpoints and their messages stay the same.
- Input: `api.go`, 2.3, 4.9, 7, 8.2 to 8.4, 9.4.
- Criteria: 1 to 7, the server part of 13.
- Test alone: `go test .` with the client-go fake client and an `httptest` server. Read endpoints: `curl` against port 7881 and the kind cluster. Writes only against the fake server. Demo: unit tests, and the bench page with `source=demo`.

**Package B: data, top bar and actions**

- Owns: `web/live-source.js`, `web/explain.js`, `web/topbar.js`, `web/picker.js`, `web/notice.js`, `web/topbar.css` (for these three), `web/action-dialog.js`, `web/action-dialog.css`, `web/progress.js`, `test/web/live-source.test.js`, `test/web/explain.test.js`, `test/web/progress.test.js`, `test/web/actions.browser.mjs`.
- Builds: the live source, the texts of 4.9, cluster and namespace menu, search, connection with the wheel, lock, motion switch, bars, the question of flow F, and section 7 in the browser.
- Interface: `explain(pod, state, store, now) -> { title, text, proof: [string], tries: [string] } | null`.
- Criteria: 8, 12 (texts), 16 to 18, 19 (bars), 20.
- Test alone: unit tests with a fake `EventSource` and `fetch`, as the test of today does. UI with the bench page. Dialog and progress with the `fail-CODE` answers and the late object of the fixture.

**Package C: harbour and motion**

- Owns: `web/overview.js`, `web/nodes.js`, `web/motion.js`, `web/scene.css`, `test/web/scene.test.js`, `test/web/scene.browser.mjs`.
- Builds: 4.3, 4.5, section 6.
- Criteria: 15, 21 to 23, 25, 19 (its views).
- Test alone: bench page with 18 and 300 pods and `bench.change(...)`. Compare with `docs/figure.html` in light and dark.

**Package D: lists, details, logs**

- Owns: `web/lists.js`, `web/panel.js`, `web/log-view.js`, `web/lists.css`, `web/panel.css`, `test/web/lists.test.js`, `test/web/details.browser.mjs`.
- Builds: 4.4, 4.6, 4.7. Action buttons call `ctx.openAction(action)`.
- Until B is ready, the step 1 stub of `explain.js` gives the label and the raw reason.
- Criteria: 9, 12 (panel), 13, 14, 19 (its views).
- Test alone: bench page. The fixture source gives logs.

With three engineers: start B, C and D. The first one who is ready takes A. No other package waits for A in step 2.

Every package also checks 7 (no browser errors), 24, 26, 27 and 29 for its own parts.

### 9.6 Step 3: integration (one engineer)

Owns all files. Each step leaves the app working.

Status: done.

1. Work through the change requests. Run all tests and the bench page.
2. Start on a free port with `/next` and the kind cluster. Check 7 to 20 with real data. Real writes only on `kind-kubequarium` and only after the user says yes.
3. Keyboard help, shortcuts of 3.3 and focus order over the whole app: `web/app.js`, new `web/help.js`.
4. Make `web/` the page at `/` and in `dist/index.html`. Opened as a file, it starts the demo. Delete what 8.2 lists. Remove `/next`.
5. Write the new `test/live.mjs` and `test/browser.mjs`. Update `README.md`: figure table, flags, key, resources, addresses, and the trademark and credit lines of 2.5.
6. Take screenshots of all views in light and dark at 390, 800 and 1280 px. Compare with this spec. Check 21 to 31.
7. **Measure the speed.** Real app, chosen box version, 300 pods at 20 px, all visible, 1280x800, quiet machine (load under 1 before the start), 5 runs of 10 s. Write down machine, browser, load and all results in 6.4. Pass: 95 percent of the frames under 20 ms in at least 4 of 5 runs. If it fails, first lower the number of moves at once, then remove `.gr` lines and nails, and measure again.

## 10. Decisions of the user (they win over the text above)

1. Pod boxes: version **A** (wooden frame, painted front). Version B is not built.
2. High resolution: all figures, icons and scene art stay vector (SVG) and must be sharp on 1x, 2x and 3x screens and at 200 % browser zoom. No bitmaps in the app. The large figures (48 px and more) show the full detail: planks, metal corners, highlights. Check it with screenshots at device scale 1, 2 and 3.
3. The figures may change later. All drawings and their colours live only in the figure modules and tokens. No other module may know shapes, path data or wood colours, so a new figure set can replace them without other changes.
4. The name stays Kubequarium for now. It comes from one constant.
5. Speed (9.6 step 7): stop other work, write down the machine load, and compare with an empty page. "Load under 1" is not required.
