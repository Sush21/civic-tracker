locals {
  origin_id    = "civic-tracker.s3.ap-south-1.amazonaws.com-mwzzxhfr4t0"
  edge_code    = "${path.module}/../.."
  domain_names = var.enable_custom_domain ? [var.domain_name, "www.${var.domain_name}"] : []

  # The code that was live before Terraform: the same file without its comment lines.
  # Used until enable_hardening is on, so the import changes nothing.
  original_function = replace(file("${local.edge_code}/cloudfront-index-rewrite.js"), "/(?m)^//.*\n/", "")
}
