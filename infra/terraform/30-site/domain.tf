# Stage 3c, off by default. Nothing here is created until enable_custom_domain is true.

data "aws_route53_zone" "site" {
  count = var.enable_custom_domain ? 1 : 0

  name = var.domain_name
}

# Matches only an issued certificate, so a plan fails straight away if the
# nameserver switch has not finished, instead of waiting.
data "aws_acm_certificate" "site" {
  count  = var.enable_custom_domain ? 1 : 0
  region = "us-east-1"

  domain      = var.domain_name
  statuses    = ["ISSUED"]
  most_recent = true
}

resource "aws_route53_record" "site" {
  for_each = {
    for pair in setproduct(local.domain_names, ["A", "AAAA"]) : join(" ", pair) => { name = pair[0], type = pair[1] }
  }

  zone_id = data.aws_route53_zone.site[0].zone_id
  name    = each.value.name
  type    = each.value.type

  alias {
    name                   = aws_cloudfront_distribution.site.domain_name
    zone_id                = aws_cloudfront_distribution.site.hosted_zone_id
    evaluate_target_health = false
  }
}
