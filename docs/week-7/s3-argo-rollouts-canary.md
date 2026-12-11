# Week 7 Session 3 — Canary releases with Argo Rollouts

Repo: https://github.com/MohammedAwwad2/shipfast-devops (public)
Cluster: minikube
App: `shipfast-app` in namespace `shipfast`
Argo Rollouts: v1.10.2, controller and dashboard in namespace `argo-rollouts`

---

## Setup

| Item | Value |
|---|---|
| Controller | `kubectl apply --server-side -n argo-rollouts -f .../v1.10.2/install.yaml` |
| kubectl plugin | `kubectl-argo-rollouts` v1.10.2, SHA-256 verified against the release checksums |
| Dashboard | `dashboard-install.yaml` v1.10.2, exposed at `http://rollouts.localhost` via [k8s/argo-rollouts/ingress.yaml](../../k8s/argo-rollouts/ingress.yaml) |

`--server-side` was required: the `rollouts` and `analysisruns` CRDs are larger than the 256 KB `last-applied-configuration` annotation that client-side apply writes.

---

## Part 2 — Deployment converted to a Rollout

[k8s/base/deployment.yaml](../../k8s/base/deployment.yaml) changed from `apps/v1 Deployment` to `argoproj.io/v1alpha1 Rollout`. The pod template, probes and resources are unchanged; only the kind and the strategy changed.

```yaml
replicas: 4
strategy:
  canary:
    maxSurge: 1
    maxUnavailable: 0
    steps:
      - setWeight: 25
      - pause: {duration: 60s}
      - setWeight: 50
      - pause: {duration: 60s}
      - setWeight: 100
```

- **4 replicas** so each weight maps to whole pods: 25% = 1, 50% = 2, 100% = 4.
- **File name kept** as `deployment.yaml` because CI's `update-manifest` job writes the image tag to that path. The `.spec.template.spec.containers[0].image` path is identical in a Rollout.
- **Image is a unique tag**, `sha-<commit>`, never `latest`.

The first sync created the Rollout and Argo CD pruned the old Deployment. The first revision went straight to 100%, because a Rollout has no stable version to canary against yet.

---

## Part 3 — Canary release observed

Changed the badge in `app/public/index.html` to "Canary by Argo Rollouts" and pushed. CI built `sha-52902cc` and committed the tag; nothing else was touched.

| Seconds | Step | Phase | Pods (new / old) |
|---|---|---|---|
| 15 | 0 | Progressing | 1 / 4 |
| 22 | 1 | Paused (25%) | 1 / 4 |
| 53 | 1 | Paused | 1 / 3 |
| 81 | 2 → 3 | Paused (50%) | 2 / 3 |
| 116 | 3 | Paused | 2 / 2 |
| 148 | 4 | Progressing | 3 / 2 |
| 162 | 5 | Healthy (100%) | 4 / 2 |
| 194 | 5 | Healthy | 4 / 0 |

Total about 3 minutes: two 60s pauses plus pod start-up. Argo CD ended Synced + Healthy, and the Service returned the new badge.

---

## Part 4 — Bad release, abort, recover

### What I did

1. Pushed `81e8894`, setting the image to `sha-dead000`, a tag that does not exist. Through Git, not `kubectl`. Committed with `[skip ci]`, otherwise CI would build a real image and its bot would overwrite the fake tag.
2. While the rollout was partway through, ran `kubectl argo rollouts abort shipfast-app -n shipfast`.
3. Recovered with `git revert` → `d7a31ac`, also `[skip ci]`, and pushed.

### Before the abort (about 10s after the push)

| | |
|---|---|
| Pods | 4 × `sha-52902cc` Running 1/1, plus 1 × `sha-dead000` **ErrImagePull** 0/1 |
| Rollout | Progressing, step 0/5, "more replicas need to be updated" |
| Argo CD | Synced / Progressing |

### Capture of the aborted state

`kubectl argo rollouts get rollout shipfast-app -n shipfast`:

```
Name:            shipfast-app
Namespace:       shipfast
Status:          ✖ Degraded
Message:         RolloutAborted: Rollout aborted update to revision 3
Strategy:        Canary
  Step:          0/5
  SetWeight:     0
  ActualWeight:  0
Images:          ghcr.io/mohammedawwad2/shipfast-app:sha-52902cc (stable)
Replicas:
  Desired:       4
  Current:       4
  Updated:       0
  Ready:         4
  Available:     4
```

| | |
|---|---|
| Pods | 4 × `sha-52902cc`, all ready. The bad pod was removed. |
| Rollout | Degraded, `RolloutAborted` |
| Argo CD | **Synced / Degraded** |
| App | HTTP 200 throughout |

### After the revert

| Seconds after refresh | Rollout | Argo CD |
|---|---|---|
| 1 | Degraded (aborted) | Synced / Degraded |
| 4 | Degraded | OutOfSync / Degraded |
| 6 | Healthy, step 5/5, abort cleared | Synced / Healthy |

The rollout did nothing visible: no canary steps, no new pods, no restarts. The same 4 pods kept running. The reverted spec matched the stable ReplicaSet (`sha-52902cc`), so the controller treated it as already deployed, cleared the abort and went straight to Healthy.

### What stopped the rollout

The canary pod never became **Ready**: its container could not start because the image could not be pulled. With `maxUnavailable: 0` the controller will not remove a stable pod until a new one is ready, so the rollout stalled at step 0 on its own, before reaching 25%. The readiness probe on `/health` is the same gate for an image that pulls but runs broken. This is why the probes had to stay when converting to a Rollout.

### Written answer — 1. After the abort, which version is serving traffic?

The stable version, `sha-52902cc`, serves 100% of traffic. After the abort there were 4 pods, all on `sha-52902cc` and all ready, with `ActualWeight: 0`. The only canary pod never became ready, so it never received traffic, and the abort deleted it.

### Written answer — 2. What do Argo CD's sync and health status show, and why?

**Synced / Degraded.** Sync compares the cluster with Git. Git says `sha-dead000` and the Rollout spec still says `sha-dead000`, because an abort does not change the spec, only the Rollout's status. So it is Synced. Health comes from Argo CD's built-in Rollout health check, which reads the Rollout status, `Degraded / RolloutAborted`. Sync asks whether the cluster matches Git; health asks whether the workload is healthy. Here the answers are yes and no.

### Written answer — 3. Git still contains the bad tag. Does Argo CD try to deploy it again?

No. For the 33 seconds between the abort (22:28:44) and the revert push (22:29:17), no new `sha-dead000` pod appeared, Argo CD stayed Synced / Degraded without running a sync, and the Rollout stayed at step 0/5 with `Updated: 0`. Argo CD only syncs when the live spec differs from Git, and it does not, so self-heal has nothing to correct. The Rollouts controller does not restart an aborted update by itself; it waits for the spec to change or for `kubectl argo rollouts retry`. The cluster stays safe on the stable version, but the bad tag is still in Git, so the real fix is a Git change. After the revert, Argo CD went OutOfSync for about 2 seconds, synced, and the Rollout went straight to Healthy.

### Lesson

Abort is the emergency stop: it protects users but leaves Git wrong. Rolling back under GitOps means fixing Git with `git revert`. `kubectl argo rollouts undo` or a manual image change would only drift the cluster away from Git.

---

## Evidence checklist

- [x] Argo Rollouts controller Running in `argo-rollouts`
- [x] `shipfast-app` is a Rollout with canary steps 25 / 50 / 100 and 60s pauses
- [x] Canary release observed step by step (Part 3 table)
- [x] Capture of the aborted state
- [x] Three written answers
- [x] Revert commit in history: `d7a31ac` reverts `81e8894`
