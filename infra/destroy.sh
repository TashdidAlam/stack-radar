#!/usr/bin/env bash
# Destroys the demo and fails if anything with the tag project = stack-radar is left.
# Both workflows end with it. It is safe to run again, also when there is nothing.
# Needs AWS_REGION, the AWS login of the role, terraform, kubectl and jq.
set -uo pipefail
cd "$(dirname "$0")" || exit 1
name=stack-radar # as in main.tf
account=$(aws sts get-caller-identity --query Account --output text) || exit 1
bucket=$name-tfstate-$account

step() { printf '\n== %s\n' "$*"; }
has_cluster() { aws eks describe-cluster --name "$name" >/dev/null 2>&1; }
vpcs() { aws ec2 describe-vpcs --filters "Name=tag:project,Values=$name" --query 'Vpcs[].VpcId' --output text; }
balancers() { aws elbv2 describe-load-balancers --query "LoadBalancers[?VpcId=='$1'].LoadBalancerArn" --output text; }
cluster_status() { aws eks describe-cluster --name "$name" --query cluster.status --output text 2>/dev/null; }
group_status() { aws eks describe-nodegroup --cluster-name "$name" --nodegroup-name "$1" --query nodegroup.status --output text 2>/dev/null; }
# Waits while the command prints this status, 20 minutes at most.
wait_while() {
  local status=$1 end=$((SECONDS + 1200))
  shift
  while [[ $("$@") == "$status" ]] && ((SECONDS < end)); do sleep 15; done
}

step "load balancers first: left alone, they stay and cost money"
if has_cluster && aws eks update-kubeconfig --name "$name"; then
  kubectl delete ingress --all --all-namespaces --timeout=5m
  kubectl get services --all-namespaces -o json |
    jq -r '.items[] | select(.spec.type == "LoadBalancer") | "\(.metadata.namespace) \(.metadata.name)"' |
    while read -r namespace service; do
      kubectl --namespace "$namespace" delete service "$service" --timeout=5m
    done
fi
for vpc in $(vpcs); do
  for _ in $(seq 30); do
    [[ -z $(balancers "$vpc") ]] && break
    sleep 10
  done
  # The cluster did not remove them: it is broken or gone.
  for arn in $(balancers "$vpc"); do aws elbv2 delete-load-balancer --load-balancer-arn "$arn"; done
  for arn in $(aws elbv2 describe-target-groups --query "TargetGroups[?VpcId=='$vpc'].TargetGroupArn" --output text); do
    aws elbv2 delete-target-group --target-group-arn "$arn"
  done
done

# A cancelled or stopped Terraform can leave its lock behind. The two workflows never
# run at the same time, so the lock is never another run's.
terraform_destroy() {
  aws s3 rm "s3://$bucket/demo.tfstate.tflock"
  timeout --signal=INT --kill-after=60 25m \
    terraform destroy -auto-approve -input=false -var "region=$AWS_REGION"
}

# What Terraform does not know, for example after a run that was cancelled while it
# was creating. Found by name, or by the tag.
sweep() {
  local role policy repository vpc id group
  if has_cluster; then
    # Neither is deleted while it is still being made. A deletion is only waited for
    # if it was accepted now or is already under way.
    wait_while CREATING cluster_status
    for group in $(aws eks list-nodegroups --cluster-name "$name" --query 'nodegroups' --output text); do
      wait_while CREATING group_status "$group"
      if aws eks delete-nodegroup --cluster-name "$name" --nodegroup-name "$group" >/dev/null ||
        [[ $(group_status "$group") == DELETING ]]; then
        wait_while DELETING group_status "$group"
      fi
    done
    if aws eks delete-cluster --name "$name" >/dev/null || [[ $(cluster_status) == DELETING ]]; then
      wait_while DELETING cluster_status
    fi
  fi
  if aws ec2 describe-launch-templates --launch-template-names "$name-node" >/dev/null 2>&1; then
    aws ec2 delete-launch-template --launch-template-name "$name-node" >/dev/null
  fi
  for repository in "$name/services" "$name/web"; do
    if aws ecr describe-repositories --repository-names "$repository" >/dev/null 2>&1; then
      aws ecr delete-repository --repository-name "$repository" --force >/dev/null
    fi
  done
  for role in "$name-cluster" "$name-node"; do
    aws iam get-role --role-name "$role" >/dev/null 2>&1 || continue
    for policy in $(aws iam list-attached-role-policies --role-name "$role" --query 'AttachedPolicies[].PolicyArn' --output text); do
      aws iam detach-role-policy --role-name "$role" --policy-arn "$policy"
    done
    aws iam delete-role --role-name "$role"
  done
  for vpc in $(vpcs); do
    local in_vpc="Name=vpc-id,Values=$vpc"
    for id in $(aws ec2 describe-network-interfaces --filters "$in_vpc" Name=status,Values=available --query 'NetworkInterfaces[].NetworkInterfaceId' --output text); do
      aws ec2 delete-network-interface --network-interface-id "$id"
    done
    for id in $(aws ec2 describe-security-groups --filters "$in_vpc" --query "SecurityGroups[?GroupName!='default'].GroupId" --output text); do
      # "terraform destroy" takes the tag off first, and the role deletes only tagged ones.
      aws ec2 create-tags --resources "$id" --tags "Key=project,Value=$name"
      aws ec2 delete-security-group --group-id "$id"
    done
    for id in $(aws ec2 describe-subnets --filters "$in_vpc" --query 'Subnets[].SubnetId' --output text); do
      aws ec2 delete-subnet --subnet-id "$id"
    done
    for id in $(aws ec2 describe-internet-gateways --filters "Name=attachment.vpc-id,Values=$vpc" --query 'InternetGateways[].InternetGatewayId' --output text); do
      aws ec2 detach-internet-gateway --internet-gateway-id "$id" --vpc-id "$vpc"
      aws ec2 delete-internet-gateway --internet-gateway-id "$id"
    done
    aws ec2 delete-vpc --vpc-id "$vpc"
  done
}

step "terraform destroy"
initialised=
timeout 5m terraform init -input=false -reconfigure \
  -backend-config="bucket=$bucket" -backend-config="region=$AWS_REGION" && initialised=yes
if [[ -z $initialised ]]; then
  echo "::error::terraform init failed. Sweeping and listing without it."
elif ! terraform_destroy; then
  step "destroy failed: sweep, then once more"
  sweep
  terraform_destroy
fi
step "sweep what Terraform does not know"
sweep
# The sweep may have removed what the state still lists.
[[ -z $initialised || -z $(terraform state list 2>/dev/null) ]] || terraform_destroy

# The list of tagged things still names deleted ones for a while, so each is asked for.
# A thing is gone only if AWS says "not found". Any other answer counts as left.
exists() {
  local arn=$1 id=${1##*/} out
  case $arn in
    # Made by tunnel.sh. It goes with its cluster, which is asked for by name below,
    # and its ARN holds the owner's user name, so it stays out of the log.
    *:access-entry/*) return 1 ;;
    *:instance/*) out=$(aws ec2 describe-instances --instance-ids "$id" --query "Reservations[].Instances[?State.Name!='terminated'].InstanceId" --output text 2>&1) ;;
    *:volume/*) out=$(aws ec2 describe-volumes --volume-ids "$id" --query 'Volumes[].VolumeId' --output text 2>&1) ;;
    *:network-interface/*) out=$(aws ec2 describe-network-interfaces --network-interface-ids "$id" --query 'NetworkInterfaces[].NetworkInterfaceId' --output text 2>&1) ;;
    *:security-group/*) out=$(aws ec2 describe-security-groups --group-ids "$id" --query 'SecurityGroups[].GroupId' --output text 2>&1) ;;
    *:security-group-rule/*) out=$(aws ec2 describe-security-group-rules --security-group-rule-ids "$id" --query 'SecurityGroupRules[].SecurityGroupRuleId' --output text 2>&1) ;;
    *:vpc/*) out=$(aws ec2 describe-vpcs --vpc-ids "$id" --query 'Vpcs[].VpcId' --output text 2>&1) ;;
    *:subnet/*) out=$(aws ec2 describe-subnets --subnet-ids "$id" --query 'Subnets[].SubnetId' --output text 2>&1) ;;
    *:internet-gateway/*) out=$(aws ec2 describe-internet-gateways --internet-gateway-ids "$id" --query 'InternetGateways[].InternetGatewayId' --output text 2>&1) ;;
    *:route-table/*) out=$(aws ec2 describe-route-tables --route-table-ids "$id" --query 'RouteTables[].RouteTableId' --output text 2>&1) ;;
    *:network-acl/*) out=$(aws ec2 describe-network-acls --network-acl-ids "$id" --query 'NetworkAcls[].NetworkAclId' --output text 2>&1) ;;
    *:launch-template/*) out=$(aws ec2 describe-launch-templates --launch-template-ids "$id" --query 'LaunchTemplates[].LaunchTemplateId' --output text 2>&1) ;;
    *:loadbalancer/*) out=$(aws elbv2 describe-load-balancers --load-balancer-arns "$arn" --query 'LoadBalancers[].LoadBalancerArn' --output text 2>&1) ;;
    *:targetgroup/*) out=$(aws elbv2 describe-target-groups --target-group-arns "$arn" --query 'TargetGroups[].TargetGroupArn' --output text 2>&1) ;;
    *:cluster/*) out=$(aws eks describe-cluster --name "$id" --query cluster.name --output text 2>&1) ;;
    *:nodegroup/*/*) out=$(aws eks describe-nodegroup --cluster-name "$(cut -d/ -f2 <<<"$arn")" --nodegroup-name "$(cut -d/ -f3 <<<"$arn")" --query nodegroup.nodegroupName --output text 2>&1) ;;
    *:addon/*/*) out=$(aws eks describe-addon --cluster-name "$(cut -d/ -f2 <<<"$arn")" --addon-name "$(cut -d/ -f3 <<<"$arn")" --query addon.addonName --output text 2>&1) ;;
    *:repository/*) out=$(aws ecr describe-repositories --repository-names "${arn#*:repository/}" --query 'repositories[].repositoryName' --output text 2>&1) ;;
    *) return 0 ;;
  esac || { ! grep -qiE 'NotFound|does not exist' <<<"$out"; return; }
  [[ -n $out && $out != None ]]
}

# What setup/ made stays: it is not part of the demo. The login of GitHub is shared with
# other projects, so it is never counted, and nothing here touches it.
setup="^arn:aws:s3:::$name-tfstate-|:oidc-provider/token\.actions\.githubusercontent\.com$|:role/$name-github$|:policy/$name-github-"

left() {
  local tagged arn role
  tagged=$(aws resourcegroupstaggingapi get-resources --tag-filters "Key=project,Values=$name" \
    --query 'ResourceTagMappingList[].ResourceARN' --output json) || { echo "the list of tagged resources failed"; return; }
  for arn in $(jq -r '.[]' <<<"$tagged" | grep -Ev "$setup"); do
    exists "$arn" && echo "$arn"
  done
  # The cluster costs the most, so it is asked for by name too. IAM is not in that list,
  # and the Terraform state may know untagged things.
  has_cluster && echo "EKS cluster $name"
  for role in "$name-cluster" "$name-node"; do
    aws iam get-role --role-name "$role" >/dev/null 2>&1 && echo "IAM role $role"
  done
  [[ -z $initialised ]] || terraform state list | sed 's/^/still in the Terraform state: /'
}

step "what is left with the tag project = $name"
for try in $(seq 20); do
  remaining=$(left)
  if [[ -z $remaining ]]; then
    echo "nothing"
    # Without Terraform nobody has looked at its state, so this run is not green.
    [[ -n $initialised ]]
    exit
  fi
  echo "try $try: still there"
  echo "$remaining"
  sleep 30
done
echo "::error::resources of the demo are left, listed above"
exit 1
