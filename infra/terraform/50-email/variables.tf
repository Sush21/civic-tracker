variable "aws_account_id" {
  description = "AWS account this stack may run against. Set with TF_VAR_aws_account_id; kept out of this public repo."
  type        = string

  validation {
    condition     = can(regex("^[0-9]{12}$", var.aws_account_id))
    error_message = "Must be a 12-digit AWS account ID."
  }
}

variable "forward_to" {
  description = "Personal mailbox that receives the forwarded mail. Set with TF_VAR_forward_to; never commit it, this repo is public."
  type        = string
  sensitive   = true

  validation {
    condition     = can(regex("^[^@[:space:]\"<>]+@[^@[:space:]\"<>]+\\.[^@[:space:]\"<>]+$", var.forward_to)) && !endswith(lower(var.forward_to), "@jaagodesh.org")
    error_message = "Must be an email address outside jaagodesh.org, or mail would loop."
  }
}

variable "domain_name" {
  description = "Domain that receives the mail. Its SES identity comes from 20-dns."
  type        = string
  default     = "jaagodesh.org"
}

variable "mailbox" {
  description = "The one address that is forwarded, without the domain."
  type        = string
  default     = "contact"
}
