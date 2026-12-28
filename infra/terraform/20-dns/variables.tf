variable "aws_account_id" {
  description = "AWS account this stack may run against. Set with TF_VAR_aws_account_id; kept out of this public repo."
  type        = string

  validation {
    condition     = can(regex("^[0-9]{12}$", var.aws_account_id))
    error_message = "Must be a 12-digit AWS account ID."
  }
}

variable "domain_name" {
  description = "Apex domain of the public site."
  type        = string
  default     = "jaagodesh.org"
}

# Public DNS data, so the values belong in this repo. Copy them from the mail provider's
# setup screen; see "Turn on email" in docs/DEPLOY.md.
variable "mail" {
  description = "Email setup. The default, {}, means the domain has no email."
  type = object({
    # "priority server", for example "10 mx.example.com".
    mx = optional(list(string), ["0 ."])

    # The whole SPF value. A domain may have only one.
    spf = optional(string, "v=spf1 -all")

    # Verification values for the bare domain.
    apex_txt = optional(list(string), [])

    # Keyed by selector: the part of the name before "._domainkey".
    dkim = optional(map(object({ type = string, value = string })), {})

    # Anything else the provider asks for. Names are without the domain, for example "bounce".
    other_records = optional(list(object({ name = string, type = string, values = list(string) })), [])

    # What receivers do with mail that fails the checks: quarantine (spam folder) or reject.
    dmarc_policy = optional(string, "reject")

    # Create an Amazon SES identity for the domain, with its three DKIM records (Easy DKIM).
    ses = optional(bool, false)
  })

  # Amazon SES in ap-south-1, chosen 2026-12-26: mail to contact@ is forwarded by 50-email.
  # Set to {} for no email. Start at quarantine; "Later" in docs/DEPLOY.md moves it to reject.
  default = {
    mx           = ["10 inbound-smtp.ap-south-1.amazonaws.com"]
    spf          = "v=spf1 include:amazonses.com -all"
    ses          = true
    dmarc_policy = "quarantine"
    # Search engine ownership proofs. Public by design, and safe to keep.
    apex_txt = ["google-site-verification=jusQ8tU5wnuSQiyClCtKL1tY5b6s-d0dpU5VocFBMfI"]
  }
  nullable = false

  validation {
    condition     = length(var.mail.mx) > 0 && alltrue([for record in var.mail.mx : can(regex("^[0-9]+ [^ ]+$", record))])
    error_message = "Each mx value must look like \"10 mx.example.com\"."
  }

  validation {
    condition     = length(var.mail.mx) == 1 || !contains(var.mail.mx, "0 .")
    error_message = "Remove \"0 .\" (no email) from mx when adding real servers."
  }

  # "all" ends an SPF check, so an earlier one such as "+all" would let anyone send.
  validation {
    condition = (
      can(regex("^v=spf1 (.* )?[~-]all$", var.mail.spf)) &&
      length([for term in split(" ", lower(var.mail.spf)) : term if can(regex("^[+?~-]?all$", term))]) == 1 &&
      alltrue([for value in var.mail.apex_txt : !startswith(lower(value), "v=spf1")])
    )
    error_message = "Put exactly one SPF value, in spf, with a single \"all\" at the end: ~all or -all. Merge several into one."
  }

  validation {
    condition     = (var.mail.mx == tolist(["0 ."])) == (var.mail.spf == "v=spf1 -all")
    error_message = "No email means mx = [\"0 .\"] with spf = \"v=spf1 -all\". With real mx servers, set the provider's spf too."
  }

  validation {
    condition     = var.mail.mx == tolist(["0 ."]) || length(var.mail.dkim) > 0 || var.mail.ses
    error_message = "With real mx servers, set dkim (or ses) too. Without it, receivers may reject this domain's mail."
  }

  validation {
    condition = alltrue([
      for selector, record in var.mail.dkim :
      contains(["TXT", "CNAME"], record.type) && can(regex("^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$", selector))
    ])
    error_message = "Each dkim entry needs a selector (the name before ._domainkey) and type TXT or CNAME."
  }

  # A wildcard would answer for every unused name. A second DMARC or DKIM record here could
  # weaken or silently replace the ones above.
  validation {
    condition = alltrue([
      for record in var.mail.other_records :
      contains(["TXT", "CNAME", "MX"], record.type) &&
      !contains(["", "@", "www"], lower(record.name)) &&
      !can(regex("[*]|[.]$|(^|[.])(_dmarc|_domainkey)([.]|$)", lower(record.name)))
    ])
    error_message = "other_records takes TXT, CNAME or MX, with a plain name below the domain: no *, _dmarc or _domainkey. Use mx, spf, apex_txt or dkim for those."
  }

  # Terraform adds the quotes itself. A pasted one would split or corrupt the value.
  validation {
    condition = !strcontains(join("", concat(
      [var.mail.spf],
      var.mail.apex_txt,
      [for record in var.mail.dkim : record.value],
      flatten([for record in var.mail.other_records : record.values]),
    )), "\"")
    error_message = "Paste values without quotation marks inside them."
  }

  validation {
    condition = (
      var.mail.dmarc_policy == "reject" ||
      (var.mail.dmarc_policy == "quarantine" && var.mail.mx != tolist(["0 ."]))
    )
    error_message = "dmarc_policy must be reject, or quarantine while testing real mx servers."
  }
}
