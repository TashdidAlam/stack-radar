#!/usr/bin/env bash
# Runs the 10,000-item test in the cluster and prints its output. Needs TEST_IMAGE.
set -euo pipefail
cd "$(dirname "$0")"
ns=radar-load
kubectl create namespace "$ns"
# shellcheck disable=SC2016
envsubst '$TEST_IMAGE' < loadtest.yaml | kubectl --namespace "$ns" apply -f -
phase=
for _ in $(seq 360); do
  phase=$(kubectl --namespace "$ns" get pod loadtest -o jsonpath='{.status.phase}')
  [[ $phase == Succeeded || $phase == Failed ]] && break
  sleep 5
done
kubectl --namespace "$ns" logs loadtest -c test
echo "the test pod ended as: $phase"
[[ $phase == Succeeded ]]
