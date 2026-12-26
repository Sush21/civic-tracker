provider "aws" {
  region = "ap-south-1"

  # Stops a run against the wrong account, whichever AWS profile is active.
  allowed_account_ids = [var.aws_account_id]

  default_tags {
    tags = {
      project    = "civic-tracker"
      managed-by = "terraform"
    }
  }
}
