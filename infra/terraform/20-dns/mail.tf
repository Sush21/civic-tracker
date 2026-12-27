# Email records. With var.mail left at its default, the domain says it sends and
# receives no email, which stops others from sending mail that appears to come from it.
# Nothing here touches the zone or the certificate.

locals {
  mail_enabled = var.mail.mx != tolist(["0 ."])

  # Strict alignment is safe only while there is no mail. Mail services often bounce through
  # a subdomain (Amazon SES always does), which strict SPF alignment rejects. Relaxed
  # alignment accepts our own subdomains and nobody else's.
  dmarc_alignment = local.mail_enabled ? "adkim=r; aspf=r" : "adkim=s; aspf=s"

  mail_records = merge(
    { for selector, record in var.mail.dkim : "${selector}._domainkey ${record.type}" => {
      name   = "${selector}._domainkey"
      type   = record.type
      values = [record.value]
    } },
    { for record in var.mail.other_records : "${record.name} ${record.type}" => record },
  )
}

resource "aws_route53_record" "mx" {
  zone_id = aws_route53_zone.main.zone_id
  name    = var.domain_name
  type    = "MX"
  ttl     = 3600
  records = var.mail.mx
}

# Route 53 allows one TXT record set per name, so SPF and every verification value for
# the bare domain share this one.
resource "aws_route53_record" "apex_txt" {
  zone_id = aws_route53_zone.main.zone_id
  name    = var.domain_name
  type    = "TXT"
  ttl     = 3600
  records = concat([var.mail.spf], var.mail.apex_txt)
}

resource "aws_route53_record" "dmarc" {
  zone_id = aws_route53_zone.main.zone_id
  name    = "_dmarc.${var.domain_name}"
  type    = "TXT"
  ttl     = 3600
  records = ["v=DMARC1; p=${var.mail.dmarc_policy}; sp=reject; ${local.dmarc_alignment}"]
}

resource "aws_route53_record" "mail" {
  for_each = local.mail_records

  zone_id = aws_route53_zone.main.zone_id
  name    = "${each.value.name}.${var.domain_name}"
  type    = each.value.type
  ttl     = 3600

  # A TXT string holds at most 255 characters, so longer values (DKIM keys) are split.
  records = [
    for value in each.value.values :
    each.value.type == "TXT" ? join("\"\"", regexall(".{1,255}", value)) : value
  ]
}

# Amazon SES verifies the domain and signs its mail through these three records. Verification
# starts once the nameservers point here (step 2b), and SES gives up after 72 hours.
resource "aws_sesv2_email_identity" "domain" {
  count = var.mail.ses ? 1 : 0

  email_identity = var.domain_name

  dkim_signing_attributes {
    next_signing_key_length = "RSA_2048_BIT"
  }
}

resource "aws_route53_record" "ses_dkim" {
  # Easy DKIM always issues three tokens.
  count = var.mail.ses ? 3 : 0

  zone_id = aws_route53_zone.main.zone_id
  name    = "${aws_sesv2_email_identity.domain[0].dkim_signing_attributes[0].tokens[count.index]}._domainkey.${var.domain_name}"
  type    = "CNAME"
  ttl     = 3600
  records = ["${aws_sesv2_email_identity.domain[0].dkim_signing_attributes[0].tokens[count.index]}.dkim.amazonses.com"]
}
