// Package D: live updates that do not take the focus, the selected text or the scroll position.

const keyOf = (node) => node.dataset?.key;

function patchAttributes(node, next) {
  for (const { name } of [...node.attributes]) if (!next.hasAttribute(name) && name !== 'open') node.removeAttribute(name); // "open" belongs to the reader
  for (const { name, value } of next.attributes) if (node.getAttribute(name) !== value) node.setAttribute(name, value);
}

// Changes only the children that are different. Children with a data-key keep their element when others come and go.
// Kept elements also keep their listeners, so a listener may only use things that belong to its key.
export function patchChildren(node, children) {
  const wanted = children.flat().filter(Boolean);
  const keys = new Set(wanted.map(keyOf).filter(Boolean));
  const known = new Map();
  for (const child of [...node.childNodes]) {
    const key = keyOf(child);
    if (key && !keys.has(key)) child.remove();
    else if (key) known.set(key, child);
  }
  let place = node.firstChild;
  for (const next of wanted) {
    const key = keyOf(next);
    const old = key ? known.get(key) : place && !keyOf(place) ? place : null;
    if (!old || old.nodeName !== next.nodeName) {
      node.insertBefore(next, place);
      continue;
    }
    if (old === place) place = place.nextSibling;
    else node.insertBefore(old, place);
    patch(old, next);
  }
  while (place) {
    const after = place.nextSibling;
    place.remove();
    place = after;
  }
}

function patch(node, next) {
  if (node.isEqualNode(next)) return;
  if (node.nodeType !== Node.ELEMENT_NODE) {
    node.data = next.data;
    return;
  }
  patchAttributes(node, next);
  patchChildren(node, [...next.childNodes]);
}

// The time for ages and states. It stands still when the data is old.
export const dataTime = ({ store, now }) => store.status.since?.getTime() ?? now();
