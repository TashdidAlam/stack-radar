# The rights of the GitHub role. A "*" stands only where AWS gives the ID when it
# makes a thing, or has no smaller unit; there the tag project = stack-radar limits
# the right wherever AWS can check a tag.
locals {
  ec2 = "arn:aws:ec2:${var.region}:${local.account}"
  eks = "arn:aws:eks:${var.region}:${local.account}"
  iam = "arn:aws:iam::${local.account}"

  mine = { StringEquals = { "aws:ResourceTag/project" = "stack-radar" } }
  new  = { StringEquals = { "aws:RequestTag/project" = "stack-radar" } }

  cluster_roles = ["${local.iam}:role/stack-radar-cluster", "${local.iam}:role/stack-radar-node"]
  node_policies = [for name in [
    "AmazonEKSClusterPolicy", "AmazonEKSWorkerNodePolicy",
    "AmazonEKS_CNI_Policy", "AmazonEC2ContainerRegistryPullOnly",
  ] : "arn:aws:iam::aws:policy/${name}"]
  service_roles = {
    "eks.amazonaws.com"                  = "AWSServiceRoleForAmazonEKS"
    "eks-nodegroup.amazonaws.com"        = "AWSServiceRoleForAmazonEKSNodegroup"
    "autoscaling.amazonaws.com"          = "AWSServiceRoleForAutoScaling"
    "elasticloadbalancing.amazonaws.com" = "AWSServiceRoleForElasticLoadBalancing"
  }

  rights = {
    # Reading lists has no smaller unit than the account.
    read = [
      {
        Effect   = "Allow"
        Resource = "*"
        Action = [
          "autoscaling:DescribeAutoScalingGroups",
          "autoscaling:DescribeTags",
          "ec2:DescribeAccountAttributes",
          "ec2:DescribeAvailabilityZones",
          "ec2:DescribeImages",
          "ec2:DescribeInstanceTypeOfferings",
          "ec2:DescribeInstanceTypes",
          "ec2:DescribeInstances",
          "ec2:DescribeInternetGateways",
          "ec2:DescribeLaunchTemplateVersions",
          "ec2:DescribeLaunchTemplates",
          "ec2:DescribeNetworkAcls",
          "ec2:DescribeNetworkInterfaces",
          "ec2:DescribeRouteTables",
          "ec2:DescribeSecurityGroupRules",
          "ec2:DescribeSecurityGroups",
          "ec2:DescribeSubnets",
          "ec2:DescribeTags",
          "ec2:DescribeVolumes",
          "ec2:DescribeVpcAttribute",
          "ec2:DescribeVpcs",
          "ecr:GetAuthorizationToken",
          "eks:DescribeAddonConfiguration",
          "eks:DescribeAddonVersions",
          "elasticloadbalancing:DescribeLoadBalancers",
          "elasticloadbalancing:DescribeTags",
          "elasticloadbalancing:DescribeTargetGroups",
          "elasticloadbalancing:DescribeTargetHealth",
          "tag:GetResources",
        ]
      },
    ]

    network = [
      {
        # A new thing must carry the tag from the start.
        Effect    = "Allow"
        Action    = ["ec2:CreateVpc", "ec2:CreateSubnet", "ec2:CreateInternetGateway", "ec2:CreateLaunchTemplate"]
        Resource  = ["${local.ec2}:vpc/*", "${local.ec2}:subnet/*", "${local.ec2}:internet-gateway/*", "${local.ec2}:launch-template/*"]
        Condition = local.new
      },
      {
        Effect   = "Allow"
        Action   = "ec2:CreateTags"
        Resource = "${local.ec2}:*/*"
        Condition = {
          StringEquals = {
            "ec2:CreateAction" = ["CreateVpc", "CreateSubnet", "CreateInternetGateway", "CreateLaunchTemplate", "RunInstances"]
          }
        }
      },
      {
        # What AWS makes with the VPC and the cluster starts without the tag.
        Effect    = "Allow"
        Action    = "ec2:CreateTags"
        Resource  = ["${local.ec2}:route-table/*", "${local.ec2}:security-group/*", "${local.ec2}:network-acl/*"]
        Condition = local.new
      },
      {
        # Change and delete only what carries the tag.
        Effect = "Allow"
        Action = [
          "ec2:AttachInternetGateway",
          "ec2:CreateLaunchTemplateVersion",
          "ec2:CreateRoute",
          "ec2:CreateSubnet",
          "ec2:CreateTags",
          "ec2:DeleteInternetGateway",
          "ec2:DeleteLaunchTemplate",
          "ec2:DeleteNetworkInterface",
          "ec2:DeleteRoute",
          "ec2:DeleteSecurityGroup",
          "ec2:DeleteSubnet",
          "ec2:DeleteTags",
          "ec2:DeleteVpc",
          "ec2:DetachInternetGateway",
          "ec2:ModifyLaunchTemplate",
          "ec2:ModifySubnetAttribute",
          "ec2:ModifyVpcAttribute",
        ]
        Resource  = "*"
        Condition = local.mine
      },
      # EKS checks that whoever makes a node group could start its machines. So:
      {
        # only machines of the type in ../main.tf,
        Effect    = "Allow"
        Action    = "ec2:RunInstances"
        Resource  = "${local.ec2}:instance/*"
        Condition = { StringEquals = { "ec2:InstanceType" = "t3.medium" } }
      },
      {
        # only in the subnets and from the launch template of the demo,
        Effect    = "Allow"
        Action    = "ec2:RunInstances"
        Resource  = ["${local.ec2}:subnet/*", "${local.ec2}:launch-template/*"]
        Condition = local.mine
      },
      {
        # and what else a start names. The image is one of AWS, disk and interface are
        # new, and the security group of the cluster is tagged beside the node group.
        Effect = "Allow"
        Action = "ec2:RunInstances"
        Resource = [
          "arn:aws:ec2:${var.region}::image/*",
          "${local.ec2}:network-interface/*",
          "${local.ec2}:security-group/*",
          "${local.ec2}:volume/*",
        ]
      },
    ]

    cluster = [
      {
        Effect = "Allow"
        Action = [
          "eks:CreateAddon",
          "eks:CreateCluster",
          "eks:CreateNodegroup",
          "eks:DeleteAddon",
          "eks:DeleteCluster",
          "eks:DeleteNodegroup",
          "eks:DescribeAddon",
          "eks:DescribeCluster",
          "eks:DescribeNodegroup",
          "eks:DescribeUpdate",
          "eks:ListAddons",
          "eks:ListNodegroups",
          "eks:ListTagsForResource",
          "eks:TagResource",
          "eks:UntagResource",
        ]
        Resource = [
          "${local.eks}:cluster/stack-radar",
          "${local.eks}:nodegroup/stack-radar/nodes/*",
          "${local.eks}:addon/stack-radar/vpc-cni/*",
        ]
      },
      {
        # The group of machines of the node group "nodes".
        Effect   = "Allow"
        Action   = ["autoscaling:CreateOrUpdateTags", "autoscaling:DeleteTags"]
        Resource = "arn:aws:autoscaling:${var.region}:${local.account}:autoScalingGroup:*:autoScalingGroupName/eks-nodes-*"
      },
      {
        Effect = "Allow"
        Action = [
          "ecr:BatchCheckLayerAvailability",
          "ecr:BatchGetImage",
          "ecr:CompleteLayerUpload",
          "ecr:CreateRepository",
          "ecr:DeleteRepository",
          "ecr:DescribeRepositories",
          "ecr:GetDownloadUrlForLayer",
          "ecr:InitiateLayerUpload",
          "ecr:ListTagsForResource",
          "ecr:PutImage",
          "ecr:TagResource",
          "ecr:UploadLayerPart",
        ]
        Resource = [
          "arn:aws:ecr:${var.region}:${local.account}:repository/stack-radar/services",
          "arn:aws:ecr:${var.region}:${local.account}:repository/stack-radar/web",
        ]
      },
      {
        # A load balancer that the cluster left behind.
        Effect    = "Allow"
        Action    = ["elasticloadbalancing:DeleteLoadBalancer", "elasticloadbalancing:DeleteTargetGroup"]
        Resource  = "*"
        Condition = local.mine
      },
    ]

    identity = concat([
      {
        Effect = "Allow"
        Action = [
          "iam:CreateRole",
          "iam:DeleteRole",
          "iam:GetRole",
          "iam:ListAttachedRolePolicies",
          "iam:ListInstanceProfilesForRole",
          "iam:ListRolePolicies",
          "iam:TagRole",
        ]
        Resource = local.cluster_roles
      },
      {
        # Only the four policies of AWS that a cluster needs.
        Effect    = "Allow"
        Action    = ["iam:AttachRolePolicy", "iam:DetachRolePolicy"]
        Resource  = local.cluster_roles
        Condition = { ArnEquals = { "iam:PolicyARN" = local.node_policies } }
      },
      {
        Effect    = "Allow"
        Action    = "iam:PassRole"
        Resource  = local.cluster_roles
        Condition = { StringEquals = { "iam:PassedToService" = "eks.amazonaws.com" } }
      },
      {
        Effect   = "Allow"
        Action   = ["s3:ListBucket"]
        Resource = aws_s3_bucket.state.arn
      },
      {
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
        Resource = ["${aws_s3_bucket.state.arn}/demo.tfstate", "${aws_s3_bucket.state.arn}/demo.tfstate.tflock"]
      },
      ], [
      # AWS makes these once per account, the first time a cluster needs them.
      for service, role in local.service_roles : {
        Effect    = "Allow"
        Action    = ["iam:CreateServiceLinkedRole", "iam:GetRole"]
        Resource  = "${local.iam}:role/aws-service-role/${service}/${role}"
        Condition = { StringEqualsIfExists = { "iam:AWSServiceName" = service } }
      }
    ])
  }
}

# One policy each, as AWS limits the size of one.
resource "aws_iam_policy" "github" {
  for_each = local.rights
  name     = "stack-radar-github-${each.key}"
  policy   = jsonencode({ Version = "2012-10-17", Statement = each.value })
}

resource "aws_iam_role_policy_attachment" "github" {
  for_each   = local.rights
  role       = aws_iam_role.github.name
  policy_arn = aws_iam_policy.github[each.key].arn
}
