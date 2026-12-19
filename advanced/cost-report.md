# ShipFast cost report (production on AWS)

Prices checked 2026-12-19, region us-east-1, on-demand Linux, 730 hours per month. Sources: [EKS pricing](https://aws.amazon.com/eks/pricing/), [AWS Price List (EKS)](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonEKS/current/us-east-1/index.csv), [VPC pricing](https://aws.amazon.com/vpc/pricing/), [ELB pricing](https://aws.amazon.com/elasticloadbalancing/pricing/), [EBS pricing](https://aws.amazon.com/ebs/pricing/), [t3.medium prices](https://whichvm.com/aws/t3.medium) (mirrors the AWS price list). Prices change, so re-check before budgeting.

## 1. Scope and assumptions
- Today ShipFast runs on k3s and costs nothing. This report prices the same app as production on **Amazon EKS** in **us-east-1**.
- 2 worker nodes, **t3.medium** (2 vCPU, 4 GiB), running 24/7 (730 h). The app (HPA 2-6 pods, 100m CPU / 128Mi request each) fits easily on 2 nodes.
- 1 NAT gateway, 1 Application Load Balancer (ingress), 20 GB gp3 per node, 3 public IPv4 addresses (1 NAT, 1 per zone for the ALB, 2 zones assumed in the ALB line of the source estimate).
- Low traffic: LCU, NAT data processing, data transfer out and CloudWatch logs are **not** included (each is usage-based and small at this traffic).
- Kubernetes version stays in standard support (extended support would be $0.60 per hour instead of $0.10).

## 2. Estimated monthly cost
| Component | Assumption | Unit price | Monthly estimate |
|---|---|---|---|
| EKS control plane | 1 cluster, standard support | $0.10 / h | $73.00 |
| EC2 worker nodes | 2 x t3.medium | $0.0416 / h each | $60.74 |
| NAT gateway (hourly) | 1 gateway | $0.045 / h | $32.85 |
| Application Load Balancer (hourly) | 1 ALB | $0.0225 / h | $16.43 |
| Public IPv4 addresses | 3 addresses | $0.005 / h each | $10.95 |
| EBS gp3 | 2 x 20 GB | $0.08 / GB-month | $3.20 |
| **Total (before traffic)** | | | **about $197.16** |

The nodes are less than a third of the bill. The control plane and NAT gateway cost more than either node.

## 3. Three cost-reduction levers (pull in this order)
1. **Right-size requests and let the HPA set replica count.** Change: set requests from measured usage (Lab Tasks 1-2) and keep the HPA at 2-6 replicas instead of a fixed 4. Effect: fewer pods and smaller requests let the cluster stay at 2 small nodes instead of growing; today Git asked for 4 replicas at 100m CPU each. Risk: sizing to idle numbers causes throttling and OOM kills under load, so size to load samples, keep limits above peak, and keep the 2-replica floor. *Measured (local minikube, per pod): idle 1m CPU / 15Mi, load about 150m CPU / 33Mi. Requests were 100m / 128Mi, now 100m / 64Mi. Memory request and limit were cut by half, so the same pods need about 64Mi less reserved each.* Pull first because it costs nothing and needs no infrastructure change.
2. **Move nodes from t3.medium to t4g.medium (Graviton).** Change: $0.0416 to $0.0336 per hour. Effect: 2 x 0.008 x 730 = about **$11.68 per month** saved (about 19% of node cost). Risk: needs an arm64 image build (multi-arch in CI) and testing; a bad image would stop pods starting.
3. **Reduce NAT gateway cost.** Change: use a gateway endpoint for S3 (no hourly or data charge) and keep image pulls on the endpoint or in-region caches, so the single NAT can be dropped or kept to one zone. Effect: up to $32.85 plus $3.65 for its IPv4 address (about **$36.50 per month**) if the NAT is removed. Risk: nodes in private subnets lose general internet access, ECR needs interface endpoints (extra cost, not priced here), and one NAT is a single point of failure for egress. Highest effect, highest reliability risk, so pull it last.

Not applicable at this size: orphaned EBS volumes and load balancers (none yet, check after each teardown), log retention (set CloudWatch retention before enabling logs).

## 4. How to confirm savings
- Cost Explorer filtered by the `CostCenter` and `Owner` tags (see the Terraform tags), compared month over month.
- `kubectl top pods` and HPA `kubectl get hpa`: CPU and memory % of request should sit near 50-70% under normal load, with no throttling or OOMKilled events.
- Node count and node CPU/memory allocation over time, plus pod restart counts and error rate, to prove reliability did not drop.
- NAT gateway `BytesOutToDestination` and cost line item after lever 3.
- Re-run this estimate each month against the AWS Price List and update the date above.
