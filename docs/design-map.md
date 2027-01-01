# The map: Ingress, Service, Pod

Status: plan approved on 2026-12-29, nothing built yet. The rules of `design.md`, `design-v2.md`, `design-rollout.md` and `design-scene-actions.md` stay.

The map answers one question: "How does a request reach my pods, and where does the way break?"

Not in this step: Gateway API, NetworkPolicy, EndpointSlices, IngressClass, a change of an Ingress.

## 1. Rules

- The map shows what the settings say. It does not measure traffic, and the page says so.
- Never call something missing when we could not read it. "Not found" needs a synced list of that kind.
- Healthy ways stay calm. Nothing moves until the user points at something, clicks it, or a way breaks.
- Everything works by keyboard, by touch, with a screen reader, and with motion off.
- Speed: 300 pods, 95 % of frames in 20 ms or less in 4 of 5 runs, on the map too. At most 2 animations at the same time.

## 2. Go

- Read and watch `networking.k8s.io/v1` Ingresses, with `follow` like the other kinds (`watch.go`). New message kind: `ingress`.
- `allowed` in `kube.go` gets `apis/networking\.k8s\.io/v1/(NS/)?ingresses`, for reading only. TLS Secrets are never read.
- `test/cluster.yaml`: the read role gets `networking.k8s.io` `ingresses`, and there are examples for the good way and for each break of section 4. README lists the new right.
- Annotations never leave the program: they can hold passwords or config.

`apiIngress`:

| Field | Meaning |
|---|---|
| `id`, `ns`, `name`, `created` | as in `apiService` |
| `class` | `spec.ingressClassName`, or "" |
| `address` | IPs and host names of the status |
| `tls` | the hosts with TLS: `[{ hosts }]`. No Secret name |
| `rules` | `[{ host, path, pathType, service, port, resource }]`, one entry per path. The default backend is an entry with `fallback: true` |

- `port` is text: the number or the name of the port. `resource` is true if the backend is not a Service.
- `apiService` gets `notReadyToo` (`spec.publishNotReadyAddresses`): such a service also sends requests to pods that are not ready.
- `test/web/contract.json` gets both changes.

## 3. Data in the page

- `store.js`: a map `ingresses` with its own sync state and error.
- A refused or missing Ingress list must not make the whole cluster look partly broken. The map then starts at the services and says why.
- New pure module `web/ways.js`, with unit tests: `waysOf(store, route, now)` gives the ways, their breaks and their texts. The map, the panel, the gull and the list use only this module, never a second set of rules.
- It uses `podsOfService` and `podState` of `state.js`.
- An Ingress can only point to services of its own namespace.

## 4. Breaks

Checked in this order. The first one that is true counts.

| Break | True when | Text |
|---|---|---|
| `noservice` | services are synced, and the name is not there | "Service NAME does not exist" |
| `noport` | the service has no port with this number or name | "Service NAME has no port PORT" |
| `nopods` | the service has a selector, pods are synced, and no pod matches | "No pod matches the selector of NAME" |
| `notready` | pods match, none is ready, and `notReadyToo` is false | "No pod of NAME is ready" |

Not a break, but shown calmly:

- A service without a selector, or of type ExternalName: "Kubequarium cannot see where this goes".
- A backend with `resource`: the same text.
- Services or pods that could not be read: "Not known".
- Pods that finished or are leaving do not count as pods of the way.
- `nopods` and `notready` also count for a service without an Ingress. A workload that is scaled to 0 on purpose still gives `nopods`, but calmly: "NAME has 0 pods because WORKLOAD is scaled to 0", only when that is certain.
- Known limit: a named target port that no container has is not checked. The panel text must not say that a way surely works.

## 5. The page

- New view `map` in the navigation, between Overview and Workloads, with the text "Map". The key follows the rule of the other views. It keeps the namespace and the search of the route.
- Three columns: Ingress as a lighthouse, Service as a pier, pods as the known boxes. Ropes connect them. At 320 px the columns become one list with indents, without ropes.
- One row group per namespace. Broken ways come first, then by name. More than 8 ways in a namespace: 6 and a button, as on the overview.
- A pier shows at most the boxes that a shelf shows, then "+N".
- A service that no Ingress uses has no rope on its left side. That is normal and not a warning.
- Ropes are one SVG per namespace, drawn again only when the layout or the data changes. No measuring per frame.

### Motion

- Pointing at an item, or focus on it: its way gets bright, the rest gets paler. Only opacity changes.
- Click: small parcels run along the way once, from the lighthouse to the boxes, then stop. On a broken way the parcel stops at the break and falls into the water, and the text of the break appears.
- When a way breaks while the page is open, its rope snaps once. When it heals, the rope is tied once. Not on the first load, and not after a lost connection.
- Motion off: only color, line style and text. A broken rope also differs without color: it is dashed and has a warning sign.

### Clicks

- A box keeps its menu of `design-scene-actions.md`.
- Lighthouse and pier use the same `ctx.menu`: "Show the way", "Details". Double click and Enter: details. Right click, menu key and `m`: the menu.

## 6. Panel, list and gull

- Panel for `ingress`: Overview (addresses, class, TLS yes or no per host, a table of host, path and service with links and breaks) and Events.
- The service panel gets "Used by": the Ingresses that point to it.
- `find`, `canOpen` and the kind icons learn `ingress`. The sentence in `design.md` about "Pods of a service" stays true.
- The gull tells about breaks in simple words. If the pods of a way are the problem already, it says one thing and not two.
- `help.js` explains the lighthouse, the pier and the broken rope.

## 7. Demo

- Good way: `shop/web` with a host and TLS. One Ingress with two paths.
- One example for each of the four breaks, and one service without a selector.
- "Cause trouble" can break a way, and it heals again.
- The partly forbidden demo cluster refuses Ingresses too.

## 8. Tests

- Go: conversion (default backend, no `http` part, resource backend, port by name), the guard refuses writes and Secrets, annotations and Secret names do not appear in the output.
- `web/ways.js`: each break, their order, each calm case, and lists that are not synced or refused.
- Browser suite `test/web/map.browser.mjs`: keyboard, touch, 320 px, motion off, a parcel run that ends, snap and heal, menu, route in the address.
- All old suites, and the speed gate on the overview and on the map.
- Live and read-only on kind: `test/live.mjs`. The user runs `kubectl apply` of the new examples.

## 9. Order of work

1. This contract first: `apiIngress`, `contract.json`, and the output of `waysOf`.
2. Two agents at the same time, with their own files: Go with `test/cluster.yaml`, and the web part with the demo.
3. An independent agent reviews, read-only.
4. New agents fix the findings.
5. All tests, speed, and `npm run app`. Then the user tests.
