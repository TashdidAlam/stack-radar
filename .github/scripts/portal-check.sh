#!/usr/bin/env bash
# Installs the chart with the made-up feeds of the browser tests into a new namespace
# and checks it. Runs on kind for every pull request and on EKS in the demo.
#
# Needs SERVICES_IMAGE and WEB_IMAGE, and in web/ the packages and Chromium.
# INTERNET is an address outside the cluster, NAMESPACE the namespace to create.
set -euo pipefail
cd "$(dirname "$0")/../.."
ns=${NAMESPACE:-radar-test}
internet=${INTERNET:-1.1.1.1}
k() { kubectl --namespace "$ns" "$@"; }

kubectl create namespace "$ns"
k create configmap feeds --from-file=web/tests/portal/feeds.py --from-file=services/tests/feedserver.py
# shellcheck disable=SC2016  # envsubst wants the name, not the value
envsubst '$SERVICES_IMAGE' < .github/scripts/feeds.yaml | k apply -f -
k rollout status deployment/feeds --timeout=3m

echo "== one helm install; stories at most 5 minutes later"
start=$(date +%s)
helm install radar chart --namespace "$ns" \
  --set images.services="$SERVICES_IMAGE" --set images.web="$WEB_IMAGE" \
  --set matcher.replicas=2 --set-file sources=web/tests/portal/sources.yaml
k rollout status deployment/web --timeout=5m
k port-forward service/web 8080:80 >/dev/null &
forward=$!
trap 'kill "$forward" 2>/dev/null || true' EXIT
until stories=$(curl -sf http://localhost:8080/api/stories | jq '.stories | length') && ((stories > 0)); do
  (($(date +%s) - start < 300)) || { echo "no stories 5 minutes after the install"; exit 1; }
  sleep 5
done
echo "$stories stories after $(($(date +%s) - start)) seconds"
for part in db api matcher; do k rollout status "deployment/$part" --timeout=3m; done

echo "== the scheduled fetcher does not overlap itself, and its job runs"
[[ $(k get cronjob fetcher -o jsonpath='{.spec.concurrencyPolicy}') == Forbid ]]
k create job fetcher-by-schedule --from=cronjob/fetcher
k wait job/fetcher-first job/fetcher-by-schedule --for=condition=complete --timeout=3m

echo "== connections"
db=$(k get service db -o jsonpath='{.spec.clusterIP}')
api=$(k get service api -o jsonpath='{.spec.clusterIP}')
expect() { # open|closed from-deployment host port
  local result
  if [[ $2 == web ]]; then
    # shellcheck disable=SC2016  # the shell in the pod fills in $0 and $1
    result=$(k exec deployment/web -- sh -c 'nc -z -w 5 "$0" "$1" && echo open || echo closed' "$3" "$4" 2>/dev/null)
  else
    result=$(k exec "deployment/$2" -- python -c '
import socket, sys
try:
    socket.create_connection((sys.argv[1], int(sys.argv[2])), 5)
    print("open")
except OSError:
    print("closed")' "$3" "$4")
  fi
  echo "$2 -> $3:$4 is $result, must be $1"
  [[ $result == "$1" ]]
}
# The first three show that the addresses are there and that each way of trying can
# connect, so that "closed" below means a rule.
expect open matcher "$internet" 443
expect open api "$db" 5432
expect open web "$api" 8000
expect closed api "$internet" 443
expect closed web "$internet" 443
expect closed web "$db" 5432
# feeds has no rule for its own traffic: only the rules on the database stop it.
expect closed feeds "$db" 5432

echo "== nothing runs as root"
k get pods -o json | jq -e '
  .items | length > 0 and all(.spec |
    .securityContext.runAsNonRoot == true and .securityContext.runAsUser > 0 and
    all((.containers + (.initContainers // []))[];
      .securityContext.runAsNonRoot != false and .securityContext.runAsUser != 0))'

echo "== the browser tests"
cd web
BASE_URL=http://localhost:8080 npx playwright test -c tests/portal/playwright.config.ts
