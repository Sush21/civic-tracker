# These resources were created in the console before Terraform. The blocks adopt
# them in place. They do nothing after the first apply and can then be deleted.

import {
  to = aws_s3_bucket.site
  id = "civic-tracker"
}

import {
  to = aws_s3_bucket_public_access_block.site
  id = "civic-tracker"
}

import {
  to = aws_s3_bucket_ownership_controls.site
  id = "civic-tracker"
}

import {
  to = aws_s3_bucket_versioning.site
  id = "civic-tracker"
}

import {
  to = aws_s3_bucket_server_side_encryption_configuration.site
  id = "civic-tracker"
}

import {
  to = aws_s3_bucket_policy.site
  id = "civic-tracker"
}

import {
  to = aws_cloudfront_origin_access_control.site
  id = "E1XSPUWJKOER9W"
}

import {
  to = aws_cloudfront_function.viewer_request
  id = "index_redirector"
}

import {
  to = aws_cloudfront_distribution.site
  id = "E16WPYYCNU51M9"
}
