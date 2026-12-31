# Feedback API at /api/* (Security, Reliability). Off until enable_feedback_api is true.
# The API and its secrets live in 60-feedback; this file only routes to it.

locals {
  api_origin_id = "feedback-api"
}

# Both written by 60-feedback. The origin secret is copied into the distribution's
# origin settings, so it is in this stack's state, which is private and encrypted.
data "aws_ssm_parameter" "api_domain" {
  count = var.enable_feedback_api ? 1 : 0

  name = "/civic-tracker/feedback/api-domain"
}

data "aws_ssm_parameter" "api_origin_secret" {
  count = var.enable_feedback_api ? 1 : 0

  name            = "/civic-tracker/feedback/origin-secret"
  with_decryption = true
}

data "aws_cloudfront_cache_policy" "disabled" {
  name = "Managed-CachingDisabled"
}

# What reaches the API besides the body (CloudFront always forwards a POST body):
# Origin and Accept, which the contract needs; Content-Type, to check the form encoding;
# and CloudFront-Viewer-Address, which CloudFront sets to the visitor's IP and port for the
# rate limit. No cookies, no query strings, and not Host, which would break API Gateway.
resource "aws_cloudfront_origin_request_policy" "api" {
  count = var.enable_feedback_api ? 1 : 0

  name    = "civic-tracker-api"
  comment = "Feedback API: Origin, Accept, Content-Type and viewer address only"

  cookies_config {
    cookie_behavior = "none"
  }

  headers_config {
    header_behavior = "whitelist"

    headers {
      items = ["Origin", "Accept", "Content-Type", "CloudFront-Viewer-Address"]
    }
  }

  query_strings_config {
    query_string_behavior = "none"
  }
}
