# Deploying to AWS

The site is a folder of static files (`dist/`), so the MVP's public surface needs
only S3 and CloudFront. The database, pipeline and search API from the plan come
later (stage 2) and do not block putting the site online.

## Stage 1: static site (about an hour, a few dollars a month at low traffic)

Region: `ap-south-1` (Mumbai) for the bucket, as the plan chose an India region.
CloudFront is global, so Redwood City pages load quickly too.

1. **S3 bucket.** Create a private bucket in `ap-south-1` (for example
   `civic-spending-tracker-site`). Keep "Block all public access" on. Turn on versioning.
2. **Certificate.** If you have a domain, request an ACM certificate for it in
   `us-east-1` (CloudFront only reads certificates from that region) and validate by DNS.
   Without a domain you can start on the `*.cloudfront.net` address.
3. **CloudFront distribution.**
   - Origin: the S3 bucket, with Origin Access Control (OAC). Let the console add
     the bucket policy that allows only this distribution to read.
   - Viewer protocol: redirect HTTP to HTTPS. Compression on (gzip and Brotli).
   - Create a CloudFront Function from `infra/cloudfront-index-rewrite.js` and attach
     it to the default behaviour as **viewer request**. Without it, `/bengaluru/`
     returns AccessDenied, because a private S3 origin does not resolve directory indexes.
   - Custom error response: 403 and 404 → `/404.html` with status 404.
   - Add the domain and certificate if you have them.
4. **DNS.** In Route 53 (or your registrar), point the domain at the distribution
   (alias A/AAAA record).
5. **GitHub → AWS without stored keys.**
   - IAM → Identity providers → add OpenID Connect provider
     `https://token.actions.githubusercontent.com`, audience `sts.amazonaws.com`.
   - Create a role trusted by that provider, limited to this repository's `main` branch
     (`repo:<owner>/<repo>:ref:refs/heads/main`), with a policy allowing
     `s3:ListBucket`, `s3:PutObject`, `s3:DeleteObject` on the bucket and
     `cloudfront:CreateInvalidation` on the distribution.
   - In the GitHub repo → Settings → Secrets and variables → Actions → Variables, set
     `AWS_ROLE_ARN`, `AWS_REGION` (`ap-south-1`), `S3_BUCKET`, `CLOUDFRONT_DISTRIBUTION_ID`.
6. **Deploy.** Push to `main`. `.github/workflows/deploy.yml` builds, runs the link and
   page-weight checks, syncs `dist/` to the bucket and invalidates the cache. Until the
   variables are set, the workflow only builds and checks.
7. **Before going public.** Set `baseUrl` and `contactEmail` in `site.config.json`.
   While the release is sample data, keep the distribution unlisted or behind
   CloudFront basic auth / WAF IP allow-list so nobody mistakes sample figures for real ones.

Manual first deploy, if you want to see it before wiring up CI:

    npm run build && npm run check
    aws s3 sync dist s3://<bucket> --delete
    aws cloudfront create-invalidation --distribution-id <id> --paths "/*"

## Stage 2: data platform (when the pipeline is built)

| Piece | AWS service | Notes |
| --- | --- | --- |
| Postgres + PostGIS | RDS for PostgreSQL, `ap-south-1`, private subnets, point-in-time recovery | Staging tables, review queue, releases |
| Raw archive and releases | S3 with versioning and Object Lock (write-once) | Hashes published with each release |
| Ingestion (Dagster) | ECS Fargate scheduled tasks | One task definition, connectors as assets |
| Review admin | ECS Fargate behind an ALB, IAM Identity Center SSO with hardware-key MFA | Never public |
| Search API | Lambda + API Gateway (or App Runner) reading RDS, routed at `/api/*` on the same CloudFront distribution, rate-limited with AWS WAF | Replaces the static search index |
| Map tiles | PMTiles files in the site bucket | No tile server |
| Release publish | The release builder writes `data/releases/*.json`; the same build and deploy job runs | Old releases stay addressable under `/downloads/<release>/` |
| Infrastructure as code | Terraform, state in S3 with locking | Stage 1 is small enough to click through once, then import |

## Cost and safety notes

- Set an AWS Budgets alert (for example $20/month) before anything else.
- Stage 1 has no servers and no database, so there is nothing to patch and no personal data stored.
- Stage 2's main fixed cost is RDS; a small instance is enough for the MVP.
