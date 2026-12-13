# Infrastructure standard (infra-engineer)

Authorities: AWS Well-Architected Framework — https://docs.aws.amazon.com/wellarchitected/latest/framework/welcome.html ;
Terraform style guide — https://developer.hashicorp.com/terraform/language/style.
Last reviewed: 2026-12-12.

Tag each change with the pillar it serves: Operational Excellence, Security, Reliability,
Performance Efficiency, Cost Optimization, Sustainability.

## Checklist

- [ ] **INF-1 (Security)** GitHub reaches AWS only through OIDC roles limited to this repo and branch; no access keys.
- [ ] **INF-2 (Security)** S3 buckets private with Block Public Access on; CloudFront reads through Origin Access Control.
- [ ] **INF-3 (Security)** Review admin behind SSO with MFA and never on a public address.
- [ ] **INF-4 (Reliability)** Bucket versioning on; raw archive uses Object Lock (write-once); RDS has point-in-time recovery.
- [ ] **INF-5 (Operational Excellence)** Infrastructure in Terraform; remote state in S3 with locking; `terraform fmt` and `validate` pass.
- [ ] **INF-6 (Cost Optimization)** AWS Budgets alert exists before any new paid resource; resources are tagged `project=civic-tracker`.
- [ ] **INF-7 (Performance Efficiency)** Static content served from CloudFront with compression; no servers for what can be static.
- [ ] **INF-8 (Sustainability)** Right-size compute; scheduled tasks rather than always-on workers for ingestion.
- [ ] **INF-9 Data residency.** Indian residents' report data stays in `ap-south-1`.
- [ ] **INF-10 Hands off live AWS.** This agent writes plans and code only; a person runs `apply` and any deletion.
