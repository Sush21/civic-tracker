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

# What reaches the API besides the body (CloudFront always forwards a POST body). The Free
# flat-rate plan does not allow custom origin request policies, so this uses the managed
# policy AWS provides for API Gateway origins: every viewer header except Host (which would
# break API Gateway), plus CloudFront's viewer-location headers, including
# CloudFront-Viewer-Address for the rate limit. It also forwards cookies and query strings;
# the site sets no cookies and the function ignores both. CloudFront replaces a viewer's
# x-origin-verify header with the origin's own value, and DEPLOY.md step 5 checks that a
# forged CloudFront-Viewer-Address does not reach the function.
data "aws_cloudfront_origin_request_policy" "api" {
  count = var.enable_feedback_api ? 1 : 0

  name = "Managed-AllViewerExceptHostHeader"
}
