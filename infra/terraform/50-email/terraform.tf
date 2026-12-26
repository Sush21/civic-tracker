terraform {
  # 1.11 is the first release where S3-native state locking is stable.
  required_version = ">= 1.11.0, < 2.0.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.75"
    }
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.8"
    }
  }

  # INF-5: remote state in S3, locked with a lock file in the same bucket.
  backend "s3" {
    bucket       = "civic-tracker-tfstate"
    key          = "50-email/terraform.tfstate"
    region       = "ap-south-1"
    encrypt      = true
    use_lockfile = true
  }
}
