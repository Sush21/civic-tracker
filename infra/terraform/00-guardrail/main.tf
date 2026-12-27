# Stage 0 (Cost Optimization, INF-6): the alert exists before any new paid resource.
#
# It covers the whole account, not only project=civic-tracker. A tag filter would
# miss untagged spend and needs the tag activated for cost allocation first.

locals {
  alerts = {
    actual_50    = { type = "ACTUAL", threshold = 50 }
    actual_80    = { type = "ACTUAL", threshold = 80 }
    actual_100   = { type = "ACTUAL", threshold = 100 }
    forecast_100 = { type = "FORECASTED", threshold = 100 }
  }
}

resource "aws_budgets_budget" "monthly" {
  name         = "civic-tracker-monthly"
  budget_type  = "COST"
  limit_amount = tostring(var.monthly_limit_usd)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  dynamic "notification" {
    for_each = local.alerts

    content {
      notification_type          = notification.value.type
      threshold                  = notification.value.threshold
      threshold_type             = "PERCENTAGE"
      comparison_operator        = "GREATER_THAN"
      subscriber_email_addresses = [var.alert_email]
    }
  }
}
