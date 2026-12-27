# The demo cluster. The demo workflow creates it and destroys it again.
terraform {
  required_version = "~> 1.17"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.75"
    }
  }
  # The bucket is made by setup/. Its name and region come with -backend-config.
  backend "s3" {
    key          = "demo.tfstate"
    use_lockfile = true
  }
}

locals {
  # These are written into the rights of the GitHub role in setup/.
  name      = "stack-radar"
  tags      = { project = "stack-radar" }
  node_type = "t3.medium"
}

provider "aws" {
  region = var.region
  default_tags {
    tags = local.tags
  }
}

variable "region" {
  type    = string
  default = "eu-central-1"
}

variable "kubernetes_version" {
  type        = string
  default     = "1.37"
  description = "An EKS version in standard support: https://endoflife.date/amazon-eks"
}

output "registry" {
  value = split("/", aws_ecr_repository.this["services"].repository_url)[0]
}
