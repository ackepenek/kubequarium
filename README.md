# Kubequarium

Kubequarium is a cartoon dashboard for Kubernetes. It shows what runs in your cluster, what is broken, and what you can do about it.

Your pods are little boxes with faces. Your nodes are ships. A gull explains each problem in simple words.

![The overview: a list of problems, and the gull that explains them](docs/overview.png)

It runs on your own computer and uses your kubeconfig. You do not install anything in the cluster. It only reads, unless you allow changes.

> **This is an early version (v0.2).** It is not finished, but you can already use it to look at a cluster.
> Changes like scale, restart and delete have automatic tests, but nobody has tried them on a real cluster yet. Please do not allow changes in production.

## Try the demo

You do not need a cluster for this. You only need Node.js 24.

    git clone https://github.com/ackepenek/kubequarium.git
    cd kubequarium
    npm ci
    npm run build

Now open `dist/index.html` in your browser. The cluster in the demo is not real, so you can click everything. Try "Cause trouble" and "Stop a node".

## Use it with your cluster

You also need Go (the version is in `go.mod`), and a kubeconfig that works with `kubectl`.

    npm ci
    npm run app
    ./kubequarium

The program prints an address. Open it in your browser and choose a cluster.

| Option | What it does |
|---|---|
| `-kubeconfig FILE` | Use this file. Default: `$KUBECONFIG`, then `~/.kube/config` |
| `-namespace NAME` | Show only one namespace. Use it if you may not read all of them |
| `-port N` | Use another port. Default: 7878 |
| `-allow-write CONTEXT` | Allow changes in this context. You can use it more than once. Default: no changes |

To see CPU and memory, the cluster needs [Metrics Server](https://github.com/kubernetes-sigs/metrics-server). Everything else works without it.

## What you can do

### Find out what is wrong

Click a problem. You see what happened, step by step, and what to try next. Logs, events, history and YAML are in the same place.

![The details of a workload that keeps crashing](docs/details.png)

### See how a request finds its pods

The map goes from the Ingress to the Service to the pods. A broken rope shows where the way stops. The map shows what your settings say. It does not measure traffic.

![The map, with two broken ways](docs/map.png)

### See what runs on each node

Each ship is a node, and the boxes on it are its pods. A ship that uses more CPU or memory lies deeper in the water.

![Four nodes as ships. One of them does not answer](docs/nodes.png)

### Use the dark theme

Click the moon at the top.

![The overview in the dark theme](docs/dark.png)

## What the pictures mean

| Picture | Kubernetes |
|---|---|
| Box | A pod. The colour, the face and the sign show its state |
| Box on a hook | A pod that starts, waits for a node, or leaves |
| Level in a box | Memory, up to the limit of the pod. A yellow box that sweats uses more than 90 % |
| Shelf | A namespace. A workload with a problem is in the list at the top, not on the shelf |
| Name on a shelf | A workload: Deployment, StatefulSet, DaemonSet, Job or CronJob |
| Ship | A node |
| Lighthouse | An Ingress |
| Pier | A Service |
| Gull with a blue cap | Your guide |
| Wheel | The connection. It turns while the program reads the cluster |

Yellow and red need your help. Green, blue and gray do not. Press `?` to see all states.

## Keyboard

| Key | What it does |
|---|---|
| `Ctrl K` (Mac: `⌘ K`) | Find anything |
| `/` | Filter this view. Then Enter goes to the first match |
| `g`, then `o` `m` `w` `p` `s` `n` `e` | Go to Overview, Map, Workloads, Pods, Services, Nodes, Events |
| `c`, `n` | Choose a cluster, choose a namespace |
| Up, Down, `k`, `j` | Go to the previous or the next row |
| Left, Right | Go to the previous or the next box |
| Enter | Open |
| `m` | Open the menu of a box or a row. The right mouse button does the same |
| Space | Select a row in Workloads or Pods |
| `s`, `l`, `v` | In the details: Summary, Logs, Events |
| Esc | Close, then clear the filter |
| `?` | Help. You can turn off the letter keys here |

## Is it safe?

- **It only reads, unless you say so.** Without `-allow-write` it does not change anything in your cluster.
- **It never reads Secrets.** `kube.go` has a list of what the program may ask the cluster for. Everything else is blocked.
- **It listens on 127.0.0.1 only.** Other computers cannot open the page. But reading needs no password. Other users of the same computer can open the page and read every cluster in your kubeconfig.
- **It waits for you.** It does not contact a cluster before you choose it. If your kubeconfig uses a login program, that program runs then.
- **It hides values that can be a password.** In YAML and ConfigMaps you see `<hidden>` for environment values, arguments, commands, annotations, ConfigMap data and some other fields. Click "Show values" to see them. Names, labels, images, paths and the names of Secrets are not hidden.
- **It does not hide logs.** Logs, and messages from Kubernetes, are shown as they are. They can have passwords in them, so be careful when you share your screen.

There is more in [SECURITY.md](SECURITY.md).

## Allow changes

    ./kubequarium -allow-write my-context

Now you can do this in that context:

- scale or restart a workload, or go back to an older version
- pause and resume a Deployment
- delete or evict a pod
- close a node for new pods, open it again, or empty it

Good to know:

- The printed address has a key in it (`#key=...`). Only a tab that you open with this address can change things or show hidden values. The key is new at each start. Do not share it.
- Before each change you see the context, the namespace and the same `kubectl` command. Nothing happens before you confirm.
- If a change fails, the program does not try it again by itself.
- Evict respects your PodDisruptionBudgets. If a budget says no, the pod stays.
- The program prints one line in the terminal for each change.
- You cannot change nodes if you use `-namespace`.

## Rights in the cluster

The program can only do what your user may do. `test/cluster.yaml` has two roles that you can copy. `kubequarium` is for reading. `kubequarium-write` is for changes.

| Role | Rights |
|---|---|
| `kubequarium` | get, list, watch: pods, nodes, namespaces, services, events, ingresses, deployments, statefulsets, daemonsets, jobs, cronjobs. get, list: configmaps, replicasets, controllerrevisions, pods and nodes of `metrics.k8s.io`. get: pods/log |
| `kubequarium-write` | patch: deployments, statefulsets, daemonsets, deployments/scale, statefulsets/scale, nodes. delete: pods. create: pods/eviction |

If you have no right for Ingresses or ConfigMaps, only that part is missing.

## Work on the code

    npm test                          # unit tests
    npm run build
    node test/browser.mjs OUTPUT      # opens the demo in headless Chrome

`OUTPUT` is a folder for the pictures. Make it first.

You can also test the parts of the page, with fixed data:

    node build.mjs --bench --out OUTPUT
    node test/web/foundation.browser.mjs OUTPUT

The other `test/web/*.browser.mjs` files work the same way.

To test with a real cluster, use [kind](https://kind.sigs.k8s.io). This test only reads:

    kind create cluster --name kubequarium --kubeconfig kind.kubeconfig
    kubectl --kubeconfig kind.kubeconfig apply -f test/cluster.yaml
    ./kubequarium -kubeconfig kind.kubeconfig
    node test/live.mjs OUTPUT [URL] [CONTEXT]      # in a second terminal

Where to find things:

| Files | What they do |
|---|---|
| `kube.go` | Opens the kubeconfig, and blocks what is not on its list |
| `watch.go`, `logs.go`, `metrics.go` | Follow the cluster |
| `convert.go`, `api.go` | Make the short summaries for the page |
| `object.go`, `configmaps.go` | YAML and ConfigMaps, with hidden values |
| `actions.go`, `history.go` | Changes, and older versions of a workload |
| `server.go` | The local web server |
| `web/` | The page, in plain JavaScript |
| `docs/` | Notes about the design, and the reasons |

## Help

Bug reports, ideas and pull requests are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) first.

Did you find a security problem? Please do not open a public issue. Read [SECURITY.md](SECURITY.md).

## License

Apache-2.0, see [LICENSE](LICENSE). The heading font is Baloo 2 (OFL-1.1, see [its license](licenses/baloo-2-OFL.txt)).
The ideas for some icons come from the Kubernetes Icons Set (CC-BY-4.0). We drew them again.

Kubequarium is for use with Kubernetes. It is not affiliated with or endorsed by The Linux Foundation.
