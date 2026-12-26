output "distribution_id" {
  description = "Value for the CLOUDFRONT_DISTRIBUTION_ID environment variable in GitHub."
  value       = aws_cloudfront_distribution.site.id
}

output "distribution_domain" {
  description = "CloudFront address of the site."
  value       = aws_cloudfront_distribution.site.domain_name
}

output "bucket" {
  description = "Value for the S3_BUCKET environment variable in GitHub."
  value       = aws_s3_bucket.site.id
}
