output "api_domain" {
  description = "Execute-api host name; 30-site reads it from SSM. Direct requests to it get 403."
  value       = aws_ssm_parameter.api_domain.value
}

output "feedback_table" {
  description = "DynamoDB table that holds the submissions."
  value       = aws_dynamodb_table.feedback.name
}

output "function_log_group" {
  description = "Where the function logs outcomes (never message text, addresses or IPs)."
  value       = aws_cloudwatch_log_group.function.name
}
