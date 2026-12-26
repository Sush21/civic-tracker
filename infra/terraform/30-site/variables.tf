variable "aws_account_id" {
  description = "AWS account this stack may run against. Set with TF_VAR_aws_account_id; kept out of this public repo."
  type        = string

  validation {
    condition     = can(regex("^[0-9]{12}$", var.aws_account_id))
    error_message = "Must be a 12-digit AWS account ID."
  }
}

# Change these defaults in a reviewed commit, not with -var: a later plan that
# forgets the flag would otherwise propose turning the feature off.

variable "enable_hardening" {
  description = "Stage 3b: error page, security headers and the www redirect. Leave off for the first, import-only apply."
  type        = bool
  default     = false
}

variable "enable_custom_domain" {
  description = "Stage 3c: serve the site on the custom domain. Keep off until the owner has reviewed real data; the site still shows sample figures."
  type        = bool
  default     = false

  validation {
    condition     = !var.enable_custom_domain || var.enable_hardening
    error_message = "Turn on enable_hardening first."
  }
}

variable "domain_name" {
  description = "Apex domain of the public site. Also set in infra/cloudfront-viewer-request.js."
  type        = string
  default     = "jaagodesh.org"
}
