#!/usr/bin/env bash
# Opens the portal of the running demo on this laptop, through a private tunnel.
# For Git Bash and Linux, with the AWS CLI and kubectl. AWS_PROFILE names the AWS
# login, AWS_REGION the region, WEB_PORT the port on this laptop.
set -uo pipefail
name=stack-radar # as in main.tf
region=${AWS_REGION:-eu-central-1}
port=${WEB_PORT:-8080}
namespace=radar
# The smallest AWS access policy that allows port-forward. The view policies only read.
policy=arn:aws:eks::aws:cluster-access-policy/AmazonEKSEditPolicy

die() { printf '%s\n' "$@" >&2; exit 1; }
# What AWS and kubectl say can name the account. None of it is shown unfiltered.
hide() { tr -d '\r' | sed -E "s/arn:[^[:space:]\"']+/(ARN)/g; s/[0-9]{12}/(account)/g"; }
# One AWS call. The answer is in $out, without the carriage returns of Windows.
ask() { out=$(aws "$@" --region "$region" --output text 2>"$dir/error" | tr -d '\r'); }
stop() { hide <"$dir/error" >&2; die "$@"; }

if ! [[ $port =~ ^[1-9][0-9]{0,4}$ ]] || ((port > 65535)); then die "WEB_PORT must be a port number."; fi
for tool in aws kubectl; do
  command -v "$tool" >/dev/null || die "$tool is not installed, or not on the PATH."
done

dir=$(mktemp -d) || die "No temporary folder."
# Git Bash: aws and kubectl are Windows programs and need a Windows path.
command -v cygpath >/dev/null && dir=$(cygpath -m "$dir")
forward=
# shellcheck disable=SC2317  # the trap calls it
close() {
  [[ -z $forward ]] || kill "$forward" 2>/dev/null
  wait
  rm -rf "$dir"
}
trap close EXIT
trap 'exit 130' INT TERM HUP

ask sts get-caller-identity --query Arn ||
  stop "No AWS login. Run \"aws login\", set AWS_PROFILE and run this again."
who=$out

if ! ask eks describe-cluster --name "$name" --query cluster.status; then
  grep -q ResourceNotFoundException "$dir/error" &&
    die "There is no cluster in $region. Start \"Demo on EKS\" first, or set AWS_REGION."
  stop "AWS could not be asked for the cluster."
fi
[[ $out == ACTIVE ]] || die "The cluster is $out. Run this again when it is ACTIVE."

case $who in
  arn:*:iam::*:user/* | arn:*:iam::*:root) principal=$who ;;
  arn:*:sts::*:assumed-role/*)
    # Access is given to the role, with its path, not to this session.
    role=${who#*:assumed-role/}
    ask iam get-role --role-name "${role%%/*}" --query Role.Arn || stop "Your IAM role could not be read."
    principal=$out
    ;;
  *) die "This kind of AWS login can't be given access to a cluster. Use an IAM user or role." ;;
esac

echo "Giving your AWS login access to the namespace $namespace..."
if ! ask eks create-access-entry --cluster-name "$name" --principal-arn "$principal" --tags "project=$name" &&
  ! grep -q ResourceInUseException "$dir/error"; then
  [[ $who != *:root ]] || stop "AWS gave the root user no access. Use an IAM user or role."
  stop "The access entry could not be made. Your AWS login needs administrator rights."
fi
ask eks associate-access-policy --cluster-name "$name" --principal-arn "$principal" \
  --policy-arn "$policy" --access-scope "type=namespace,namespaces=$namespace" ||
  stop "The access policy could not be given."
# A kubeconfig of its own: ~/.kube/config stays as it is.
ask eks update-kubeconfig --name "$name" --kubeconfig "$dir/config" ||
  stop "The kubeconfig could not be written."

echo "Opening the tunnel..."
# New access takes a moment to work, so this is tried for a while.
end=$((SECONDS + 90))
while :; do
  : >"$dir/log"
  limit=$((SECONDS + 70)) # kubectl itself waits a minute for the pod
  kubectl --kubeconfig "$dir/config" --namespace "$namespace" \
    port-forward --address 127.0.0.1 service/web "$port:80" >"$dir/log" 2>&1 &
  forward=$!
  until grep -q "Forwarding from" "$dir/log" || ! kill -0 "$forward" 2>/dev/null || ((SECONDS >= limit)); do
    sleep 1
  done
  grep -q "Forwarding from" "$dir/log" && break
  kill "$forward" 2>/dev/null
  wait "$forward"
  forward=
  grep -qi "unable to listen" "$dir/log" && die "Port $port is not free. Set WEB_PORT to another one."
  if ((SECONDS >= end)); then
    hide <"$dir/log" >&2
    die "The tunnel did not open. If the demo is still starting, run this again."
  fi
  sleep 5
done

echo "The portal is at http://127.0.0.1:$port"
echo "Leave this window open. Ctrl+C closes the tunnel."
wait "$forward"
forward=
hide <"$dir/log" | tail -n 3 >&2
die "The tunnel closed. Run this again."
