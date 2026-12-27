# Run once by the owner from the laptop (see ../README.md), never by a workflow.
# It makes what the demo workflow needs before it can do anything: the role with its
# rights, and the bucket for Terraform.
terraform {
  required_version = "~> 1.17"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.75"
    }
  }
}

provider "aws" {
  region = var.region
  default_tags {
    tags = { project = "stack-radar" }
  }
}

variable "region" {
  type        = string
  default     = "eu-central-1"
  description = "Where the demo runs. The same as the variable AWS_REGION on GitHub."
}

variable "subjects" {
  type        = list(string)
  description = "How GitHub names a run of the environment aws of this repository."
  # Repositories made since mid 2026 carry the numbers, older ones do not.
  default = [
    "repo:TashdidAlam/stack-radar:environment:aws",
    "repo:TashdidAlam@130019268/stack-radar@1512702763:environment:aws",
  ]
}

data "aws_caller_identity" "me" {}

locals {
  account = data.aws_caller_identity.me.account_id
  bucket  = "stack-radar-tfstate-${local.account}"
}

# The login of GitHub without a key. An account has one, another project owns it and
# other repositories use it: it is only read here.
data "aws_iam_openid_connect_provider" "github" {
  url = "https://token.actions.githubusercontent.com"
}

resource "aws_iam_role" "github" {
  name                 = "stack-radar-github"
  max_session_duration = 14400
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Federated = data.aws_iam_openid_connect_provider.github.arn }
      Action    = "sts:AssumeRoleWithWebIdentity"
      Condition = {
        StringEquals = {
          "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com"
          "token.actions.githubusercontent.com:sub" = var.subjects
        }
      }
    }]
  })
}

# Versions of the state are kept, so that a broken one can be taken back.
# Its content is names and IDs; AWS encrypts it with its own key.
#trivy:ignore:AWS-0089
#trivy:ignore:AWS-0132
resource "aws_s3_bucket" "state" {
  bucket = local.bucket
  # So that "terraform destroy" here removes it, old versions included.
  force_destroy = true
}

resource "aws_s3_bucket_versioning" "state" {
  bucket = aws_s3_bucket.state.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_public_access_block" "state" {
  bucket                  = aws_s3_bucket.state.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

output "role_arn" {
  value = aws_iam_role.github.arn
}
