variable "aws_account_id" {
  description = "AWS account this stack may run against. Set with TF_VAR_aws_account_id; kept out of this public repo."
  type        = string

  validation {
    condition     = can(regex("^[0-9]{12}$", var.aws_account_id))
    error_message = "Must be a 12-digit AWS account ID."
  }
}
