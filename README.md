# Kubequarium

See what runs in your Kubernetes cluster, and what is wrong. Your pods are boxes on shelves, and every problem comes with its proof and with what to try.

![The overview with the guide](docs/overview.png)

Status: v0.2, early. It shows a real cluster live. It only reads, unless you allow changes. There is also a demo with a pretend cluster.
Changes (scale, restart, delete) have automatic tests, but nobody tried them on a real cluster yet. Do not allow them in production.

For use with Kubernetes. Not affiliated with or endorsed by The Linux Foundation.
Icon ideas based on the Kubernetes Icons Set (CC-BY-4.0), redrawn.

## See your cluster

You need Go 1.27, Node.js, and a kubeconfig that works with `kubectl`.

    npm install
    npm run app
    ./kubequarium

Open the address that the program prints and choose a cluster.

| Option | Meaning |
|---|---|
| `-kubeconfig FILE` | Default: `$KUBECONFIG`, then `~/.kube/config` |
| `-namespace NAME` | Use only one namespace. For users who may not read all. |
| `-port N` | Default: 7878 |
| `-allow-write CONTEXT` | Allow changes in this context. Can be repeated. Default: none |

## What you see

| Picture | Kubernetes |
|---|---|
| Box | Pod. Its colour, face and sign show the state |
| Box on a hook | Pod that starts, waits for a node, or leaves |
| Name on a shelf | Workload: Deployment, StatefulSet, DaemonSet, Job or CronJob |
| Shelf | Namespace. A workload with a problem is in the list above instead |
| Gull with a blue cap | The guide: it shows what happened as a cartoon, and what to do next |
| Ship | Node, with its pods on board. The more CPU or memory is used, the deeper it lies in the water |
| Level in a box | Memory, up to the limit of the pod. A yellow box that sweats is over 90 % |
| Wheel | The connection. It turns while the cluster is read |

Yellow and red need you. Green, blue and gray do not. The button `?` shows all states.

CPU and memory need [Metrics Server](https://github.com/kubernetes-sigs/metrics-server) in the cluster. Without it everything else works.

## Keyboard

| Key | Action |
|---|---|
| `/` | Search. Then Enter goes to the first match |
| `g` then `o` `w` `p` `s` `n` `e` | Overview, Workloads, Pods, Services, Nodes, Events |
| `c`, `n` | Choose a cluster, a namespace |
| Up, Down, `k`, `j` | Previous, next row |
| `s`, `l`, `v` | In the details: Summary, Logs, Events |
| Esc | Close, then clear the search |
| `?` | Help. The letter shortcuts can be turned off here |

## What it does with your cluster

- It contacts a cluster only after you choose it on the page. If your kubeconfig uses a login program, that program runs then.
- It reads only pods, pod logs, nodes, namespaces, services, events, Deployments, StatefulSets, DaemonSets, Jobs, CronJobs, and the CPU and memory of pods and nodes. `kube.go` has the list and blocks everything else, also Secrets and ConfigMaps.
- It listens on 127.0.0.1 only. Reading needs no password, so other users of the same computer can open it too.
- The page gets short summaries. The address of the API server, tokens, annotations and the environment variables of pods stay out of it. Logs and messages from Kubernetes are shown as they are.

## Changes

With `-allow-write CONTEXT` you can scale and restart a workload and delete a pod, in that context only.

- The program then prints an address with a key (`#key=...`). Only a tab that was opened with this address can change things. The key is new at each start. Do not share it.
- Each change has a dialog with the context, the namespace and the same `kubectl` command. Nothing is sent before you confirm, and a failed change is never sent again by itself.
- The program writes one line for each change to the terminal.
- Your user needs the rights for it. `test/cluster.yaml` has two roles: `kubequarium` can read all that the page needs, and `kubequarium-write` has the rights for the changes.

## See the demo

    npm run build

Then open `dist/index.html` in a browser. It is one file and needs no server. The demo takes all changes: nothing real is behind it.

## Test

    npm test                          # unit tests
    node test/browser.mjs OUTPUT      # the demo in headless Chrome

The parts of the page, with fixed data (they can run at the same time):

    node build.mjs --bench --out OUTPUT
    node test/web/foundation.browser.mjs OUTPUT    # also: actions, details, scene, usage

Live test with a local [kind](https://kind.sigs.k8s.io) cluster. It only reads:

    kind create cluster --name kubequarium --kubeconfig kind.kubeconfig
    kubectl --kubeconfig kind.kubeconfig apply -f test/cluster.yaml
    ./kubequarium -kubeconfig kind.kubeconfig
    node test/live.mjs OUTPUT [URL] [CONTEXT]      # in a second terminal

## Code

- `kube.go`: opens the kubeconfig and blocks everything that is not on its list.
- `watch.go`, `logs.go`: follow the cluster. `convert.go`: makes the summaries of `api.go`.
- `actions.go`: the three changes and their checks. `server.go`: the local web server.
- `web/main.js`, `web/app.js`: the start and the frame. `web/store.js`, `web/state.js`: the data and what it means.
- `web/live-source.js`, `web/demo-source.js`: the real and the pretend cluster, with the same API.
- `web/overview.js`, `web/nodes.js`, `web/boxes.js`, `web/motion.js`: the harbour.
- `web/lists.js`, `web/panel.js`, `web/log-view.js`, `web/action-dialog.js`, `web/help.js`: lists, details, logs, changes and help.
- `web/figure.js`, `web/kind-icons.js`, `web/scene-art.js`, `web/icons.js`: all drawings. No other file knows shapes.
- `docs/design.md`: the design and the reasons.

## License

Apache-2.0, see `LICENSE`. The heading font is Baloo 2 (OFL-1.1, see `licenses/baloo-2-OFL.txt`).
Help is welcome: see `CONTRIBUTING.md`. For security problems see `SECURITY.md`.
