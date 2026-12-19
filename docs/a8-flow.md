# Lab A8 - how it was done, step by step

Environment: local minikube cluster (profile `lab`, 1 node, metrics-server enabled). The capstone k3s cluster was not reachable from this machine, so all measurements come from minikube.

## 1. Measure usage (Task 1)
1. Read the current requests and limits from `k8s/base/deployment.yaml`: 100m / 128Mi requests, 500m / 256Mi limits.
2. Deployed the app image (`ghcr.io/mohammedawwad2/shipfast-app:sha-7a4cace`) with 2 replicas and those values.
3. Took 3 idle `kubectl top pods -n shipfast` samples, 5 minutes apart.
4. Started steady load: a `busybox` pod running 6 parallel `wget` loops against the service. Waited 75 seconds for metrics to catch up, then took 3 samples 1 minute apart.
5. Filled the usage table (see `docs/right-sizing.md`).

## 2. Right-size (Task 2)
1. Sized to the load peak, not idle: pods use about 1m / 15Mi idle and about 150m / 33Mi under load.
2. Chose the new values: CPU request 100m (kept, the HPA measures against it), CPU limit 300m, memory request 64Mi, memory limit 128Mi, with a reason for each in `docs/right-sizing.md`.
3. Changed the manifest in a branch, opened a pull request, waited for the `test / Test` check, and merged (PR #3).
4. Applied the same values on the test cluster and confirmed the new pods became Ready.

## 3. Autoscale (Task 3)
1. Added `k8s/base/hpa.yaml` (70% CPU, min 2, max 6) and set Rollout `replicas` to 2 so Git and the HPA do not fight (PR #1).
2. On the test cluster, applied an HPA with the same spec and started the load again.
3. Watched `kubectl get hpa` while the load ran: CPU rose to 81%, then 121% of the request, and replicas went 2, 3, 4, 5.
4. Stopped the load and timed the scale-down: about 5.5 minutes, the default stabilization window.
5. Saved the evidence: the raw `kubectl` output (`docs/evidence/a8/hpa-scale-up.txt`) and an image generated from that captured output (`docs/evidence/a8/hpa-scale-up.png`).
6. Wrote the Git versus HPA note (selfHeal reverts the live replica count, fix with `ignoreDifferences` or by removing `replicas`).

## 4. Tag Terraform (Task 4)
`CostCenter` and `Owner` tags were already in `advanced/terraform/modules/s3-bucket/main.tf`, set per environment in the `terragrunt.hcl` files. `terragrunt plan` was run for dev and staging against the real AWS account (read-only): no changes, tags present on both buckets. Output in `docs/evidence/a8/terraform-plan.txt`.

## 5. Cost report (Task 5)
Priced a small EKS setup in us-east-1 from the AWS price list (dated 2026-12-19), listed three levers with their reliability risk, and added the measured numbers from steps 1-3 to lever 1 (PRs #2 and #5).

## Process notes
- `main` is protected: every change above went through a pull request with the `test / Test` check required.
- The CI `update-manifest` job pushes directly to `main`, which branch protection now blocks.
