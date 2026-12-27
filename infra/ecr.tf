# Where the runner puts the two images. Deleted with the demo, images included.

# A key of our own would outlive the demo.
#trivy:ignore:AWS-0033
resource "aws_ecr_repository" "this" {
  for_each             = toset(["services", "web"])
  name                 = "${local.name}/${each.key}"
  force_delete         = true
  image_tag_mutability = "IMMUTABLE"

  image_scanning_configuration {
    scan_on_push = true
  }
}
