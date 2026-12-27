#!/bin/sh
# Stops unless the AWS login is the expected account and is not the root user.
# Read-only. Needs TF_VAR_aws_account_id.
set -eu

account=$(aws sts get-caller-identity --query Account --output text)
arn=$(aws sts get-caller-identity --query Arn --output text)

if [ "$account" != "${TF_VAR_aws_account_id:?is not set}" ]; then
  echo "STOP: this login is for a different AWS account." >&2
  exit 1
fi
case "$arn" in
  *:root)
    echo "STOP: this login is the root user. Use another profile." >&2
    exit 1
    ;;
esac
echo "OK: right account, not root. Logged in as ${arn##*/}."
