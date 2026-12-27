# The cluster: network policies on, two small nodes.

# The GitHub runner has no fixed address, so the API is public; AWS IAM guards it.
# Kubernetes secrets are encrypted by EKS with a key of AWS; a key of our own would
# outlive the demo by 7 days. No control plane logs for a few hours.
#trivy:ignore:AWS-0038
#trivy:ignore:AWS-0039
#trivy:ignore:AWS-0040
#trivy:ignore:AWS-0041
resource "aws_eks_cluster" "this" {
  name     = local.name
  version  = var.kubernetes_version
  role_arn = aws_iam_role.this["cluster"].arn

  access_config {
    authentication_mode                         = "API"
    bootstrap_cluster_creator_admin_permissions = true
  }
  # Never the paid extended support.
  upgrade_policy {
    support_type = "STANDARD"
  }
  vpc_config {
    subnet_ids              = aws_subnet.public[*].id
    endpoint_public_access  = true
    endpoint_private_access = true
  }

  depends_on = [aws_iam_role_policy_attachment.this, aws_route.internet]
}

resource "aws_ec2_tag" "cluster_security_group" {
  resource_id = aws_eks_cluster.this.vpc_config[0].cluster_security_group_id
  key         = "project"
  value       = local.tags.project
}

# The part of EKS that enforces NetworkPolicy, which is off unless asked for.
resource "aws_eks_addon" "network" {
  cluster_name                = aws_eks_cluster.this.name
  addon_name                  = "vpc-cni"
  resolve_conflicts_on_create = "OVERWRITE"
  configuration_values = jsonencode({
    enableNetworkPolicy = "true"
    env                 = { ADDITIONAL_ENI_TAGS = jsonencode(local.tags) }
  })
}

# The type of the nodes, the tags on machines and disks, and pods kept away from the
# rights of the node.
resource "aws_launch_template" "node" {
  name          = "${local.name}-node"
  instance_type = local.node_type

  metadata_options {
    http_tokens                 = "required"
    http_put_response_hop_limit = 1
  }
  block_device_mappings {
    device_name = "/dev/xvda"
    ebs {
      volume_size           = 20
      volume_type           = "gp3"
      encrypted             = true
      delete_on_termination = true
    }
  }
  dynamic "tag_specifications" {
    for_each = ["instance", "volume", "network-interface"]
    content {
      resource_type = tag_specifications.value
      tags          = local.tags
    }
  }
}

resource "aws_eks_node_group" "this" {
  cluster_name    = aws_eks_cluster.this.name
  node_group_name = "nodes"
  node_role_arn   = aws_iam_role.this["node"].arn
  subnet_ids      = aws_subnet.public[*].id
  ami_type        = "AL2023_x86_64_STANDARD"

  scaling_config {
    desired_size = 2
    min_size     = 2
    max_size     = 2
  }
  launch_template {
    id      = aws_launch_template.node.id
    version = aws_launch_template.node.latest_version
  }
  # The account may run 5 vCPUs: two of these nodes, not three. So an update removes
  # a node before it starts the new one.
  update_config {
    max_unavailable = 1
    update_strategy = "MINIMAL"
  }

  depends_on = [aws_iam_role_policy_attachment.this, aws_eks_addon.network]
}

# The group of machines behind the node group does not get its tags by itself.
resource "aws_autoscaling_group_tag" "this" {
  autoscaling_group_name = aws_eks_node_group.this.resources[0].autoscaling_groups[0].name
  tag {
    key                 = "project"
    value               = local.tags.project
    propagate_at_launch = false
  }
}
