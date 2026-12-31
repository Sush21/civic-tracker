# Security (ASVS 5.0 V13.3.1): two secrets, generated here and kept in SSM Parameter Store
# as SecureStrings. They are passed as write-only values, so neither is saved in this
# stack's state or shown in a plan. Nothing in the repo holds them.
#
#  - salt: hashed with each visitor's IP for the rate limit, so the raw IP is never stored
#    and the stored hash can't be reversed by trying every IPv4 address.
#  - origin secret: CloudFront adds it to every request it sends to the API (30-site reads
#    it from SSM). The function refuses requests without it, so nobody can bypass
#    CloudFront by calling the execute-api address directly.

locals {
  salt_parameter          = "/civic-tracker/feedback/ip-hash-salt"
  origin_secret_parameter = "/civic-tracker/feedback/origin-secret"
  api_domain_parameter    = "/civic-tracker/feedback/api-domain"
}

ephemeral "random_password" "salt" {
  length  = 48
  special = false
}

ephemeral "random_password" "origin_secret" {
  length  = 48
  special = false
}

resource "aws_ssm_parameter" "salt" {
  name             = local.salt_parameter
  description      = "Salt for hashing visitor IPs in the feedback rate limit"
  type             = "SecureString"
  value_wo         = ephemeral.random_password.salt.result
  value_wo_version = var.secrets_version
}

resource "aws_ssm_parameter" "origin_secret" {
  name             = local.origin_secret_parameter
  description      = "Header value CloudFront sends to the feedback API; the function refuses requests without it"
  type             = "SecureString"
  value_wo         = ephemeral.random_password.origin_secret.result
  value_wo_version = var.secrets_version
}

# Not secret. 30-site reads it to add the API as a CloudFront origin, so the two stacks
# share no state files.
resource "aws_ssm_parameter" "api_domain" {
  name        = local.api_domain_parameter
  description = "Host name of the feedback API, for the CloudFront origin in 30-site"
  type        = "String"
  value       = trimprefix(aws_apigatewayv2_api.feedback.api_endpoint, "https://")
}
