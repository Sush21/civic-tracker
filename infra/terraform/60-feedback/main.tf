# Visitor feedback API: POST https://jaagodesh.org/api/feedback (Security, Reliability,
# Cost Optimization). CloudFront (30-site) sends /api/* to an API Gateway HTTP API here,
# which runs one small Lambda function. It stores each submission in DynamoDB in
# ap-south-1 (INF-9) and emails the owner through the SES setup in 50-email.
# The contract is in docs/plans/feedback-round-1.md.
#
# Needs an IAM administrator: this stack creates one role, and creating or changing the
# function passes that role to Lambda. Apply 50-email first: this stack sends through its
# configuration set and to the mailbox it confirmed.

locals {
  function_name  = "civic-tracker-feedback"
  from_address   = "${var.mailbox}@${var.domain_name}"
  domain_ses_arn = "arn:aws:ses:ap-south-1:${var.aws_account_id}:identity/${var.domain_name}"
  route_key      = "POST /api/feedback"
}

# Fails the plan early if 50-email has not been applied.
data "aws_sesv2_configuration_set" "notify" {
  configuration_set_name = var.configuration_set
}

# ---- Storage (INF-4: point-in-time recovery; INF-6: on-demand, costs nothing when idle)

# One item per submission. Personal data (a message, maybe an email address), so it
# expires after 2 years and is protected from accidental deletion.
resource "aws_dynamodb_table" "feedback" {
  name                        = "civic-tracker-feedback"
  billing_mode                = "PAY_PER_REQUEST"
  hash_key                    = "id"
  deletion_protection_enabled = true

  attribute {
    name = "id"
    type = "S"
  }

  ttl {
    attribute_name = "expiresAt"
    enabled        = true
  }

  point_in_time_recovery {
    enabled = true
  }

  server_side_encryption {
    enabled = false # false means DynamoDB's own key (encrypted at rest, no KMS charge)
  }
}

# Counts for the limits: one item per salted IP hash (IPv6 by /64) and 10-minute window,
# and one global#YYYY-MM-DD item per UTC day for all visitors together. The window is in
# the key, so the count is right even before DynamoDB deletes old items. Nothing here is
# worth restoring, so no point-in-time recovery.
resource "aws_dynamodb_table" "limits" {
  name         = "civic-tracker-feedback-limits"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "k"

  attribute {
    name = "k"
    type = "S"
  }

  ttl {
    attribute_name = "expiresAt"
    enabled        = true
  }

  point_in_time_recovery {
    enabled = false
  }
}

# ---- The function

resource "aws_cloudwatch_log_group" "function" {
  name              = "/aws/lambda/${local.function_name}"
  retention_in_days = 30
}

data "aws_iam_policy_document" "trust" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [var.aws_account_id]
    }
  }
}

# Least privilege (ASVS 5.0 V13.2.2, SEC-4): add items to its own table, count in its own
# limits table, read its two parameters, write its own logs, and email only from contact@
# to the owner. It cannot read, change or delete stored feedback.
data "aws_iam_policy_document" "function" {
  statement {
    sid       = "StoreFeedback"
    actions   = ["dynamodb:PutItem"]
    resources = [aws_dynamodb_table.feedback.arn]
  }

  statement {
    sid       = "CountVisits"
    actions   = ["dynamodb:UpdateItem"]
    resources = [aws_dynamodb_table.limits.arn]
  }

  # SecureStrings use the AWS managed key aws/ssm, whose key policy already lets
  # principals in this account decrypt through SSM. No KMS statement is needed.
  statement {
    sid       = "ReadSecrets"
    actions   = ["ssm:GetParameters"]
    resources = [aws_ssm_parameter.salt.arn, aws_ssm_parameter.origin_secret.arn]
  }

  statement {
    sid       = "WriteOwnLogs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.function.arn}:*"]
  }

  # While the account is in the SES sandbox, SES also checks the recipient's identity.
  statement {
    sid     = "NotifyOwner"
    actions = ["ses:SendEmail"]
    resources = [
      local.domain_ses_arn,
      "arn:aws:ses:ap-south-1:${var.aws_account_id}:identity/${var.forward_to}",
      data.aws_sesv2_configuration_set.notify.arn,
    ]

    condition {
      test     = "StringEquals"
      variable = "ses:FromAddress"
      values   = [local.from_address]
    }

    condition {
      test     = "ForAllValues:StringEquals"
      variable = "ses:Recipients"
      values   = [var.forward_to]
    }
  }
}

resource "aws_iam_role" "function" {
  name                 = local.function_name
  description          = "Lambda that stores visitor feedback and notifies the owner"
  assume_role_policy   = data.aws_iam_policy_document.trust.json
  max_session_duration = 3600
}

resource "aws_iam_role_policy" "function" {
  name = "store-feedback"
  role = aws_iam_role.function.id

  # The policy names the owner's mailbox. Marked sensitive so no plan shows it.
  policy = sensitive(data.aws_iam_policy_document.function.json)
}

data "archive_file" "function" {
  type        = "zip"
  output_path = "${path.module}/.terraform/feedback.zip"

  source {
    filename = "index.mjs"
    content  = file("${path.module}/../../feedback-api/index.mjs")
  }

  source {
    filename = "feedback.mjs"
    content  = file("${path.module}/../../feedback-api/feedback.mjs")
  }
}

# Right-sized (INF-8): it parses a small form and makes three AWS calls.
resource "aws_lambda_function" "feedback" {
  function_name    = local.function_name
  description      = "Stores visitor feedback sent from ${var.domain_name}"
  role             = aws_iam_role.function.arn
  runtime          = "nodejs22.x"
  architectures    = ["arm64"]
  handler          = "index.handler"
  filename         = data.archive_file.function.output_path
  source_code_hash = data.archive_file.function.output_base64sha256
  memory_size      = 256
  timeout          = 10

  # A ceiling on parallel copies, so a flood cannot use the account's whole concurrency
  # (shared with the mail forwarder). -1 (the current default, while the account limit is 10)
  # means no ceiling; the API stage throttle limits it instead. See DEPLOY.md.
  reserved_concurrent_executions = var.reserved_concurrency

  logging_config {
    log_format = "Text"
    log_group  = aws_cloudwatch_log_group.function.name
  }

  environment {
    variables = {
      FEEDBACK_TABLE          = aws_dynamodb_table.feedback.name
      LIMITS_TABLE            = aws_dynamodb_table.limits.name
      SALT_PARAMETER          = aws_ssm_parameter.salt.name
      ORIGIN_SECRET_PARAMETER = aws_ssm_parameter.origin_secret.name
      FROM_ADDRESS            = local.from_address
      FORWARD_TO              = var.forward_to
      CONFIGURATION_SET       = data.aws_sesv2_configuration_set.notify.configuration_set_name
      ALLOWED_ORIGINS         = join(",", var.allowed_origins)
      NOTIFY_DAILY_LIMIT      = tostring(var.notify_daily_limit)
      DAILY_LIMIT             = tostring(var.daily_limit)
      # Changing it replaces running copies, which cache the secrets.
      SECRETS_VERSION = tostring(var.secrets_version)
    }
  }

  depends_on = [aws_iam_role_policy.function]
}

# ---- The API

resource "aws_apigatewayv2_api" "feedback" {
  name          = "civic-tracker-feedback"
  description   = "POST /api/feedback, reached through CloudFront only"
  protocol_type = "HTTP"

  # The execute-api address stays on because CloudFront needs an address to send to, and a
  # custom API domain would need a second certificate in ap-south-1. Requests that skip
  # CloudFront lack the origin secret header and get 403 from the function.
}

resource "aws_apigatewayv2_integration" "feedback" {
  api_id                 = aws_apigatewayv2_api.feedback.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.feedback.invoke_arn
  payload_format_version = "2.0"
  timeout_milliseconds   = 10000
}

# The only route. Anything else gets API Gateway's own 404.
resource "aws_apigatewayv2_route" "feedback" {
  api_id    = aws_apigatewayv2_api.feedback.id
  route_key = local.route_key
  target    = "integrations/${aws_apigatewayv2_integration.feedback.id}"
}

# Access log without IP addresses, user agents or bodies (ASVS 5.0 V16.2.1, V14.2.4).
resource "aws_cloudwatch_log_group" "api" {
  name              = "/aws/apigateway/${aws_apigatewayv2_api.feedback.name}"
  retention_in_days = 30
}

resource "aws_apigatewayv2_stage" "default" {
  api_id      = aws_apigatewayv2_api.feedback.id
  name        = "$default"
  auto_deploy = true

  default_route_settings {
    throttling_rate_limit  = var.throttle_rate_limit
    throttling_burst_limit = var.throttle_burst_limit
  }

  access_log_settings {
    destination_arn = aws_cloudwatch_log_group.api.arn
    format = jsonencode({
      requestId         = "$context.requestId"
      time              = "$context.requestTime"
      routeKey          = "$context.routeKey"
      status            = "$context.status"
      responseLength    = "$context.responseLength"
      integrationStatus = "$context.integrationStatus"
      latencyMs         = "$context.responseLatency"
    })
  }
}

resource "aws_lambda_permission" "api" {
  statement_id  = "AllowApiGatewayFeedbackRoute"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.feedback.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.feedback.execution_arn}/*/POST/api/feedback"
}
