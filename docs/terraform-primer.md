# Terraform in this project: a primer

This is for engineers who know AWS a little but haven't used Terraform. It explains how this repo uses it.

## What Terraform does

You **describe** the AWS resources you want in `.tf` files, in a language called HCL. Terraform then works out what
to change. It keeps a **state** file that records which real AWS resource matches each block in your code.

```mermaid
flowchart LR
  Code[".tf files<br/>(what you want)"] --> Plan
  State["state file<br/>(what Terraform made)"] --> Plan
  AWS["AWS APIs<br/>(what exists)"] --> Plan
  Plan["terraform plan<br/>diff: add / change / destroy"] -->|you type yes| Apply["terraform apply"]
  Apply --> AWS
  Apply --> State
```

The four commands used here:

| Command | What it does |
| --- | --- |
| `terraform init` | Downloads the AWS provider plugin (pinned in `.terraform.lock.hcl`) and connects to the state storage. Run it once per folder. |
| `terraform plan` | Read-only. Shows what would change, ending with `Plan: X to add, Y to change, Z to destroy`. |
| `terraform apply` | Shows the same plan, waits for `yes`, then makes the changes and updates the state. |
| `terraform output` | Prints values a stack exports, such as the nameservers or the distribution ID. |

**The habit that matters:** compare the plan's last line with the runbook before typing `yes`. Any unexpected
`destroy` or `change` means stop.

## The pieces of a `.tf` file

```hcl
resource "aws_s3_bucket" "state" {          # something Terraform creates and owns
  bucket = "civic-tracker-tfstate"
  lifecycle { prevent_destroy = true }     # refuse to delete, even if asked
}

data "aws_route53_zone" "site" {            # something that exists elsewhere; read-only lookup
  name = "jaagodesh.org"
}

variable "forward_to" {                     # an input; set with TF_VAR_forward_to=...
  type      = string
  sensitive = true                          # never printed in plans
}

output "name_servers" {                     # a value other people or stacks need
  value = aws_route53_zone.main.name_servers
}

import {                                    # adopt a resource made by hand, without recreating it
  to = aws_cloudfront_distribution.site
  id = "E16WPYYCNU51M9"
}
```

A reference such as `aws_route53_zone.main.name_servers` creates a dependency, so Terraform builds things in the
right order within a folder.

## How this repo organises it

**Six folders, each its own stack**, with its own state, applied in order (`infra/terraform/`):

| Stack | Creates | Who applies |
| --- | --- | --- |
| `00-guardrail` | Monthly $20 budget alert | everyday login |
| `10-state` | The S3 bucket that stores every stack's state (versioned, encrypted, private) | everyday login |
| `20-dns` | Route 53 zone, TLS certificate, mail records, SES domain identity | everyday login |
| `30-site` | Adopts the hand-made S3 bucket and CloudFront distribution; adds functions, headers, domain records | everyday login |
| `40-github-oidc` | IAM role that GitHub Actions assumes to deploy | **admin** |
| `50-email` | SES receipt rule, mail bucket, forwarder Lambda and its IAM role | **admin** |

Separate stacks keep each plan small and limit what a mistake can touch. A typo in the email stack can't
touch the DNS zone. They also let the parts that need IAM run under a separate admin login.

**State lives in S3.** Each stack's `terraform.tf` has a `backend "s3"` block with its own key, for example
`30-site/terraform.tfstate`. The bucket keeps old versions, so a bad state can be rolled back. It also stores
a small lock file, so two applies can't run at once. Stacks 0 and 1 started with local state, because the bucket
didn't exist yet. That is why the runbook had a one-time "migrate state" step.

**Stacks read each other through `data` lookups, not shared state.** `30-site` finds the zone and certificate by
name. If you apply out of order, the lookup fails loudly and nothing changes.

**Switches are variables with defaults.** `enable_hardening` and `enable_custom_domain` in `30-site/variables.tf`
turned on steps 3b and 3c. The default in the code is the source of truth. If someone flipped one with `-var` and
didn't commit it, the next plan would offer to turn the feature off again.

**Secrets aren't in code.** The account ID, alert email and forwarding address come from `TF_VAR_...` environment
variables at apply time. Variables marked `sensitive` show as `(sensitive value)` in plans. The values are still
stored in state, which is why the state bucket is private.

**Adopting what was made by hand.** The S3 bucket and CloudFront distribution existed before Terraform.
`30-site/imports.tf` has `import` blocks, so the first apply recorded them in state (`9 to import`) without
recreating them.

**Guards in the code.** `prevent_destroy` protects the state bucket and the DNS zone. `validation` blocks on variables
reject unsafe input. Mail records, for example, refuse an SPF value with `+all`, or DMARC weaker than `reject`
without real mail servers.

## Everyday tasks

```bash
cd infra/terraform
export AWS_PROFILE=civic-tracker TF_VAR_aws_account_id=<account>
../check-identity.sh                       # right account, not root

terraform -chdir=30-site plan              # anything drifted? expect "No changes"
terraform -chdir=30-site apply             # after editing a .tf file
```

- **Check for drift.** Run `plan` in each folder. If something changed in the console, the plan shows it.
- **Change something.** Edit the `.tf` file, `plan`, compare, `apply`, then commit the edit, so code and AWS match.
- **Roll back.** Revert the commit and `apply` again. Terraform undoes the change.
- **Never** run `destroy` in `10-state`, `20-dns` or `30-site`. The runbook gives each stack's undo.

## Where to look

- `docs/DEPLOY.md`: every step, the plan counts to expect, and how to undo it.
- `docs/standards/infrastructure.md`: the rules the infra agent follows (INF-1 to INF-10).
- [Terraform's own tutorial](https://developer.hashicorp.com/terraform/tutorials/aws-get-started), if you want more depth.
