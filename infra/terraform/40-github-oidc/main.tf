# Stage 4 (Security, INF-1): lets the GitHub deploy job reach AWS without stored keys.
# Needs IAM rights, so the account owner applies it with an administrator identity.

locals {
  # This repository was created after 15 July 2026, so GitHub puts the immutable
  # owner and repository IDs in the token subject. The older "repo:owner/name:..."
  # form would never match.
  github_repository_id = "1466016058"
  github_subject       = "repo:Sush21@942996/civic-tracker@${local.github_repository_id}:environment:production"
  github_claim         = "token.actions.githubusercontent.com"
}

resource "aws_iam_openid_connect_provider" "github" {
  url            = "https://${local.github_claim}"
  client_id_list = ["sts.amazonaws.com"]
}

# All four conditions must hold: our audience, this repository's "production"
# environment (which carries the approval), this repository ID, and the main branch.
data "aws_iam_policy_document" "trust" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]

    principals {
      type        = "Federated"
      identifiers = [aws_iam_openid_connect_provider.github.arn]
    }

    condition {
      test     = "StringEquals"
      variable = "${local.github_claim}:aud"
      values   = ["sts.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "${local.github_claim}:sub"
      values   = [local.github_subject]
    }

    condition {
      test     = "StringEquals"
      variable = "${local.github_claim}:repository_id"
      values   = [local.github_repository_id]
    }

    condition {
      test     = "StringEquals"
      variable = "${local.github_claim}:ref"
      values   = ["refs/heads/main"]
    }
  }
}

# Deleting an object only hides it behind a delete marker: the role has no
# s3:DeleteObjectVersion, so a bad deploy can always be undone.
data "aws_iam_policy_document" "deploy" {
  statement {
    sid       = "ListSiteBucket"
    actions   = ["s3:ListBucket"]
    resources = ["arn:aws:s3:::${var.site_bucket}"]
  }

  statement {
    sid       = "WriteSiteFiles"
    actions   = ["s3:PutObject", "s3:DeleteObject"]
    resources = ["arn:aws:s3:::${var.site_bucket}/*"]
  }

  statement {
    sid       = "InvalidateCache"
    actions   = ["cloudfront:CreateInvalidation"]
    resources = ["arn:aws:cloudfront::${var.aws_account_id}:distribution/${var.distribution_id}"]
  }
}

resource "aws_iam_role" "deploy" {
  name                 = "civic-tracker-github-deploy"
  description          = "GitHub Actions deploy of the public site from main"
  assume_role_policy   = data.aws_iam_policy_document.trust.json
  max_session_duration = 3600
}

resource "aws_iam_role_policy" "deploy" {
  name   = "deploy-static-site"
  role   = aws_iam_role.deploy.id
  policy = data.aws_iam_policy_document.deploy.json
}
