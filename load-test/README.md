# ShipFast load test (k6)

Script: [shipfast.js](shipfast.js). It sends constant load to `GET /health` and fails if the SLO thresholds are broken (errors under 1%, p95 latency under 300 ms).

## How to run
Locally (k6 installed), against a port-forward:
```
kubectl port-forward -n shipfast svc/shipfast-app 8080:80
k6 run load-test/shipfast.js -e BASE_URL=http://localhost:8080 -e VUS=20 -e DURATION=60s
```
In the cluster (what was done here): put the script in a ConfigMap and run a `grafana/k6` pod that mounts it, with `BASE_URL` defaulting to `http://shipfast-app`.

## Results (60 s each, local minikube `lab`, 1 node with 2 CPUs, k6 pod on the same node)
| Run | VUs | Requests per second (TPS) | Avg latency | p95 latency | Errors | Replicas |
|---|---|---|---|---|---|---|
| A | 20 | **2,797** | 7.1 ms | 47.6 ms | 0.00% (0 of 167,963) | 2 |
| B | 100 | **2,741** | 36.4 ms | 86.0 ms | 0.00% (0 of 164,682) | HPA scaled 2 to 6 |

TPS is k6's `http_reqs` rate (total requests over the run). Both runs passed both thresholds.

How to read it:
- **Throughput stopped growing from 20 to 100 VUs** (about 2.7-2.8k req/s). More users only raised latency, so the limit is the test node (the load generator and the app share 2 CPUs), not proof of what the app can do on real hardware.
- `/health` is a tiny endpoint, so real pages would give a lower TPS.
- The HPA reacted to run B: CPU reached about 274% of the request and replicas went to the maximum of 6.
- The earlier `wget` loop test never measured a request rate. These k6 numbers replace it.

## SLI, SLO and SLA
**SLI (what we measure):**
- Availability: successful requests divided by all requests (non-2xx and timeouts count as failures).
- Latency: p95 of request duration.
- Throughput: requests per second.

**SLO (our internal target):**
- Availability 99.9% per month, so an **error budget** of 0.1%, about 44 minutes of failure per month (730 h).
- Latency: p95 under 300 ms, measured over 5-minute windows.
- Evidence: the test shows 0% errors and p95 of 48-86 ms, so 300 ms leaves a wide margin on this setup.

**SLA (what we would promise a customer, to discuss):**
- Make it looser than the SLO so we have room before a penalty applies. Proposal: **99.5% monthly availability** (about 3.6 hours of downtime allowed per month), with service credits if missed. A latency promise of p95 under 500 ms.
- Why not 99.9% in the SLA: one cluster and 2 replicas, and rollouts and node failures can use the budget. The SLO is the target we aim for, the SLA is the number we are willing to be fined for.
- Open points to discuss: which endpoint counts, how maintenance windows are treated, and how it is measured (synthetic probe or real traffic). The load test was run on a single local node, so these numbers should be re-measured on production-like infrastructure before any SLA is promised.

## Scaling test on more infrastructure
Rebuilt the test cluster as 3 nodes with 4 CPUs each (minikube profile `lab`): 2 nodes run the app, 1 separate node runs k6, so the load generator no longer shares CPU with the app. Same requests and limits as in `k8s/base/deployment.yaml` (100m / 64Mi requests, 300m / 128Mi limits), fixed replica count (no HPA), 60 s per run, `GET /health`.

| Replicas | VUs | TPS (requests/s) | Avg latency | p95 latency | Errors |
|---|---|---|---|---|---|
| 2 (1 node, shared with k6) | 20 | 2,797 | 7.1 ms | 47.6 ms | 0% |
| 6 | 200 | **6,164** | 32.3 ms | 85.2 ms | 0% |
| 6 | 500 | **6,698** | 74.4 ms | 98.6 ms | 0% |
| 12 | 500 | **11,079** | 44.8 ms | 89.2 ms | 0% (0 of 665,562) |

What it shows:
- Throughput scales with replicas: 6 pods gave about 6.7k TPS and 12 pods about 11.1k TPS, with p95 staying under 100 ms and no errors.
- With 6 replicas the pods ended at about 280m CPU each, right at the 300m CPU limit, so the limit was the cap. Doubling the replicas doubled the headroom. Raising the CPU limit would also raise per-pod throughput.
- Each pod handles roughly 900-1,100 TPS on `/health` at 300m CPU. At the 70% HPA target (70m per pod), the HPA would scale well before pods are saturated.
- Still a single-machine test and a lightweight endpoint: the numbers show the scaling shape, not a production capacity promise.
