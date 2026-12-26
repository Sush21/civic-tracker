output "deploy_role_arn" {
  description = "Value for the AWS_ROLE_ARN environment secret in GitHub."
  value       = aws_iam_role.deploy.arn
}
