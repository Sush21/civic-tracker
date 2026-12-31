# Alarms (Operational Excellence, Security; ASVS 5.0 V16.3.x). The stacks had no SNS topic:
# 00-guardrail's budget emails its address directly. So the alarms get their own topic,
# sent to the same address. AWS emails a confirmation link once; nothing arrives until it
# is clicked.
#
# The function logs in Text format (one JSON object after Lambda's prefix), so the filters
# match quoted terms. Each word below appears in the logs only for that event.

locals {
  metric_namespace = "civic-tracker/feedback"

  # name => filter pattern, period (s), threshold, description
  alarms = {
    notifications-paused = {
      pattern     = "\"pause-sent\""
      period      = 3600
      threshold   = 1
      description = "More than notify_daily_limit feedback messages today; notification emails are paused until 00:00 UTC."
    }
    daily-cap-reached = {
      pattern     = "\"capped\""
      period      = 3600
      threshold   = 1
      description = "More than daily_limit feedback messages today; the form answers 429 until 00:00 UTC."
    }
    direct-requests = {
      pattern     = "\"forbidden\""
      period      = 300
      threshold   = var.forbidden_alarm_threshold
      description = "Requests reached the feedback API without CloudFront's secret header (direct calls to the execute-api address)."
    }
  }
}

# Not encrypted with a KMS key: CloudWatch cannot publish to a topic that uses the AWS
# managed SNS key, and the alarm text holds no personal data.
resource "aws_sns_topic" "alarms" {
  name = "civic-tracker-feedback-alarms"
}

resource "aws_sns_topic_subscription" "alarms" {
  topic_arn = aws_sns_topic.alarms.arn
  protocol  = "email"
  endpoint  = var.alert_email
}

resource "aws_cloudwatch_log_metric_filter" "feedback" {
  for_each = local.alarms

  name           = "civic-tracker-feedback-${each.key}"
  log_group_name = aws_cloudwatch_log_group.function.name
  pattern        = each.value.pattern

  metric_transformation {
    name      = each.key
    namespace = local.metric_namespace
    value     = "1"
  }
}

resource "aws_cloudwatch_metric_alarm" "feedback" {
  for_each = local.alarms

  alarm_name          = "civic-tracker-feedback-${each.key}"
  alarm_description   = each.value.description
  namespace           = local.metric_namespace
  metric_name         = aws_cloudwatch_log_metric_filter.feedback[each.key].metric_transformation[0].name
  statistic           = "Sum"
  period              = each.value.period
  evaluation_periods  = 1
  threshold           = each.value.threshold
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alarms.arn]
}
