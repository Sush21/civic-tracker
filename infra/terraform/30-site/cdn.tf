# Security and Performance Efficiency (INF-2, INF-7).
#
# The distribution is on CloudFront's Free flat-rate plan, which constrains this file:
#  - the WAF web ACL must stay attached;
#  - custom response headers policies and custom cache policies are not allowed;
#  - at most five cache behaviours (three with /api/*).
# The /api/* behaviour uses the managed CachingDisabled policy and a custom origin
# request policy (api.tf). The plan's feature table does not list origin request
# policies as excluded; if AWS refuses one, see "Turn on feedback" in docs/DEPLOY.md.

# Created by the CloudFront console. Looked up, not managed here.
data "aws_wafv2_web_acl" "site" {
  region = "us-east-1"

  name  = "CreatedByCloudFront-32b5cafa"
  scope = "CLOUDFRONT"
}

data "aws_cloudfront_cache_policy" "optimized" {
  name = "Managed-CachingOptimized"
}

resource "aws_cloudfront_origin_access_control" "site" {
  name                              = "oac-civic-tracker.s3.ap-south-1.amazonaws.com-mwzzxv9f0wp"
  description                       = "Created by CloudFront"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

resource "aws_cloudfront_function" "viewer_request" {
  name    = "index_redirector"
  runtime = "cloudfront-js-2.0"
  code    = var.enable_hardening ? file("${local.edge_code}/cloudfront-viewer-request.js") : local.original_function
}

resource "aws_cloudfront_function" "viewer_response" {
  count = var.enable_hardening ? 1 : 0

  name    = "civic-tracker-security-headers"
  comment = "Security headers for the public site"
  runtime = "cloudfront-js-2.0"
  code    = file("${local.edge_code}/cloudfront-viewer-response.js")

  # Makes the undo safe. CloudFront refuses to delete a function that is still attached.
  # By default Terraform deletes it before updating the distribution; with this set it
  # detaches the function first and deletes it second.
  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_cloudfront_distribution" "site" {
  enabled         = true
  is_ipv6_enabled = true
  http_version    = "http2"
  price_class     = "PriceClass_All"
  web_acl_id      = data.aws_wafv2_web_acl.site.arn
  aliases         = local.domain_names

  origin {
    origin_id                = local.origin_id
    domain_name              = aws_s3_bucket.site.bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.site.id
  }

  # The feedback API (api.tf, 60-feedback). The header proves a request came through
  # CloudFront; the function refuses any request without it.
  dynamic "origin" {
    for_each = var.enable_feedback_api ? [1] : []

    content {
      origin_id   = local.api_origin_id
      domain_name = data.aws_ssm_parameter.api_domain[0].value

      custom_origin_config {
        http_port              = 80
        https_port             = 443
        origin_protocol_policy = "https-only"
        origin_ssl_protocols   = ["TLSv1.2"]
      }

      custom_header {
        name  = "x-origin-verify"
        value = data.aws_ssm_parameter.api_origin_secret[0].value
      }
    }
  }

  # Never used: the "*" behaviour below matches every path first. The console put the
  # function there, not here. Both are kept as found.
  default_cache_behavior {
    target_origin_id       = local.origin_id
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    compress               = true
    cache_policy_id        = data.aws_cloudfront_cache_policy.optimized.id
  }

  # Must come before "*", which matches every path. Never cached. No viewer-request
  # function: it would rewrite /api/feedback to /api/feedback/index.html. The
  # security-headers function still runs on the replies.
  dynamic "ordered_cache_behavior" {
    for_each = var.enable_feedback_api ? [1] : []

    content {
      path_pattern             = "/api/*"
      target_origin_id         = local.api_origin_id
      viewer_protocol_policy   = "https-only"
      allowed_methods          = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
      cached_methods           = ["GET", "HEAD"]
      compress                 = false
      cache_policy_id          = data.aws_cloudfront_cache_policy.disabled.id
      origin_request_policy_id = aws_cloudfront_origin_request_policy.api[0].id

      dynamic "function_association" {
        for_each = aws_cloudfront_function.viewer_response

        content {
          event_type   = "viewer-response"
          function_arn = function_association.value.arn
        }
      }
    }
  }

  ordered_cache_behavior {
    path_pattern           = "*"
    target_origin_id       = local.origin_id
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    compress               = true
    cache_policy_id        = data.aws_cloudfront_cache_policy.optimized.id

    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.viewer_request.arn
    }

    dynamic "function_association" {
      for_each = aws_cloudfront_function.viewer_response

      content {
        event_type   = "viewer-response"
        function_arn = function_association.value.arn
      }
    }
  }

  # A private bucket answers 403 for a missing file, so both codes mean "not found".
  # A request the WAF blocks is also a 403 and will show the same page.
  dynamic "custom_error_response" {
    for_each = var.enable_hardening ? [403, 404] : []

    content {
      error_code            = custom_error_response.value
      response_code         = 404
      response_page_path    = "/404.html"
      error_caching_min_ttl = 10
    }
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  # The *.cloudfront.net certificate always allows TLSv1; CloudFront only honours a
  # higher minimum with a custom certificate.
  viewer_certificate {
    cloudfront_default_certificate = var.enable_custom_domain ? null : true
    acm_certificate_arn            = one(data.aws_acm_certificate.site[*].arn)
    ssl_support_method             = var.enable_custom_domain ? "sni-only" : null
    minimum_protocol_version       = var.enable_custom_domain ? "TLSv1.2_2021" : "TLSv1"
  }

  tags = {
    Name = "civic-tracker"
  }

  lifecycle {
    prevent_destroy = true
  }
}
