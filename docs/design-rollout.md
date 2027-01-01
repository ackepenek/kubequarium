# Step 2: rollout, history, rollback

The rules of `design.md` and `design-v2.md` stay. This file only adds to them.

## 1. API

### GET /api/history?context=C&kind=K&ns=N&name=X

K is Deployment, StatefulSet or DaemonSet. The answer is `apiHistory` (200) or `apiProblem`, with the status codes of `/api/action`. It is read when somebody opens the History tab, and again when the generation of the workload changes. It is never watched.

- Deployment: its ReplicaSets, matched by the controller owner UID. The revision is the annotation `deployment.kubernetes.io/revision`.
- StatefulSet, DaemonSet: its ControllerRevisions, also matched by the owner UID.
- `hash` is equal to the label of the pods: `pod-template-hash` for a Deployment, `controller-revision-hash` for the others.
- `current` is the revision that is equal to the pod template of the workload now. It can be true for none, for a short time after a change.
- Newest revision first. At most 50, and `more` says that there were more.
- `changes` compares with the next older revision in the list. It is empty for the oldest one.
- `undo` says what a rollback to this revision would change, compared with the template of the workload now.

**Values never leave the program.** Environment values, commands, arguments, labels, annotations and volumes give only a name. `from` and `to` are filled only for `image` and `resources`, for example `memory limit` from `64Mi` to `128Mi`. One exception: `cause` is a note for people, so it is shown. But a note that starts with `kubectl` is hidden, because `--record` saved whole commands, also with passwords. When Kubernetes refuses a template (422), the page shows only the fields, not the message.

`what` is one of: `image env command args resources ports probe volume label annotation restart container other`. `restart` is a change of only the annotation `kubectl.kubernetes.io/restartedAt`. `op` is `added`, `removed` or `changed`. `container` is "" if it is about the whole pod. A difference that has no name of its own is `other`, so a change is never hidden.

### POST /api/action

| verb | kinds | extra fields, all needed |
|---|---|---|
| rollback | Deployment StatefulSet DaemonSet | `revision`, `uid` and `generation` of the workload that the user saw |
| pause, resume | Deployment | none |

Rollback on the server:

1. Read the workload. Another uid or generation: `conflict`. Paused: `invalid`.
2. Read the revision, owned by this uid. Not there: `gone`. Equal to the template now: `invalid`.
3. Send one JSON patch: `test /metadata/uid`, `test /metadata/generation`, `replace /spec/template`. The template comes from the revision, without the label `pod-template-hash` and without `$patch`. For a Deployment the annotation `kubernetes.io/change-cause` follows the revision, as in kubectl.
4. If a `test` fails because the workload changed between 1 and 3, the answer is `conflict`.

Pause and resume: merge patch `{"spec":{"paused":true}}` or `false`.

### Workload

`updateHash` is the hash of the new pods, or "" if Kubernetes does not say it. StatefulSet: `status.updateRevision`. Deployment: the ReplicaSet named in the condition `Progressing`, only if `observedGeneration` is equal to `generation`. DaemonSet: "".

## 2. Live rollout

`web/rollout.js`, function `rolloutOf(workload, store)`: null if nothing runs, else `{ fresh, old, wanted, ready, leaving, sure }`. `fresh` and `old` are lists of pods, `leaving` those that terminate.

- The new hash is `updateHash`. If it is "", it is the only hash whose number of pods is equal to `updated`. Only pods that were seen count as a proof. If that is not clear, `sure` is false and the page shows numbers only, no groups. Never guess.
- It works for each rollout, also one that kubectl started.

`web/rollout-view.js`, function `rolloutBox(workload, env)`: the section on top of the Summary tab. Two groups of boxes, "New" and "Old", with words: "New: 2 of 3 ready", "Old: 1 left". Stuck, paused, partition and OnDelete each have a sentence. A box moves from one state to the next only when a pod changes. With motion off, the words say everything.

## 3. Sources

Both sources get `history({ kind, ns, name })`. It gives a promise of `{ ok: true, history }` or `{ ok: false, code, message }` and never throws. The demo has real revisions, so that a rollback there works and also heals a bad version.

## 4. Page

- A tab "History" for the three kinds, between Summary and Events. Each revision: number, age, "Now" for the current one, cause, images, and "What changed" in words. A button "Go back to this" for all others.
- Forbidden: "You may not read the history in this cluster." Only this tab is affected.
- The dialog for rollback shows `undo` in words, that a changed ConfigMap or Secret does not go back, and the command `rollout undo KIND/NAME --to-revision=N`.
- Pause and Resume are buttons of a Deployment. Pause says that running pods stay, and changes wait. Resume says that waiting changes start now.
- The words for changes are in one place, `changeText(change)` in `web/history.js`.
