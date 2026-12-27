output "name_servers" {
  description = "Set these four at the registrar in the manual nameserver switch."
  value       = aws_route53_zone.main.name_servers
}

output "first_name_server" {
  description = "One of the four, for checking the new zone before the switch."
  value       = aws_route53_zone.main.name_servers[0]
}

output "switch_command" {
  description = "The exact command for the manual nameserver switch."
  value       = "aws route53domains update-domain-nameservers --region us-east-1 --domain-name ${var.domain_name} --nameservers ${join(" ", formatlist("Name=%s", aws_route53_zone.main.name_servers))}"
}

output "zone_id" {
  description = "Hosted zone ID."
  value       = aws_route53_zone.main.zone_id
}

output "certificate_arn" {
  description = "Certificate ARN. It stays PENDING_VALIDATION until the nameservers are switched."
  value       = aws_acm_certificate.site.arn
}

output "ses_identity_arn" {
  description = "SES identity for the domain, used by 50-email. Empty when mail.ses is false."
  value       = one(aws_sesv2_email_identity.domain[*].arn)
}
