output "mail_bucket" {
  description = "Where incoming mail is kept for 30 days."
  value       = aws_s3_bucket.mail.id
}

output "address" {
  description = "The forwarded address."
  value       = local.address
}
