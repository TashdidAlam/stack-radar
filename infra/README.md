# The demo on AWS

## Once, before the first demo

You need the AWS CLI logged in with administrator rights, and Terraform 1.17.

1. In `infra/setup` run `terraform init`, then `terraform apply`. It makes the login of GitHub, the role `stack-radar-github` with its rights ([setup/rights.tf](setup/rights.tf)) and the bucket for Terraform. Keep the file `terraform.tfstate` it writes there. If the account already has a login for GitHub, first run `terraform import aws_iam_openid_connect_provider.github arn:aws:iam::<account>:oidc-provider/token.actions.githubusercontent.com`.
2. On GitHub, under Settings, Environments, make the environment `aws`. Allow only the branch `main`. Add no required reviewers: the destroy job would wait for them while the cluster costs money.
3. In that environment add the secret `AWS_ROLE_ARN` with the `role_arn` that step 1 printed.

The region is `eu-central-1`. For another one, use `terraform apply -var region=...` in step 1 and set the repository variable `AWS_REGION` to the same.

## A demo

Under Actions, run **Demo on EKS** with your public IPv4 address and the hours. The summary of the run shows the address of the portal. It costs about 0.25 USD an hour.

Cancel the run to destroy everything sooner. If something is left anyway, run **Destroy the demo**. Both are red as long as anything with the tag `project = stack-radar` is left, apart from what step 1 made.

If GitHub may not log in ("Not authorized to perform sts:AssumeRoleWithWebIdentity"), look up the `userName` of that event in AWS CloudTrail and pass it: `terraform apply -var 'subjects=["..."]'`.

## Afterwards

When no demo is planned any more: `terraform destroy` in `infra/setup`.
