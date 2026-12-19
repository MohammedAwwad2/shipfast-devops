# ShipFast load test (k6)

Script: [shipfast.js](shipfast.js). It calls what ShipFast really serves: the home page `/` (50%), `/api/info` (40%) and `/health` (10%).

## The agreement we test against
> ShipFast must sustain **250 requests per second (TPS)**, with **p95 latency under 300 ms** and **under 1% errors**.

The script uses k6's `ramping-arrival-rate` executor, which sends a fixed number of requests per second whatever the app does. That is the correct way to test a TPS promise (a fixed number of virtual users would only measure how fast the app answers them). If k6 cannot send the agreed rate, `dropped_iterations` goes above 0 and the test fails.

## How to run
```
kubectl port-forward -n shipfast svc/shipfast-app 8080:80
k6 run load-test/shipfast.js -e BASE_URL=http://localhost:8080 -e TARGET_TPS=250            # prove the agreement
k6 run load-test/shipfast.js -e BASE_URL=http://localhost:8080 -e TARGET_TPS=250 -e MODE=stress   # find the limit
```
In the cluster, the script is put in a ConfigMap and run as a `grafana/k6` Job, with `BASE_URL` defaulting to `http://shipfast-app`.

## Test setup
- Local minikube, **1 node with 2 CPUs and 2 GB**. The app and k6 share this node, so it is a small, conservative setup.
- App resources are the right-sized values from `k8s/base/deployment.yaml`: requests 100m CPU / 64Mi, limits 300m CPU / 128Mi.
- HPA from `k8s/base/hpa.yaml`: 2 to 6 replicas, target 70% CPU (measured against the 100m request).

## Flow and results
**Step 1: one pod, can it carry 250 TPS?**
Start with a single replica and no autoscaler. Warm up for 30 s, then hold 250 TPS for 3 minutes.

| Replicas | Rate held | p95 latency | Avg latency | Errors | Dropped iterations | Pod CPU (peak) |
|---|---|---|---|---|---|---|
| 1 | 250 TPS (49,500 requests) | **0.98 ms** | 0.71 ms | 0% | 0 | 175m of the 300m limit |

Result: **the agreement is met with one pod.** Latency is about 300 times below the limit. The pod used more CPU than its 100m request (it can burst to the 300m limit), so one pod has headroom but not a lot of it, which is the reason for step 2.

**Step 2: autoscaling, as the assignment asks**
Add the HPA (minimum 2 replicas, maximum 6, 70% CPU target). Two replicas is the floor so one pod failing or being updated does not take the service down. At 250 TPS the load is far below what 2 pods can serve, so the HPA stays at its minimum: autoscaling is for bursts above the agreement, not for normal load.

**Step 3: stress, how far above the agreement can we go?**
Ramp from 250 to 2,500 TPS and hold, with the HPA active.

| What happened | Detail |
|---|---|
| HPA reaction | CPU reached 139% to 294% of the request. Replicas went 2, then 4, then 6 (the maximum) within about 30 s of the metric crossing 70%. |
| Achieved | about 1,900 TPS on average over the run (740,858 requests) |
| Latency | p95 1.29 s, so the 300 ms SLO was **broken** |
| Errors | 53 failed requests out of 740,858 (0.007%) |
| Dropped iterations | 24,095, so k6 could not push the full 2,500 TPS |

What it shows:
- The HPA works as designed and reaches its maximum of 6 replicas, but it needs about 2 minutes to react (metrics are collected every 15 s and CPU has to stay above target before it scales). A sudden spike gets slow responses before new pods are ready.
- Past about 1,900 TPS the limit is the **test node itself**: 6 app pods and k6 share 2 CPUs. More TPS needs more nodes, not only more replicas.
- The 250 TPS agreement has roughly 7 times headroom before this node saturates. With 2 pods at minimum the real margin is larger.
- The test hits lightweight endpoints, so real pages that touch a database would give a lower capacity. Re-run on production-like infrastructure before promising anything.

## SLI, SLO and SLA
**SLI (what we measure):**
- Availability: successful requests divided by all requests (non-2xx and timeouts count as failures).
- Latency: p95 of request duration.
- Throughput: requests per second (`http_reqs` rate).

**SLO (our internal target):**
- Availability 99.9% per month, so an **error budget** of 0.1%, about 44 minutes of failure per month (730 h).
- Latency: p95 under 300 ms.
- Throughput: sustain 250 TPS.
- Evidence: step 1 shows 0% errors and p95 under 1 ms at 250 TPS.

**SLA (what we would promise a customer, to discuss):**
- Looser than the SLO so there is room before a penalty. Proposal: **250 TPS sustained, 99.5% monthly availability** (about 3.6 hours of downtime per month) and p95 under 500 ms, with service credits if missed.
- Why not 99.9% in the SLA: one cluster, and rollouts or node failures can use the budget. The SLO is the target we aim for, the SLA is the number we accept a penalty for.
- Open points: which endpoints count, how maintenance windows are treated, whether bursts above 250 TPS are covered (the stress run says they get slow beyond about 1,900 TPS on this node), and how it is measured (synthetic probe or real traffic).
