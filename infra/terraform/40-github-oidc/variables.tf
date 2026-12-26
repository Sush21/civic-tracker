variable "aws_account_id" {
  description = "AWS account this stack may run against. Set with TF_VAR_aws_account_id; kept out of this public repo."
  type        = string

  validation {
    condition     = can(regex("^[0-9]{12}$", var.aws_account_id))
    error_message = "Must be a 12-digit AWS account ID."
  }
}

variable "site_bucket" {
  description = "Bucket the deploy job writes to."
  type        = string
  default     = "civic-tracker"
}

variable "distribution_id" {
  description = "Distribution the deploy job may invalidate."
  type        = string
  default     = "E16WPYYCNU51M9"
}
