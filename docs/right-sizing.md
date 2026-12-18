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
