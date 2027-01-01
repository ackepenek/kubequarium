// The one menu of an object: a box, a card, a row of a list, the panel and the search all show these items.
import { findConfigMap } from './configmaps.js';
import { HISTORY_KINDS } from './history.js';
import { actionItems } from './pop-menu.js';
import { find, workloadOf } from './state.js';

const KINDS = { pod: 'Pod', service: 'Service', node: 'Node', ingress: 'Ingress', configmap: 'ConfigMap' }; // the others know their kind

// The object of a route. ConfigMaps are not in the store, because they are not watched.
export const findObject = ({ store, source }, sel) => (sel?.kind === 'configmap' ? findConfigMap(source(), sel).object : find(sel, store));

// sel is { kind, ns, name } of a route. Gives a function for ctx.menu.open({ items }): it is asked again with new data,
// and gives null when the object is gone. A new object with the same name does not take over the menu: the uid counts.
export function objectItems(ctx, sel) {
  const { store, nav } = ctx, uid = findObject(ctx, sel)?.uid;
  const read = () => { const now = findObject(ctx, sel); return now && now.uid === uid ? now : null; };
  const show = (to, tab) => () => nav.go({ sel: to, tab });
  return () => {
    const object = read();
    if (!object) return null;
    const isPod = sel.kind === 'pod', kind = KINDS[sel.kind] || object.kind, owner = isPod ? workloadOf(object, store) : object;
    const history = HISTORY_KINDS.includes(owner.kind) && (!isPod || owner.workload); // a pod can outlive its workload
    return [
      { id: 'details', text: 'Details', icon: 'details', run: show(sel, 'summary') },
      ...(isPod ? [{ id: 'logs', text: 'Logs', icon: 'logs', run: show(sel, 'logs') }] : []),
      ...(kind === 'ConfigMap' ? [{ id: 'yaml', text: 'YAML', icon: 'logs', run: show(sel, 'yaml') }] : []),
      ...(history ? [{ id: 'history', text: isPod ? `History of ${owner.name}` : 'History', icon: 'history', run: show({ kind: owner.kind.toLowerCase(), ns: owner.ns, name: owner.name }, 'history') }] : []),
      ...actionItems(ctx, kind, read),
    ];
  };
}
