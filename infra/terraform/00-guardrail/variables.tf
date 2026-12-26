variable "aws_account_id" {
  description = "AWS account this stack may run against. Set with TF_VAR_aws_account_id; kept out of this public repo."
  type        = string

  validation {
    condition     = can(regex("^[0-9]{12}$", var.aws_account_id))
    error_message = "Must be a 12-digit AWS account ID."
  }
}

variable "alert_email" {
  description = "Address that receives budget alerts. Set with TF_VAR_alert_email; never commit it, this repo is public."
  type        = string
  sensitive   = true

  validation {
    condition     = can(regex("^[^@[:space:]]+@[^@[:space:]]+\\.[^@[:space:]]+$", var.alert_email))
    error_message = "Must be an email address."
  }
}

variable "monthly_limit_usd" {
  description = "Monthly cost limit for the whole AWS account, in US dollars."
  type        = number
  default     = 20

  validation {
    condition     = var.monthly_limit_usd > 0
    error_message = "Must be greater than zero."
  }
}
