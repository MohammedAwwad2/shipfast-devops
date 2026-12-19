# Right-sizing ShipFast (Lab A8, Tasks 1-2)

Measured on a local minikube cluster (profile `lab`, 1 node, metrics-server), not on the k3s cluster. App: `shipfast-app:sha-7a4cace`, 2 replicas, requests 100m CPU / 128Mi, limits 500m / 256Mi. Idle = no traffic. Load = 6 parallel `wget` loops from an in-cluster pod against the service, sampled after a 75 s warm-up.

## Usage table (per pod, `kubectl top pods -n shipfast`)
| Condition | CPU used (m) | Memory used (Mi) | CPU request (m) | Memory request (Mi) | CPU % of request | Memory % of request |
|---|---|---|---|---|---|---|
| Idle, sample 1 | 7 | 15 | 100 | 128 | 7% | 12% |
| Idle, sample 2 | 1 | 15 | 100 | 128 | 1% | 12% |
| Idle, sample 3 | 1 | 15 | 100 | 128 | 1% | 12% |
| Load, sample 1 | 39-78 | 25-28 | 100 | 128 | 39-78% | 20-22% |
| Load, sample 2 | 148-162 | 31-33 | 100 | 128 | 148-162% | 24-26% |
| Load, sample 3 | 138-151 | 32 | 100 | 128 | 138-151% | 25% |

Samples were 5 minutes apart at idle and 1 minute apart under load. QoS class is Burstable (requests are lower than limits).

## Before / after
| Setting | Before | After | Why |
|---|---|---|---|
| CPU request | 100m | 100m | Kept. Idle use is about 1m, but under load pods use about 150m. The HPA scales on 70% of the request, so 100m means it scales out at about 70m per pod. A smaller request would scale too eagerly. |
| CPU limit | 500m | 300m | About 2x the load peak (about 160m). Going over a CPU limit only throttles, so it needs headroom, but 500m was 3x peak and reserved capacity for nothing. |
| Memory request | 128Mi | 64Mi | Peak use was 33Mi, idle 15Mi. 64Mi is about 2x the peak, enough for Node.js start-up spikes, and frees 64Mi per pod for scheduling. |
| Memory limit | 256Mi | 128Mi | About 4x the peak. Going over a memory limit kills the pod (OOMKilled), so I kept a wide margin and did not size it close to the peak. |

Sized to peak, not idle: idle numbers (1m, 15Mi) would throttle and kill pods as soon as traffic arrived.

## HPA test (Task 3)
Same minikube `lab` cluster, HPA with the same spec as `k8s/base/hpa.yaml` (70% CPU, min 2, max 6) pointed at a Deployment, using the new requests (100m CPU / 64Mi).

| Time | Event |
|---|---|
| 02:33:46 | Load started (6 parallel `wget` loops). Target showed `<unknown>/70%` for about 1 minute while the metrics server caught up. |
| 02:35:03 | `cpu: 159%/70%`, replicas 2. |
| 02:35:18 | Scaled to 4, then to 5 replicas (`SuccessfulRescale`, "cpu resource utilization above target"). |
| 02:36:04 | `cpu: 112%/70%` with 5 replicas. |
| 02:36:56 | Load stopped. |
| about 02:42:30 | Scaled back to 2 replicas ("All metrics below target"). |

Scale-down took about 5.5 minutes after the load stopped. This is the HPA's default 5-minute stabilization window, so it is deliberate and not a fault.

The 70% target is measured against the CPU **request** (100m), so the HPA scales when a pod uses more than about 70m.

## Git versus the HPA
Git sets `replicas: 2` on the Rollout while the HPA changes the live count. With ArgoCD `selfHeal` on, ArgoCD will see the live replica count differ from Git and revert it to 2, fighting the HPA and cutting capacity during load. Fix: remove `replicas` from the Rollout manifest (the HPA owns it), or add an `ignoreDifferences` entry for `/spec/replicas` on the Application.

## Not done here
`terragrunt plan` for the cost tags: run in WSL for dev and staging, result "No changes" (tags already applied, nothing recreated). Output and the list of which resources support tags: `docs/evidence/a8/terraform-plan.txt`.
