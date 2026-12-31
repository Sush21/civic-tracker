# Deploying to AWS

The site is a folder of static files (`dist/`), so the MVP's public surface needs
only S3 and CloudFront. The database, pipeline and search API from the plan come
later (stage 2) and do not block putting the site online.

## Stage 1: static site on jaagodesh.org

The site runs from a private S3 bucket in `ap-south-1` behind CloudFront. Both were
created in the console; `infra/terraform/` takes them over without replacing them.

| Folder in `infra/terraform/` | What it holds | AWS rights needed |
| --- | --- | --- |
| `00-guardrail` | Monthly cost alert for the whole account | Budgets |
| `10-state` | S3 bucket that stores Terraform's records ("state") | S3 |
| `20-dns` | DNS zone, certificate, email records and the domain's identity for sending mail | Route 53, ACM, SES |
| `30-site` | The existing bucket, CloudFront distribution and function; later headers and domain | S3, CloudFront, WAF read, Route 53 |
| `40-github-oidc` | The role GitHub uses to deploy | **IAM administrator** |
| `50-email` | Forwards mail for contact@jaagodesh.org to the owner's mailbox | **IAM administrator** |
| `60-feedback` | Feedback API at `/api/feedback`: function, tables, secrets, HTTP API | **IAM administrator** |

**How every step works.** `terraform apply` first shows a plan and waits. Compare its last
line ("Plan: ...") with the numbers below. Type `yes` only if they match; anything else
cancels without changing AWS. Paste one block at a time, because Terraform would
read a second pasted command as your answer. If a command fails, stop there: later steps
depend on earlier ones.

**Keep plans private.** A plan can contain the alert email and account details. Never save one in the repo
(`.gitignore` only catches names ending in `.tfplan`), and never paste plan output into a public pull request.

**Order.** Finish steps 0 and 1 before pushing this code to GitHub. The code names the state
bucket, bucket names are shared by all AWS customers, and this repo is public, so someone
could otherwise take the name first.

### Set up (in every new terminal)

These steps need Terraform 1.11 or later. Nothing here installs it; how and where to run it is the
owner's choice. Check that it is available. **Stop if** the command is not found:

    terraform version

From the top folder of the repo, say which account and login to use. Replace the number:

    cd infra/terraform
    export AWS_PROFILE=civic-tracker
    export TF_VAR_aws_account_id=000000000000

Check the login. Expect `OK: right account, not root`. **Stop** if it says STOP:

    ../check-identity.sh

### 0. Cost alert

**What it does:** AWS emails you when the month's spending passes 50%, 80% and 100% of $20, or
is forecast to pass $20. It is free. Terraform's records stay on your computer until step 1.

Type your alert address when asked. It is not saved in the repo:

    printf 'Alert email: '; read -r TF_VAR_alert_email; export TF_VAR_alert_email

Use local records for steps 0 and 1, because the bucket for them does not exist yet:

    for d in 00-guardrail 10-state; do printf 'terraform {\n  backend "local" {}\n}\n' > $d/local_override.tf; done

Create the alert:

    terraform -chdir=00-guardrail init && terraform -chdir=00-guardrail apply

**Expect:** `1 to add, 0 to change, 0 to destroy`, then `Apply complete`.
**Stop if** you see other numbers or an access error.
**Undo:** `terraform -chdir=00-guardrail destroy`.

### 1. State bucket

**What it does:** creates a private, versioned bucket for Terraform's records, then moves
the records from your computer into it. Costs under one cent a month.

    terraform -chdir=10-state init && terraform -chdir=10-state apply

**Expect:** `5 to add, 0 to change, 0 to destroy`, then `Apply complete`.
**Stop if** it fails, above all with `BucketAlreadyExists`: someone else owns that name. Do not
continue to the move; the name must first be changed in the code.

Prove the bucket is in your account before sending anything to it:

    aws s3api get-bucket-versioning --bucket civic-tracker-tfstate --expected-bucket-owner "$TF_VAR_aws_account_id"

**Expect:** `"Status": "Enabled"`. **Stop if** it says `AccessDenied` or anything else.

Move the records. First switch both folders to the bucket:

    rm 00-guardrail/local_override.tf 10-state/local_override.tf

Move the cost alert's record. It asks whether to copy the existing state; answer `yes`:

    terraform -chdir=00-guardrail init -migrate-state

Wait for `successfully initialized`. Then move the bucket's own record, and answer `yes` again:

    terraform -chdir=10-state init -migrate-state

Check both moved:

    terraform -chdir=00-guardrail plan && terraform -chdir=10-state plan

**Expect:** `No changes` twice. **Stop if** either wants to add something: its record did not
move. Do not apply, and do not delete the local files. Send the local copy to the bucket, then
run the check again. For the cost alert (for the bucket, replace `00-guardrail` with `10-state`):

    terraform -chdir=00-guardrail state push terraform.tfstate

Only after `No changes` twice, delete the local copies, because they contain your email address:

    find 00-guardrail 10-state -maxdepth 1 -name 'terraform.tfstate*' -delete

**Undo:** leave the bucket in place. Everything later depends on it, so it is protected
from deletion.

### 2. DNS zone and certificate

**What it does:** creates the domain's records in Route 53 ($0.50 a month) and asks AWS for a
free certificate. It also creates everything DNS needs for email through Amazon SES: the MX, SPF and
DMARC records, the domain's identity in SES, and its three DKIM records. Nothing public changes,
because the domain still uses GoDaddy's nameservers.

**Plan to do step 2b the same day.** AWS cancels the certificate request, and SES stops trying to verify
the domain, if the nameservers are not switched within 72 hours.

    terraform -chdir=20-dns init && terraform -chdir=20-dns apply

**Expect:** `12 to add, 0 to change, 0 to destroy`, then four `name_servers`.
**Stop if** you see other numbers.
**Undo** (only before step 2b): delete the `prevent_destroy` line in `20-dns/main.tf`, then
`terraform -chdir=20-dns destroy`.

**If the 72 hours passed** (the status in step 2b is `VALIDATION_TIMED_OUT`), request a new one:

    terraform -chdir=20-dns apply -replace=aws_acm_certificate.site

Expect only the certificate and its validation records to be replaced, never the zone. If SES also
timed out ("Turn on email" step 1 shows `FAILED`), add `-replace='aws_sesv2_email_identity.domain[0]'` to the
same command.

### 2b. Switch the nameservers

**What it does:** moves control of jaagodesh.org from GoDaddy's nameservers to Route 53. GoDaddy's
parking page disappears, and the domain shows nothing until step 3c.

- Before: `ns15.domaincontrol.com` and `ns16.domaincontrol.com`
- After: the four `name_servers` from step 2

Three checks first.

    dig +short DS jaagodesh.org

**Expect:** no output. **Stop if** it prints anything: the domain uses DNSSEC, and switching
now would take it offline.

    dig +short MX jaagodesh.org "@$(terraform -chdir=20-dns output -raw first_name_server)"

**Expect:** `10 inbound-smtp.ap-south-1.amazonaws.com.` **Stop if** it prints nothing or times out: the new zone is not answering.

    dig +short SOA jaagodesh.org @ns15.domaincontrol.com

**Expect:** a line starting `ns15.domaincontrol.com.` This is your way back, so also sign in to
GoDaddy and confirm the domain's DNS page still opens. If either fails you can still go ahead, but the undo
below will not work.

Print the switch command, read it, then paste the line it prints:

    terraform -chdir=20-dns output -raw switch_command; echo

**Expect:** an `OperationId`. Ten minutes later, check the result:

    aws route53domains get-domain-detail --region us-east-1 --domain-name jaagodesh.org --query 'Nameservers[].Name'

**Expect:** the four new names. After an hour or more:

    dig +short NS jaagodesh.org

    aws acm list-certificates --region us-east-1 --query 'CertificateSummaryList[].[DomainName,Status]' --output text

**Expect:** the four new names, and `jaagodesh.org ISSUED`. **Stop if** the certificate is not
issued after a day: do not start step 3c.

**Once email is on, do not use this undo**: it drops every mail record. Fix records in Route 53 instead, or
first copy every mail record to GoDaddy.

**Undo**, only if the GoDaddy checks above still pass:

    aws route53domains update-domain-nameservers --region us-east-1 --domain-name jaagodesh.org --nameservers Name=ns15.domaincontrol.com Name=ns16.domaincontrol.com

Some resolvers remember nameservers for up to two days. After any switch or undo, wait 48 hours
from when `dig +short NS` shows the new answer before deleting the zone nobody uses any more.

### 2c. Lock the domain (recommended)

**What it does:** stops the domain being moved to another registrar without unlocking it first. Free.

    aws route53domains enable-domain-transfer-lock --region us-east-1 --domain-name jaagodesh.org

**Expect:** an `OperationId`. Ten minutes later this should list `clientTransferProhibited`:

    aws route53domains get-domain-detail --region us-east-1 --domain-name jaagodesh.org --query StatusList

**Undo:** the same command with `disable-domain-transfer-lock`.

### Turn on email (after step 2b)

**What it does:** mail sent to `contact@jaagodesh.org` arrives in the owner's own mailbox, such as a Gmail
account. Amazon SES receives it in Mumbai (`ap-south-1`) and scans it for spam and viruses. It keeps a copy
in a private, encrypted bucket for 30 days, and a small function sends it on. Each forwarded message comes
from `contact@jaagodesh.org` with the original sender in Reply-To, so pressing Reply answers the sender.

Not forwarded: bounces and other automatic replies (to stop mail loops), mail with a virus or without a clear virus
result, mail SES marks as spam, and mail the sender's own domain says to reject. Mail whose sender cannot be confirmed
arrives with "Unverified: " at the start of the sender name and the Subject. That means DMARC failed, or neither SPF nor DKIM passed.
Only this one address works; mail to any other address at the domain bounces.

The DNS records were made in step 2. This step needs an IAM administrator, because it creates one role
for the function (see "What needs IAM" below).

**Data residency (the owner's exception to INF-9).** Corrections people send can hold personal data, including from
Indian residents. The stored copy stays in `ap-south-1`, but the forwarded copy lives in the owner's mailbox,
outside `ap-south-1` and outside AWS. The owner accepted this on 2026-12-26 as an exception to INF-9, because
the project has no other way to read mail. Delete messages there that are no longer needed.

**Cost:** about $0. SES charges $0.0001 for each message received, $0.00009 per 256 KB received, $0.0001 for each
message forwarded, and $0.12 per GB of attachments (Price List API, 2026-12-11). That is about $0.03 for 100
messages. The function, its logs and the 30-day copies fit in the free allowances at this volume.

**1. Check the domain is verified.** After step 2b, as the everyday `civic-tracker` login:

    aws sesv2 get-email-identity --region ap-south-1 --email-identity jaagodesh.org --query '[VerifiedForSendingStatus, DkimAttributes.Status]' --output text

**Expect:** `True SUCCESS`. **Stop if** not, and wait: it can take up to a day after step 2b. `FAILED` means more than 72
hours passed; see "If the 72 hours passed" in step 2.

**2. Type the mailbox address once.** It never goes in the repo. Use a terminal set up as in "Set up", then type the address when asked:

    printf 'Forward to: '; read -r TF_VAR_forward_to; export TF_VAR_forward_to

**3. Let SES send to that mailbox.** The SES account is in its starting "sandbox", which may send only to
addresses that have confirmed they want mail. This is enough here, because the only recipient is the owner.

    aws sesv2 create-email-identity --region ap-south-1 --email-identity "$TF_VAR_forward_to" --query IdentityType --output text

**Expect:** `EMAIL_ADDRESS`. AWS emails that mailbox; **open the message and click the link** within 24 hours. Then:

    aws sesv2 get-email-identity --region ap-south-1 --email-identity "$TF_VAR_forward_to" --query VerifiedForSendingStatus

**Expect:** `true`. **Stop if** not: click the link, or run the create command again for a new one.

**4. Create the forwarding.** Switch this terminal to the administrator login, as in step 4.2. Replace the profile name:

    export AWS_PROFILE=your-admin-profile
    ../check-identity.sh

**Expect:** `OK: right account, not root`, with the administrator's name. Then:

    terraform -chdir=50-email init && terraform -chdir=50-email apply

**Expect:** `16 to add, 0 to change, 0 to destroy`. The address shows as `(sensitive value)`. **Stop if** it appears in
the plan anywhere, or the numbers differ. Close this terminal afterwards, so later steps do not run as administrator.

**5. Test.** From a different mailbox if you have one, send a message to `contact@jaagodesh.org`. Within a few minutes it
should arrive, from "… via jaagodesh.org". In Gmail, open it → Show original. **Expect** `PASS` for SPF, DKIM and
DMARC. Press Reply and check that it goes to the original sender. If nothing arrives after 15 minutes:

    aws logs tail /aws/lambda/civic-tracker-mail-forwarder --region ap-south-1 --since 30m

The log shows only a message ID and what happened (`forwarded`, `dropped` with a reason, `notice-sent` or `failed`),
never addresses or text. **Stop if** it says `failed` or shows nothing, and ask for a review.

**If forwarding stops later**, check whether SES has blocked the owner's mailbox after a bounce. Forwards use a
configuration set that turns this off, but the account-wide list can still hold the address from before:

    aws sesv2 get-suppressed-destination --region ap-south-1 --email-address "$TF_VAR_forward_to" --query 'SuppressedDestination.Reason' --output text

**Expect:** `NotFoundException` (not blocked). If it prints `BOUNCE` or `COMPLAINT`, unblock it:

    aws sesv2 delete-suppressed-destination --region ap-south-1 --email-address "$TF_VAR_forward_to"

Then put `contact@jaagodesh.org` in `site.config.json` (see "Before going public"), and add the DMARC change under "Later" to
your calendar.

**A message too large to forward** (over about 39 MB) is replaced by a short note in the mailbox giving its message ID.
To read it within 30 days, as the everyday login:

    aws s3 cp "s3://$(terraform -chdir=50-email output -raw mail_bucket)/inbound/MESSAGE-ID" message.eml

Open `message.eml` in a mail program, then delete it: it can hold personal data.

**What needs IAM.** One role, `civic-tracker-mail-forwarder`, with one inline policy. It may read stored mail, write
its own logs, and send mail only from `contact@jaagodesh.org` to the confirmed mailbox, through its own configuration set. Creating or changing the function
also passes that role to Lambda (`iam:PassRole`). Everything else in `50-email` needs no IAM. Even so, the whole stack
must be planned and applied as administrator, because the everyday login cannot read the role.

**Undo**, in this order:

1. DNS first, as the everyday login: in `20-dns/variables.tf`, replace the `default` of `mail` with `default = {}`
   and apply. Expect `0 to add, 3 to change, 4 to destroy`. Mail to the domain now bounces, and the domain again says it has no email.
2. As administrator: `terraform -chdir=50-email destroy`. Expect 16 to destroy. This also deletes the stored copies.
3. Stop SES sending to the mailbox:

       aws sesv2 delete-email-identity --region ap-south-1 --email-identity "$TF_VAR_forward_to"

To switch to another mail provider instead, see the comments on `variable "mail"` in `20-dns/variables.tf`, then do steps 2 and 3.

### 3a. Let Terraform adopt the live site

**What it does:** records the existing bucket, distribution and function in Terraform. The site
stays as it is, apart from tags.

    terraform -chdir=30-site init && terraform -chdir=30-site apply

**Expect exactly** `9 to import, 0 to add, 3 to change, 0 to destroy`. The only changes may be:

- `aws_s3_bucket.site`: two tags
- `aws_cloudfront_distribution.site`: two tags
- `aws_cloudfront_function.viewer_request`: two tags and `publish = true`, with no change to `code`

**Stop if** any number differs or any other line has `+`, `-` or `~`. Someone has changed the
site since this was written.

Afterwards check two pages and a second plan:

    SITE="https://$(terraform -chdir=30-site output -raw distribution_domain)"
    curl -s -o /dev/null -w '%{http_code}\n' "$SITE/" "$SITE/bengaluru/"

    terraform -chdir=30-site plan

**Expect:** `200` twice, then `No changes`. **Stop if** not.
**Undo:** nothing needs undoing on the site. To make Terraform forget a resource for good, do both:

1. Delete its `resource` block from `30-site/` and its `import` block from `imports.tf`, with anything that
   refers to it. Otherwise the next apply adopts it again.
2. Run `terraform -chdir=30-site state rm NAME`, then `plan`. **Stop if** the plan wants to destroy anything.

Never use `destroy` here.

### 3b. Error page and security headers

**What it does:** unknown addresses show the "Page not found" page, and browsers are told to
refuse outside scripts and outside framing. Charts under `/embed/` can still be embedded anywhere.

**The new build must be live first**, which means doing step 4 before this one. The pages put online in
November draw chart bars with `style` attributes, which the new rules block: every bar would
lose its width. The current build draws them as SVG instead.

Set the address again, in case this is a new terminal:

    SITE="https://$(terraform -chdir=30-site output -raw distribution_domain)"

Check that three pages load and none still uses `style` attributes:

    for p in /bengaluru/ /redwood-city/ /bengaluru/embed/payments/; do curl -s -o /dev/null -w '%{http_code} ' "$SITE$p"; curl -s "$SITE$p" | grep -c ' style='; done

**Expect:** `200 0` three times. **Stop if** the first number is not `200` (the page is missing, so the `0` proves
nothing) or the second is not `0` (the new build is not live yet).

Check that the error page is there:

    curl -s -o /dev/null -w '%{http_code}\n' "$SITE/404.html"

**Expect:** `200`. **Stop if** not: deploy the site first, or unknown addresses will show a bare error.

In `30-site/variables.tf`, change the default of `enable_hardening` to `true`. Then:

    terraform -chdir=30-site apply

**Expect:** `1 to add, 2 to change, 0 to destroy`. It can take several minutes. **Stop if** not. Then check:

    curl -sI "$SITE/nope" | head -1

    curl -sI "$SITE/" | grep -iE 'security|frame|nosniff|referrer'

    curl -sI "$SITE/bengaluru/embed/payments/" | grep -i frame

**Expect:** a `404`; five headers; then `frame-ancestors *` and no `x-frame-options`. Also open a city
page and confirm that search works and the chart bars have different widths. Commit the change.

**Undo:** set the default back to `false` and apply. Expect `0 to add, 2 to change, 1 to destroy`: the
headers function. If that fails with `FunctionInUse`, the function was not detached first. Do it in two steps:

1. In `30-site/cdn.tf`, delete the `dynamic "function_association"` block, set `enable_hardening`
   back to `true`, and apply. This detaches the function and keeps it.
2. Set `enable_hardening` to `false` and apply. This deletes it. Then restore the block.

### Before going public

Set `baseUrl` (`https://www.jaagodesh.org`) and `contactEmail` in `site.config.json`.
`contactEmail` is already `contact@jaagodesh.org`. Mail to it bounces until the test in "Turn on email" passes, so finish that before step 3c. Without
`baseUrl`, the embed code shown to readers has no address in it. The `*.cloudfront.net`
address is already reachable by anyone who has it, with a sample-data banner on the pages that show figures.

### 3c. Turn on the domain

**What it does:** serves the site on the custom domain. The canonical host is www.jaagodesh.org; the bare domain redirects to it (see 3d). **Only after the owner
has reviewed real data**: the site still shows sample figures.

In `30-site/variables.tf`, change the default of `enable_custom_domain` to `true`. Then:

    terraform -chdir=30-site apply

**Expect:** `4 to add, 1 to change, 0 to destroy`. **Stop if** it says no certificate or zone was
found: step 2b is not finished. Then check:

    curl -sI https://www.jaagodesh.org/ | head -1

    curl -sI 'https://jaagodesh.org/bengaluru/?q=a' | grep -iE '^HTTP|^location|^strict'

    curl -sI --tls-max 1.1 https://www.jaagodesh.org/ || echo refused

**Expect:** a `200`; then a `301` to `https://www.jaagodesh.org/bengaluru/?q=a` with a
`strict-transport-security` line; then `refused`. Commit the change.

**Undo:** set it back to `false` and apply. Expect `0 to add, 1 to change, 4 to destroy`: the four DNS
records. Browsers remember to use HTTPS for one day.

### 3d. Make www the canonical host

**What it does:** the bare domain (jaagodesh.org) now sends a `301` to www.jaagodesh.org, keeping the path and
query string. Until this step the redirect went the other way. Mail stays on the bare domain
(`contact@jaagodesh.org`), and nothing in `20-dns` changes: the certificate already lists www.

The same commit sets `baseUrl` in `site.config.json` and `INDEXNOW_HOST` in `.github/workflows/deploy.yml` to www.
**Apply from that commit's branch (cut from `main`), not from a branch carrying other `30-site` changes:**

    terraform -chdir=30-site plan

**Expect:** `0 to add, 1 to change, 0 to destroy`, and the change is only the `code` of
`aws_cloudfront_function.viewer_request`. **Stop if** it wants to change the distribution, a DNS record or anything
else. Then:

    terraform -chdir=30-site apply

Merge and deploy the site within a few minutes, so canonical tags and sitemaps name www. Doing it the other way
round would leave pages on the bare domain naming a www address that still redirects back. After 1 to 5 minutes:

    curl -sI 'https://jaagodesh.org/bengaluru/?q=65' | grep -iE '^HTTP|^location'

    curl -sI https://www.jaagodesh.org/ | head -1

    curl -s https://www.jaagodesh.org/ | grep -o '<link rel="canonical"[^>]*>'

**Expect:** a `301` to `https://www.jaagodesh.org/bengaluru/?q=65`; a `200`; a canonical link starting
`https://www.jaagodesh.org/`. In Search Console a Domain property already covers www; a URL-prefix property needs
`https://www.jaagodesh.org/` added and the sitemap resubmitted.

**Undo:** revert the commit, apply, and redeploy. The redirect is cached for an hour (`max-age=3600`).

### Turn on feedback (after step 3c and "Turn on email")

**What it does:** visitors can send a short message from any page, with or without JavaScript. The form posts
to `/api/feedback` on the same host (www.jaagodesh.org). CloudFront sends that path, uncached, to a small function in Mumbai
(`ap-south-1`). The function checks every field, allows 5 messages per 10 minutes from each visitor (an IPv6
visitor counts by their /64 block), saves the message in DynamoDB for 2 years, and emails it to the owner from
`contact@jaagodesh.org`. If the visitor gave an
email address, pressing Reply answers them. Nothing from feedback is published automatically. The design is in
[ARCHITECTURE.md](ARCHITECTURE.md) section 8, and the contract in `docs/plans/feedback-round-1.md`.

**Daily limits for all visitors together** (UTC day, variables in `60-feedback/variables.tf`): above
`notify_daily_limit` (50) messages are still saved, but one "notifications paused for today" email replaces the
rest until 00:00 UTC. Above `daily_limit` (500) the form answers "try again later" and nothing is saved. Both
protect the owner's mailbox, the SES sending quota that forwarded mail also uses, and the cost. An alarm emails
`alert_email` when either is reached, and when many requests try to skip CloudFront.

The function never logs the message, the email address, the page or the visitor's IP address. For the rate
limit it keeps only a salted hash of the IP, until DynamoDB expires it, usually within a few days. Requests sent straight to the API's own
`execute-api` address, skipping CloudFront, are refused: CloudFront adds a secret header that only it knows.
Only pages on `https://jaagodesh.org` and `https://www.jaagodesh.org` may post. That list is the one setting
`allowed_origins` in `60-feedback/variables.tf`; change it there and apply `60-feedback` to add or drop a host.

**Before you start:** "Turn on email" step 5 passed, step 3c is done, and the deployed site has the form and the
`/feedback/thanks/` and `/feedback/error/` pages. Otherwise a visitor without JavaScript lands on a missing page.

**Data residency.** Messages are stored only in `ap-south-1`. The notification copy goes to the owner's mailbox,
outside `ap-south-1`, as with forwarded mail. **The owner must decide** whether the exception to INF-9 accepted
on 2026-12-26 for mail also covers feedback notifications. If not, do not apply this stack yet.

**Cost:** about $0 at the expected volume. Every part is billed per request or per GB stored (DynamoDB on demand,
the HTTP API, Lambda, CloudWatch Logs); none has a monthly minimum. Point-in-time recovery, on the feedback table
only, is billed per GB of table, which here is a few MB. The three alarms are billed per alarm per month, and SNS
email per message; check the CloudWatch pricing page before applying. The daily limits cap the per-request costs,
and the budget alert from step 0 covers the rest.

**WAF rate limit: not relied on.** A rate-based rule on `/api/*` in the distribution's WAF would add a limit at
the edge. The web ACL was created by the CloudFront console for the Free plan and is not managed in Terraform. It
is not confirmed here whether the Free plan lets you add a custom rate-based rule, so the design does not depend
on one. To find out, open CloudFront → the distribution → Security, or the plan's feature table in the
CloudFront documentation. Any rule added there must be added by hand and noted here.

**1. Create the API.** Use a terminal set up as in "Set up", then type the mailbox address used for email, and
the alert address used in step 0:

    printf 'Forward to: '; read -r TF_VAR_forward_to; export TF_VAR_forward_to

    printf 'Alert email: '; read -r TF_VAR_alert_email; export TF_VAR_alert_email

`reserved_concurrency` defaults to `-1` (no reservation), because this account's Lambda concurrency limit is 10 and
AWS requires at least 10 to stay unreserved. The API throttle (2 a second, bursts of 10) and the daily limits still
cap the function. **Open item:** request a higher limit (Service Quotas → AWS Lambda → Concurrent executions; free).
Once this shows a first number of at least 15, set `reserved_concurrency = 5` in `60-feedback/variables.tf` and
apply, so a flood can't take the concurrency the mail forwarder shares:

    aws lambda get-account-settings --region ap-south-1 --query 'AccountLimit.[ConcurrentExecutions,UnreservedConcurrentExecutions]' --output text

Switch to the administrator login, as in step 4.2. Replace the profile name:

    export AWS_PROFILE=your-admin-profile
    ../check-identity.sh

**Expect:** `OK: right account, not root`, with the administrator's name. Then:

    terraform -chdir=60-feedback init && terraform -chdir=60-feedback apply

**Expect:** `23 to add, 0 to change, 0 to destroy`. Both addresses show as `(sensitive value)`, and the two
SSM SecureStrings show no value at all. **Stop if** the address appears anywhere, if the numbers differ, or if it
says the configuration set `civic-tracker-forward` was not found ("Turn on email" is not done).
Close this terminal afterwards, so later steps do not run as administrator.

AWS emails the alert address "AWS Notification - Subscription Confirmation". **Click the link**, or the alarms
reach nobody. Check (as the everyday login): the command below must not print `PendingConfirmation`:

    aws sns list-subscriptions --region ap-south-1 --query "Subscriptions[?contains(TopicArn,'civic-tracker-feedback-alarms')].SubscriptionArn" --output text

**2. Check that the API refuses direct requests.** In a new terminal set up as in "Set up" (the everyday login):

    curl -s -o /dev/null -w '%{http_code}\n' -X POST "https://$(terraform -chdir=60-feedback output -raw api_domain)/api/feedback"

**Expect:** `403`. **Stop if** it is anything else, and ask for a review.

**3. Route `/api/*` to it.** `enable_feedback_api` in `30-site/variables.tf` defaults to `true` (it was turned on on
31 December 2026; to rebuild from scratch, apply 60-feedback before 30-site). The everyday login must be able to read the two parameters 30-site uses, and no others (not the IP salt). If it lacks
the right, an administrator adds this inline policy to it, with the account number filled in:

    {"Version": "2012-10-17", "Statement": [{"Effect": "Allow", "Action": "ssm:GetParameter", "Resource": [
      "arn:aws:ssm:ap-south-1:ACCOUNT-ID:parameter/civic-tracker/feedback/api-domain",
      "arn:aws:ssm:ap-south-1:ACCOUNT-ID:parameter/civic-tracker/feedback/origin-secret"]}]}

The origin secret uses the AWS managed key `aws/ssm`, whose key policy already allows decrypting through SSM.
Then:

    terraform -chdir=30-site apply

**Expect:** `0 to add, 1 to change, 0 to destroy`: the distribution gaining one origin and one `/api/*`
behaviour, which uses AWS's managed `Managed-AllViewerExceptHostHeader` policy (the Free plan allows no custom
origin request policy). If an earlier attempt created `civic-tracker-api`, the plan also destroys it: that is
expected. The secret header shows as `(sensitive value)`.
**Stop if** the plan changes the `*` behaviour, the S3 origin or anything else. **Stop if** AWS refuses the
origin request policy or the behaviour because of the Free plan: set the default back to `false`, apply, and ask
for a review. Do not move the distribution to a paid plan to fix it without deciding that first.
It can take several minutes. Commit the change.

**4. Test.** A message with no email address, as a script would send it:

    curl -s -X POST https://www.jaagodesh.org/api/feedback -H 'Origin: https://www.jaagodesh.org' -H 'Accept: application/json' --data-urlencode 'page=/' --data-urlencode 'kind=other' --data-urlencode 'message=Deployment test, please ignore' --data-urlencode 'lang=en' --data-urlencode 'website='; echo

**Expect:** `{"ok":true}`, and within a few minutes an email "Jaagodesh feedback: other (en)" in the owner's
mailbox. Run it again with `Origin: https://jaagodesh.org` (expect `{"ok":true}` again), then without the
`Origin` header. **Expect:** `{"ok":false,"error":"origin"}`.
Finally, open a page on the site, send the form without an email address, and check that the thank-you page
appears.

**5. Check that visitors can't choose their own rate-limit key.** CloudFront must overwrite any
`CloudFront-Viewer-Address` a visitor sends. Wait 10 minutes after step 4, then send six posts, each claiming a
different address:

    for i in 1 2 3 4 5 6; do curl -s -X POST https://www.jaagodesh.org/api/feedback -H 'Origin: https://www.jaagodesh.org' -H 'Accept: application/json' -H "CloudFront-Viewer-Address: 198.51.100.$i:443" --data-urlencode 'page=/' --data-urlencode 'kind=other' --data-urlencode "message=Rate limit test $i, please ignore" --data-urlencode 'lang=en' --data-urlencode 'website='; echo; done

**Expect:** `{"ok":true}` five times, then `{"ok":false,"error":"rate-limited"}`. **Stop if** the sixth is accepted:
the header is not being overwritten, and the per-visitor limit can be bypassed. Turn the API off (Undo step 1)
and ask for a review. Five test emails arrive; delete them and the five items.

If something fails:

    aws logs tail /aws/lambda/civic-tracker-feedback --region ap-south-1 --since 30m

The log shows only outcomes (`stored`, `rejected` with a reason, `limited`, `capped`, `trap`, `forbidden`,
`warning`, `failed`), never message text, addresses or IPs. `warning` with `no-viewer-address` means CloudFront
did not send the visitor's address, so everyone shares one rate-limit count: check that the `/api/*` behaviour in
30-site still uses `Managed-AllViewerExceptHostHeader`. `forbidden` after step 3 means the CloudFront header and the stored
secret differ: apply `30-site` again. `stored` with `"notified":false` means the message is saved but the email
failed: see "If forwarding stops later" under "Turn on email".

**Reading feedback.** The email is the everyday copy. Every message is also in the table, as the everyday login:

    aws dynamodb scan --region ap-south-1 --table-name civic-tracker-feedback --query 'Items[].[receivedAt.S,kind.S,page.S,message.S]' --output text

Messages can hold personal data. Don't paste them into issues or pull requests. To delete one at someone's
request, by its ID from the email:

    aws dynamodb delete-item --region ap-south-1 --table-name civic-tracker-feedback --key '{"id":{"S":"PUT-THE-ID-HERE"}}'

**Finding everything one person sent**, for example when they ask for it to be deleted. Replace the address,
typed exactly as they gave it (the match is exact, including upper and lower case):

    aws dynamodb scan --region ap-south-1 --table-name civic-tracker-feedback --filter-expression 'email = :e' --expression-attribute-values '{":e":{"S":"person@example.org"}}' --query 'Items[].[id.S,receivedAt.S]' --output text

Delete each ID it prints with the `delete-item` command above, then run the scan again. **Expect:** no output.
Messages sent without an email address can't be found this way; ask the person for the page and date.

Point-in-time recovery keeps deleted items restorable for up to 35 days, after which they are gone. **The
mailbox copies are outside the table**, so the table's 2-year expiry doesn't remove them: delete the matching
notification emails in the owner's mailbox too, and in its trash.

**Alarms.** Three alarms email the alert address:

- `civic-tracker-feedback-notifications-paused`: today passed `notify_daily_limit`. Read the rest in the table.
- `civic-tracker-feedback-daily-cap-reached`: today passed `daily_limit`; visitors see the error page until 00:00 UTC.
- `civic-tracker-feedback-direct-requests`: many requests skipped CloudFront (`forbidden` in the log). They are
  refused, but they use up the API's throttle, so real visitors may get errors. If it continues, change the
  secrets (below) and ask for a review.

For a flood, look at the `kind` and `lang` in the log to see whether it is one sender, and lower the limits in a
reviewed commit if needed.

**Change the secrets** (the IP salt and the CloudFront header), for example after a leak: raise the default of
`secrets_version` in `60-feedback/variables.tf` by one, apply `60-feedback` as administrator (expect
`0 to add, 3 to change, 0 to destroy`), then straight away apply `30-site` as the everyday login (expect
`0 to add, 1 to change, 0 to destroy`). Between the two applies the form answers with the error page.

**What needs IAM.** One role, `civic-tracker-feedback`, with one inline policy. It may add items to the feedback
table (not read, change or delete them), update counts in the limits table, read its two SSM parameters, write
its own logs, and send email only from `contact@jaagodesh.org` to the confirmed mailbox, through the
configuration set from `50-email`. Creating or changing the function also passes that role to Lambda
(`iam:PassRole`). As with `50-email`, plan and apply the whole stack as administrator. The SNS topic, its
subscription, the log filters and the alarms need no IAM.

**Undo**, in this order:

1. As the everyday login: set `enable_feedback_api` back to `false` and apply `30-site`. Expect
   `0 to add, 1 to change, 0 to destroy`. The form now shows the error page, so remove it from the site too.
2. If the messages should be kept, export them first with the `scan` command above (without `--query`), into a
   file outside the repo.
3. The feedback table is protected from deletion. As administrator, turn that off, then destroy the stack:

       aws dynamodb update-table --region ap-south-1 --table-name civic-tracker-feedback --no-deletion-protection-enabled

       terraform -chdir=60-feedback destroy

   Expect `23 to destroy`. This deletes every stored message, the two secrets, the logs and the alarms.
   The notification emails in the mailbox stay: delete them by hand if they are no longer needed.

### 4. Deploying from GitHub

A push to `main` builds and checks the site. It publishes only when the repository
variable `DEPLOY_ENABLED` is `true` **and** a person approves the run. Keep this order,
because GitHub creates a missing environment without any protection.

1. GitHub → Settings → Environments → New environment, named `production`.
   - Required reviewers: the owner. Leave "Prevent self-review" off while one person maintains the repo.
   - Turn off "Allow administrators to bypass configured protection rules".
   - Deployment branches and tags: selected branches, `main` only.
2. Create the role. This needs an IAM administrator login that is **not** root. Use a separate terminal,
   do the set-up above, then switch to that login. Replace the profile name:

       export AWS_PROFILE=your-admin-profile
       ../check-identity.sh

   **Expect:** `OK: right account, not root`, ending in your administrator's name, not the everyday one.
   **Stop if** not. Close this terminal after this step, so later steps do not run as administrator.

   See whether the account already trusts GitHub:

       aws iam list-open-id-connect-providers

   **Stop if** the list contains `token.actions.githubusercontent.com`. Run
   `terraform -chdir=40-github-oidc init`, then import it with
   `terraform -chdir=40-github-oidc import aws_iam_openid_connect_provider.github ARN`, using the ARN shown,
   and note that it existed before: it changes the undo below.

       terraform -chdir=40-github-oidc init && terraform -chdir=40-github-oidc apply

   **Expect:** `3 to add, 0 to change, 0 to destroy`.
   If you imported the provider, expect `2 to add, 1 to change` instead, and the change may only add tags.
   **Stop if** it alters `client_id_list` or `thumbprint_list`: other roles may depend on them.
3. In the `production` **environment**, not the repository, add:
   - Secret `AWS_ROLE_ARN`: the `deploy_role_arn` output. It contains the account ID, and logs here are public.
   - Variables `AWS_REGION` (`ap-south-1`), `S3_BUCKET` and `CLOUDFRONT_DISTRIBUTION_ID` (outputs of `30-site`).
4. When ready to publish, add the **repository** variable `DEPLOY_ENABLED` = `true`.

The role can list, write and delete files in the site bucket and clear this distribution's
cache, nothing else. Only the `production` environment on this repository's `main` branch can use it.

After each successful deploy, a separate `indexnow` job sends the URLs in the built `sitemap.xml` to
IndexNow, which passes them to Bing and other search engines. It has no AWS access. It skips with a notice
until `https://www.jaagodesh.org/d77ba2dcbae6d8844a852619b7377579.txt` is live and the build has a sitemap.
If the ping fails, the job shows a warning, but the deploy still counts as done. The key is public by design.

**If the deploy says `Not authorized to perform sts:AssumeRoleWithWebIdentity`,** the name GitHub
sends does not match the role. This shows what GitHub sent:

    aws cloudtrail lookup-events --region ap-south-1 --lookup-attributes AttributeKey=EventName,AttributeValue=AssumeRoleWithWebIdentity --max-results 5 --query 'Events[].CloudTrailEvent' --output text | grep -oE 'repo:[^"]+'

Compare it with `github_subject` in `40-github-oidc/main.tf`:

- **It differs, but names this repository and ends in `:environment:production`:** copy the exact text into
  `github_subject` and apply.
- **It is already the same:** stop and ask for a review. One of the other conditions is refusing the
  deploy, and that may be correct.
- **It names anything else:** stop and find out why.

Never remove a condition, and never use `*` or `StringLike`. A loose match can let other repositories or
branches deploy.

**Stop deploys at once:** delete `DEPLOY_ENABLED`. **Undo a bad deploy:** revert the commit and
approve the new run.

**Remove GitHub's access** (as the administrator): `terraform -chdir=40-github-oidc destroy`. Expect 3 to destroy.
If the GitHub provider existed before and you imported it, other roles may use it, and `destroy` would
break them. First make Terraform forget it, then expect 2 to destroy:

    terraform -chdir=40-github-oidc state rm aws_iam_openid_connect_provider.github

### Search engines (after step 3c)

**What it does:** proves to Google Search Console that you own the domain, then lists the sitemap
there and in Bing Webmaster Tools. Google checks a TXT record on the bare domain. Bing copies the
verified site from Search Console, so it needs no DNS record.

1. Search Console → Add property → **Domain** → `jaagodesh.org`. Copy the TXT value it shows. It starts
   with `google-site-verification=`.
2. In `20-dns/variables.tf`, in the `default` of `mail`, add the value as one line:

       apex_txt = ["google-site-verification=VALUE"]

   Do not put it in `spf`. The SPF value and these values share one TXT record set, and Terraform writes both.
   Then, with the everyday login (set-up above):

       terraform -chdir=20-dns apply

   **Expect:** `0 to add, 1 to change, 0 to destroy`, a change to the TXT record on the bare domain.
   The `v=spf1` value must stay in it. **Stop if** the plan removes the SPF value or shows any other change.
   Commit the change. The value is public once it is in DNS.
3. Check, then press **Verify** in Search Console. DNS can take up to an hour:

       dig +short TXT jaagodesh.org

   **Expect:** the `v=spf1` value and the `google-site-verification=` value.
4. Search Console → Sitemaps → add `https://www.jaagodesh.org/sitemap.xml` → Submit.
5. Bing Webmaster Tools → Add a site → **Import from Google Search Console**. Choose `jaagodesh.org`.
   Then go to Sitemaps and check that `https://www.jaagodesh.org/sitemap.xml` is listed. If it is not, submit it there.

**Stop if** either tool cannot read the sitemap. It must load at that address first.
**Undo:** remove the value from `apex_txt` and apply. Expect `0 to add, 1 to change, 0 to destroy`.
Search Console then loses verification after a while.

### Protecting `main`

`.github/CODEOWNERS` names the owner for the files that decide what is published and who can
deploy. On its own it only asks for a review. GitHub → Settings → Rules → Rulesets → New branch ruleset for `main`:

- Require a pull request before merging, and require the `build` status check to pass.
- Block force pushes and restrict deletions.
- Leave the bypass list empty.

**With one maintainer, do not also require approvals.** GitHub does not let people approve their own
pull requests, so every one would be stuck. The ruleset then guarantees that changes are visible and
checked, not that a second person agreed. The real stop is the approval on the `production` environment.

Turn on "Require review from Code Owners" (with 1 approval) once pull requests come from someone else: a
second maintainer, or a separate GitHub account for the agents that has write but not admin access.

### Withdrawing a published release

For personal data or a legal request. A new deploy is not enough: it never deletes from `downloads/`, and the bucket keeps
old versions of every file. These deletions are permanent, so a person runs them.

1. Reject any deploy waiting for approval. Remove the release from the repo so a build no longer makes
   its pages and downloads, then approve the deploy of that change. **Stop if** the `deploy` job does not finish
   with a green tick: the steps below would then delete the wrong versions.
2. Remove GitHub's copies. Each `main` build keeps the whole site for 7 days as a `site` artifact that
   anyone signed in to GitHub can download. GitHub → Actions → open each run on `main` from the last 7 days that
   contained the release → Artifacts → delete `site` (or delete the run). The old commits also show the
   data until the repo's history is rewritten and GitHub Support clears cached copies.
3. List every stored version of the release's downloads. Replace the release ID:

       RELEASE=put-the-release-id-here
       aws s3api list-object-versions --bucket civic-tracker --prefix "downloads/$RELEASE/" --output json --query '{Objects: [Versions,DeleteMarkers][][].{Key:Key,VersionId:VersionId} | [:1000]}' > /tmp/withdraw.json

   **Stop if** any file in `/tmp/withdraw.json` is not under that release. Then delete them:

       aws s3api delete-objects --bucket civic-tracker --delete file:///tmp/withdraw.json --query 'Errors'

   **Expect:** `null`.
4. Pages also showed the data. List all superseded versions of every file. This removes the
   ability to restore older pages:

       aws s3api list-object-versions --bucket civic-tracker --output json --query '{Objects: [Versions[?IsLatest==`false`],DeleteMarkers][][].{Key:Key,VersionId:VersionId} | [:1000]}' > /tmp/withdraw.json

   Run the delete command from step 3 again. Repeat both until the list is empty (`"Objects": []`).
5. Clear CloudFront's copies, using the `distribution_id` output of `30-site`:

       aws cloudfront create-invalidation --distribution-id "$(terraform -chdir=30-site output -raw distribution_id)" --paths '/*'

6. Check an old download address and an old page that showed the data. Replace both paths:

       SITE="https://$(terraform -chdir=30-site output -raw distribution_domain)"
       for p in /downloads/OLD-RELEASE/budget.csv /bengaluru/project/OLD-ID/; do curl -s -o /dev/null -w '%{http_code}\n' "$SITE$p"; done

   **Expect:** `404` twice (`403` before step 3b). If the page still exists in the new release, open it and
   confirm the withdrawn figures are gone. Browsers drop their copy within five minutes,
   because downloads are cached no longer than pages. Copies people saved cannot be recalled.

### Later

- [ ] **One week after turning on email**, if SPF, DKIM and DMARC passed throughout: in `20-dns/variables.tf`,
      delete the line `dmarc_policy = "quarantine"` from the `default` of `mail` (the policy then becomes `reject`), and apply.
      Expect `0 to add, 1 to change, 0 to destroy`.
- [ ] **Four weeks after step 3c**, if HTTPS has worked throughout: raise `HSTS` from one day to a year
      (`max-age=31536000`) in both `infra/cloudfront-viewer-request.js` and `infra/cloudfront-viewer-response.js`.
- [ ] Optional, after step 3c: CloudFront console → the distribution → Manage plan → attach the hosted
      zone. The Free plan then covers its $0.50 a month.

### Limits of the CloudFront Free plan

The distribution is on CloudFront's Free flat-rate plan ($0, including the WAF). The plan
does not allow custom response headers policies or removing the WAF, and allows five cache
behaviours. That is why security headers come from a CloudFront Function. The function does
not run on error responses.

The Free plan also has **no access logs**. The CloudFront feature table and the pricing page list
standard logging only for Pro and above. So there are no visitor logs, and the site stores no visitor IP
addresses. Visitor analytics need a plan change first. Decide that before adding a logs bucket.

Two accepted limits:

- The 404 page has no security headers. It has no script and takes no user input, so there is little to protect.
- The `*.cloudfront.net` address still accepts TLS 1.0. CloudFront allows a higher minimum only with a custom
  certificate, so jaagodesh.org gets TLS 1.2 in step 3c.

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
| Infrastructure as code | Terraform, state in S3 with locking | Already in place from stage 1: `infra/terraform/` |

## Cost and safety notes

- The AWS Budgets alert ($20/month by default, `00-guardrail`) comes before anything else.
- Stage 1 has no servers and no database, so there is nothing to patch and no personal data stored.
- Stage 2's main fixed cost is RDS; a small instance is enough for the MVP.
