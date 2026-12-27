# Stage 2 (Security, Reliability): DNS zone and certificate. Email records are in mail.tf.
#
# There is deliberately no aws_acm_certificate_validation resource. The certificate
# cannot be issued until a person switches the nameservers at the registrar, and that
# resource would make apply wait for it. See "Switch the nameservers" in docs/DEPLOY.md.

resource "aws_route53_zone" "main" {
  name    = var.domain_name
  comment = "Civic Spending Tracker public site"

  # Recreating the zone changes its nameservers and takes the domain offline.
  lifecycle {
    prevent_destroy = true
  }
}

# CloudFront only reads certificates from us-east-1. A certificate holds no resident
# data, so this does not affect INF-9.
resource "aws_acm_certificate" "site" {
  region = "us-east-1"

  domain_name               = var.domain_name
  subject_alternative_names = ["www.${var.domain_name}"]
  validation_method         = "DNS"

  lifecycle {
    create_before_destroy = true
  }

  # The CAA record must exist before ACM checks it.
  depends_on = [aws_route53_record.caa]
}

resource "aws_route53_record" "certificate_validation" {
  for_each = {
    for option in aws_acm_certificate.site.domain_validation_options : option.domain_name => option
  }

  zone_id = aws_route53_zone.main.zone_id
  name    = each.value.resource_record_name
  type    = each.value.resource_record_type
  ttl     = 300
  records = [each.value.resource_record_value]
}

# Only Amazon may issue certificates for this domain; nobody may issue wildcards.
resource "aws_route53_record" "caa" {
  zone_id = aws_route53_zone.main.zone_id
  name    = var.domain_name
  type    = "CAA"
  ttl     = 3600
  records = [
    "0 issue \"amazon.com\"",
    "0 issuewild \";\"",
  ]
}
