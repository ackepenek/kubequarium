# Things to click in the scene

The rules of `design.md`, `design-v2.md` and `design-rollout.md` stay. This file adds three things: a menu on a box, buttons on a shelf, and a gull that shows the way.

## 1. Rules

- A click never changes the cluster. Each change goes through `ctx.openAction` and its dialog, with the same locks and reasons as in the panel. The actions come from `actionsOf`, never from a second list.
- Everything has a way by keyboard, and a name for a screen reader. With motion off all of it works, without movement.
- Healthy things stay calm. Nothing new moves by itself. Menus appear only on a click or by key, and they never move the layout.
- On a touch screen there is no hover, so each thing must also be reachable with a tap.
- Speed: no listener and no menu element per box. One listener on the root, one menu for the page. 300 pods, 95 % of frames in 20 ms or less.

## 2. `web/pop-menu.js`

`createMenu(ctx)` gives `{ open({ anchor, title, items, onClose }), close(), isOpen(), destroy() }`. There is one menu at a time.

- An item is `{ id, text, icon, run, reason, danger, locked }`. With a `reason` it is off, and the reason stands under it as text. `locked` shows the lock, and the item still opens the dialog, as in the panel.
- `role="menu"` with `menuitem`. Arrow keys, Home, End, Enter, Esc. Esc closes only the menu. Tab closes it. The focus goes back to the anchor, or to the view if the anchor is gone.
- It closes on a click outside, a scroll, a change of the route, when its anchor moves more than 8 px because the page changed, and when `close()` is called because its object is gone. The moves of animations do not count, and a bar above the view ("old data") does not count: the menu stays and shows the reason.
- It stays inside the window at 320 px width, also when new data makes it wider. If it gets too high, it scrolls inside. It grows out of its anchor in at most 140 ms; with motion off it is just there.
- `run` is called after the menu is closed, and reads the data of that moment.

## 3. Box

- Click or tap: the menu with the name and state of the pod. Items: "Details", "Logs", "History of NAME" (only for a workload with a history), "Delete pod".
- Double click, and Enter on a focused box: the details at once, as before. Right click, the menu key and `m`: the menu. A fast click that lands on another box than the first one, because the page moved, does nothing.
- A box has no `aria-haspopup`, because Enter opens the details. It has `aria-keyshortcuts="M"`, also when the letter shortcuts are off. The menu key works always.
- The box with the open menu keeps its place when new pods come and the row is full.
- While the menu is open, its box stands a little forward. The tooltip is hidden.
- If the pod goes away, the menu closes. A new pod with the same name does not take over the menu: the uid counts.

## 4. Shelf

- A card of a workload has one button with the word "Actions" (for a screen reader "Actions of NAME"). It is always there. The first version was three gray dots that appeared only under the pointer, and the user did not find it: a way to act must be seen, with a word on it.
- Each namespace is a sky-blue field, and each workload a white card in it, with the sign of its kind. A row of the help list ends with the button "Actions", which opens the menu.
- It opens the same menu: "Details", "History", then all of `actionsOf` (Scale, Restart, Pause or Resume).
- A card without a workload in the panel (for example a Rollout) has no button.

## 5. Gull

- The gull in the guide is a button. A click shows the next problem in the guide, and points to it: the row and the box of the problem get a ring, and the view scrolls there if it is outside. The ring goes away after 3 s or with the next click.
- With one problem it points to this one again. Without a problem the gull says so in words, once per click.
- The words change in an `aria-live` region. The focus stays on the gull.
- With motion on, the gull makes one short move for a click. With motion off, only the ring and the words.
