variable "aws_account_id" {
  description = "AWS account this stack may run against. Set with TF_VAR_aws_account_id; kept out of this public repo."
  type        = string

  validation {
    condition     = can(regex("^[0-9]{12}$", var.aws_account_id))
    error_message = "Must be a 12-digit AWS account ID."
  }
}

variable "forward_to" {
  description = "Owner's mailbox that receives each notification; the same address as 50-email. Set with TF_VAR_forward_to; never commit it, this repo is public."
  type        = string
  sensitive   = true

  validation {
    condition     = can(regex("^[^@[:space:]\"<>]+@[^@[:space:]\"<>]+\\.[^@[:space:]\"<>]+$", var.forward_to)) && !endswith(lower(var.forward_to), "@jaagodesh.org")
    error_message = "Must be an email address outside jaagodesh.org."
  }
}

variable "domain_name" {
  description = "Domain of the public site. Its SES identity comes from 20-dns."
  type        = string
  default     = "jaagodesh.org"
}

# The one list of origins (exact values of the browser's Origin header) that may post
# feedback. The function gets it as ALLOWED_ORIGINS and compares exactly.
variable "allowed_origins" {
  description = "Origins whose pages may post feedback: scheme and host, no path or trailing slash."
  type        = list(string)
  default     = ["https://jaagodesh.org", "https://www.jaagodesh.org"]

  validation {
    condition     = length(var.allowed_origins) > 0 && alltrue([for o in var.allowed_origins : can(regex("^https://[a-z0-9.-]+$", o))])
    error_message = "Each origin must be https://host, lower case, with no path, port or trailing slash."
  }
}

variable "mailbox" {
  description = "Sender of the notifications, without the domain."
  type        = string
  default     = "contact"
}

variable "configuration_set" {
  description = "SES configuration set from 50-email (suppression off), so one bounce cannot stop notifications."
  type        = string
  default     = "civic-tracker-forward"
}

# Stage throttling is a ceiling for the whole API, not the per-visitor limit (that is
# 5 per 10 minutes, enforced by the function in DynamoDB).
variable "throttle_rate_limit" {
  description = "Steady requests per second the API accepts across all visitors."
  type        = number
  default     = 2
}

variable "throttle_burst_limit" {
  description = "Requests the API accepts at once across all visitors."
  type        = number
  default     = 10
}

# Global daily limits (UTC day), for all visitors together. They protect the owner's
# mailbox, the SES sending quota shared with 50-email, and the cost.
variable "notify_daily_limit" {
  description = "Notification emails a day. Above it, messages are still stored, one 'notifications paused' email is sent, and no more until 00:00 UTC."
  type        = number
  default     = 50

  validation {
    condition     = var.notify_daily_limit >= 1 && floor(var.notify_daily_limit) == var.notify_daily_limit
    error_message = "Must be a whole number, at least 1."
  }
}

variable "daily_limit" {
  description = "Messages stored a day. Above it, the API answers 429 without storing."
  type        = number
  default     = 500

  validation {
    condition     = floor(var.daily_limit) == var.daily_limit && var.daily_limit > var.notify_daily_limit
    error_message = "Must be a whole number greater than notify_daily_limit."
  }
}

variable "reserved_concurrency" {
  description = "Most copies of the function running at once. -1 for no reservation, if the account's concurrency limit is too low (see DEPLOY.md)."
  type        = number
  default     = -1

  validation {
    condition     = var.reserved_concurrency == -1 || (var.reserved_concurrency >= 1 && floor(var.reserved_concurrency) == var.reserved_concurrency)
    error_message = "Must be -1 or a whole number, at least 1."
  }
}

variable "alert_email" {
  description = "Address for the feedback alarms; the same as 00-guardrail's budget alerts. Set with TF_VAR_alert_email; never commit it."
  type        = string
  sensitive   = true

  validation {
    condition     = can(regex("^[^@[:space:]]+@[^@[:space:]]+\\.[^@[:space:]]+$", var.alert_email))
    error_message = "Must be an email address."
  }
}

variable "forbidden_alarm_threshold" {
  description = "Requests without CloudFront's secret header in 5 minutes that raise an alarm (someone calling the execute-api address directly)."
  type        = number
  default     = 20
}

variable "secrets_version" {
  description = "Raise by one to replace the IP-hash salt and the CloudFront origin secret. Then apply 30-site, which copies the new origin secret to CloudFront."
  type        = number
  default     = 1
}
