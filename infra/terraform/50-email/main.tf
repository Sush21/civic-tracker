# Forwards mail sent to contact@jaagodesh.org to the owner's own mailbox (Security,
# Cost Optimization). SES receives it in ap-south-1, stores it in S3 for 30 days, and a
# small Lambda function sends it on.
#
# Needs an IAM administrator: this stack creates one role, and creating or changing the
# function passes that role to Lambda. Every other resource needs no IAM.

locals {
  address        = "${var.mailbox}@${var.domain_name}"
  rule_set_name  = "civic-tracker"
  rule_name      = "forward-${var.mailbox}"
  rule_arn       = "arn:aws:ses:ap-south-1:${var.aws_account_id}:receipt-rule-set/${local.rule_set_name}:receipt-rule/${local.rule_name}"
  prefix         = "inbound/"
  function_name  = "civic-tracker-mail-forwarder"
  domain_ses_arn = "arn:aws:ses:ap-south-1:${var.aws_account_id}:identity/${var.domain_name}"
}

# ---- Storage: private, encrypted, emptied after 30 days

resource "aws_s3_bucket" "mail" {
  # A random suffix, so the name cannot be claimed by someone who reads this public repo.
  bucket_prefix = "civic-tracker-mail-"

  # The bucket holds only copies of forwarded mail. Removing email removes them too.
  force_destroy = true
}

resource "aws_s3_bucket_public_access_block" "mail" {
  bucket = aws_s3_bucket.mail.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "mail" {
  bucket = aws_s3_bucket.mail.id

  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "mail" {
  bucket = aws_s3_bucket.mail.id

  rule {
    blocked_encryption_types = ["SSE-C"]

    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "mail" {
  bucket = aws_s3_bucket.mail.id

  rule {
    id     = "delete-after-30-days"
    status = "Enabled"

    filter {}

    expiration {
      days = 30
    }

    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }
}

data "aws_iam_policy_document" "mail_bucket" {
  statement {
    sid       = "SesStoresIncomingMail"
    actions   = ["s3:PutObject"]
    resources = ["${aws_s3_bucket.mail.arn}/${local.prefix}*"]

    principals {
      type        = "Service"
      identifiers = ["ses.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "AWS:SourceAccount"
      values   = [var.aws_account_id]
    }

    condition {
      test     = "StringEquals"
      variable = "AWS:SourceArn"
      values   = [local.rule_arn]
    }
  }

  statement {
    sid       = "DenyInsecureTransport"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.mail.arn, "${aws_s3_bucket.mail.arn}/*"]

    principals {
      type        = "*"
      identifiers = ["*"]
    }

    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
}

resource "aws_s3_bucket_policy" "mail" {
  bucket = aws_s3_bucket.mail.id
  policy = data.aws_iam_policy_document.mail_bucket.json

  depends_on = [aws_s3_bucket_public_access_block.mail]
}

# ---- The forwarding function

resource "aws_cloudwatch_log_group" "forwarder" {
  name              = "/aws/lambda/${local.function_name}"
  retention_in_days = 30
}

data "aws_iam_policy_document" "forwarder_trust" {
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

# Read stored mail, write its own logs, and send only from contact@ to the one mailbox.
data "aws_iam_policy_document" "forwarder" {
  statement {
    sid       = "ReadStoredMail"
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.mail.arn}/${local.prefix}*"]
  }

  statement {
    sid       = "WriteOwnLogs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.forwarder.arn}:*"]
  }

  # While the account is in the SES sandbox, SES also checks the recipient's identity.
  statement {
    sid     = "ForwardToOwner"
    actions = ["ses:SendEmail", "ses:SendRawEmail"]
    resources = [
      local.domain_ses_arn,
      "arn:aws:ses:ap-south-1:${var.aws_account_id}:identity/${var.forward_to}",
      aws_sesv2_configuration_set.forward.arn,
    ]

    condition {
      test     = "StringEquals"
      variable = "ses:FromAddress"
      values   = [local.address]
    }

    condition {
      test     = "ForAllValues:StringEquals"
      variable = "ses:Recipients"
      values   = [var.forward_to]
    }
  }
}

resource "aws_iam_role" "forwarder" {
  name                 = "civic-tracker-mail-forwarder"
  description          = "Lambda that forwards mail for contact@ to the owner"
  assume_role_policy   = data.aws_iam_policy_document.forwarder_trust.json
  max_session_duration = 3600
}

resource "aws_iam_role_policy" "forwarder" {
  name = "forward-mail"
  role = aws_iam_role.forwarder.id

  # The policy names the owner's mailbox. Marked sensitive so no later plan shows it.
  policy = sensitive(data.aws_iam_policy_document.forwarder.json)
}

data "archive_file" "forwarder" {
  type        = "zip"
  output_path = "${path.module}/.terraform/forwarder.zip"

  source {
    filename = "index.mjs"
    content  = file("${path.module}/../../email-forwarder/index.mjs")
  }

  source {
    filename = "forwarder.mjs"
    content  = file("${path.module}/../../email-forwarder/forwarder.mjs")
  }
}

resource "aws_lambda_function" "forwarder" {
  function_name    = local.function_name
  description      = "Forwards mail for ${local.address}"
  role             = aws_iam_role.forwarder.arn
  runtime          = "nodejs22.x"
  architectures    = ["arm64"]
  handler          = "index.handler"
  filename         = data.archive_file.forwarder.output_path
  source_code_hash = data.archive_file.forwarder.output_base64sha256
  memory_size      = 512
  timeout          = 60

  logging_config {
    log_format = "Text"
    log_group  = aws_cloudwatch_log_group.forwarder.name
  }

  environment {
    variables = {
      BUCKET            = aws_s3_bucket.mail.id
      PREFIX            = local.prefix
      FROM_ADDRESS      = local.address
      FORWARD_TO        = var.forward_to
      CONFIGURATION_SET = aws_sesv2_configuration_set.forward.configuration_set_name
    }
  }

  depends_on = [aws_iam_role_policy.forwarder]
}

# A failed forward is retried twice. The message stays in S3 either way.
resource "aws_lambda_function_event_invoke_config" "forwarder" {
  function_name                = aws_lambda_function.forwarder.function_name
  maximum_retry_attempts       = 2
  maximum_event_age_in_seconds = 21600
}

resource "aws_lambda_permission" "ses" {
  statement_id   = "AllowSesReceiptRule"
  action         = "lambda:InvokeFunction"
  function_name  = aws_lambda_function.forwarder.function_name
  principal      = "ses.amazonaws.com"
  source_account = var.aws_account_id
  source_arn     = local.rule_arn
}

# Forwards go out through this set. SES normally stops sending to an address after one
# hard bounce or complaint, across the whole account. Here that is switched off, so a single
# bounce cannot cut off the owner's mailbox.
resource "aws_sesv2_configuration_set" "forward" {
  configuration_set_name = "civic-tracker-forward"

  suppression_options {
    suppressed_reasons = []
  }
}

# ---- Receiving

# An account has one active rule set per region. None existed on 2026-12-26.
resource "aws_ses_receipt_rule_set" "main" {
  rule_set_name = local.rule_set_name
}

resource "aws_ses_active_receipt_rule_set" "main" {
  rule_set_name = aws_ses_receipt_rule_set.main.rule_set_name
}

# Only contact@ is accepted. SES scans for spam and viruses and refuses senders without TLS.
resource "aws_ses_receipt_rule" "forward" {
  name          = local.rule_name
  rule_set_name = aws_ses_receipt_rule_set.main.rule_set_name
  recipients    = [local.address]
  enabled       = true
  scan_enabled  = true
  tls_policy    = "Require"

  s3_action {
    position          = 1
    bucket_name       = aws_s3_bucket.mail.id
    object_key_prefix = local.prefix
  }

  lambda_action {
    position        = 2
    function_arn    = aws_lambda_function.forwarder.arn
    invocation_type = "Event"
  }

  depends_on = [aws_s3_bucket_policy.mail, aws_lambda_permission.ses]
}
