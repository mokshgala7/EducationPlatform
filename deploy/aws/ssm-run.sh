#!/usr/bin/env bash
# Runs a local shell script on an EC2 instance through Systems Manager (no SSH) and prints its output.
#   AWS_PROFILE=beyondsure AWS_REGION=ap-south-1 deploy/aws/ssm-run.sh <instance-id> <local-script> [args...]
# Example (deploy the API):
#   deploy/aws/ssm-run.sh <api-instance-id> deploy/aws/api-deploy.sh <ApiHostname> <PrivateBucketName>
# Set TAIL=<n> to print only the last n lines of the output.
set -euo pipefail
instance="$1"; script="$2"; shift 2
args=""
for a in "$@"; do args+=" $(printf '%q' "$a")"; done
payload=$(base64 < "$script" | tr -d '\n')
command="echo $payload | base64 -d > /tmp/ssm-run.sh && bash /tmp/ssm-run.sh$args; status=\$?; rm -f /tmp/ssm-run.sh; exit \$status"
params=$(python3 -c 'import json,sys; print(json.dumps({"commands":[sys.argv[1]],"executionTimeout":["1800"]}))' "$command")
id=$(aws ssm send-command --instance-ids "$instance" --document-name AWS-RunShellScript \
  --parameters "$params" --timeout-seconds 1800 --query Command.CommandId --output text)
while :; do
  sleep 5
  status=$(aws ssm get-command-invocation --command-id "$id" --instance-id "$instance" --query Status --output text 2>/dev/null || echo Pending)
  case "$status" in Pending|InProgress|Delayed) continue ;; esac
  break
done
out=$(aws ssm get-command-invocation --command-id "$id" --instance-id "$instance" --query StandardOutputContent --output text)
err=$(aws ssm get-command-invocation --command-id "$id" --instance-id "$instance" --query StandardErrorContent --output text)
if [ -n "${TAIL:-}" ]; then echo "$out" | tail -n "$TAIL"; else echo "$out"; fi
echo "--- errors"; echo "$err" | tail -n 20
echo "Status: $status"
[ "$status" = "Success" ]
