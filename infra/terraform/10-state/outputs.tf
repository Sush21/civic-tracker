output "state_bucket" {
  description = "Bucket that holds Terraform state."
  value       = aws_s3_bucket.state.id
}
