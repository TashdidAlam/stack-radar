# Two public subnets, as EKS needs two zones. No NAT gateway: the nodes have their own
# public addresses, and no rule lets anyone in from outside.
data "aws_availability_zones" "available" {
  state = "available"
  filter {
    name   = "opt-in-status"
    values = ["opt-in-not-required"]
  }
}

# A few hours of made-up and public data: no flow logs.
#trivy:ignore:AWS-0178
resource "aws_vpc" "this" {
  cidr_block           = "10.0.0.0/16"
  enable_dns_hostnames = true
  tags                 = { Name = local.name }
}

# What AWS makes together with the VPC gets the tag too.
resource "aws_ec2_tag" "defaults" {
  for_each = {
    route_table    = aws_vpc.this.main_route_table_id
    security_group = aws_vpc.this.default_security_group_id
    network_acl    = aws_vpc.this.default_network_acl_id
  }
  resource_id = each.value
  key         = "project"
  value       = local.tags.project
}

# Without a NAT gateway the nodes need a public address.
#trivy:ignore:AWS-0164
resource "aws_subnet" "public" {
  count                   = 2
  vpc_id                  = aws_vpc.this.id
  cidr_block              = cidrsubnet(aws_vpc.this.cidr_block, 4, count.index)
  availability_zone       = data.aws_availability_zones.available.names[count.index]
  map_public_ip_on_launch = true
  tags = {
    Name = "${local.name}-${count.index}"
    # Where Kubernetes puts a public load balancer.
    "kubernetes.io/role/elb" = "1"
  }
}

resource "aws_internet_gateway" "this" {
  vpc_id = aws_vpc.this.id
  tags   = { Name = local.name }
}

resource "aws_route" "internet" {
  route_table_id         = aws_vpc.this.main_route_table_id
  destination_cidr_block = "0.0.0.0/0"
  gateway_id             = aws_internet_gateway.this.id
  depends_on             = [aws_ec2_tag.defaults]
}
