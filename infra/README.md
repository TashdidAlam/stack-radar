# The demo on AWS

## Once, before the first demo

You need the AWS CLI logged in with administrator rights, and Terraform 1.17. To open the portal of a demo you also need kubectl.

The AWS account must already have the login of GitHub: the OIDC provider `token.actions.githubusercontent.com` with the audience `sts.amazonaws.com`. It is shared with other projects. `infra/setup` only reads it.

With a profile from `aws login`, name it before you run `terraform`:

```
export AWS_PROFILE=<name>          # Linux, macOS
$env:AWS_PROFILE="<name>"          # Windows PowerShell
```

1. In `infra/setup` run `terraform init`, then `terraform apply`. It makes the role `stack-radar-github` with its rights ([setup/rights.tf](setup/rights.tf)) and the bucket for Terraform. Keep the file `terraform.tfstate` it writes there.
2. On GitHub, under Settings, Environments, make the environment `aws`. Allow only the branch `main`. Add no required reviewers: the destroy job would wait for them while the cluster costs money.
3. In that environment add the secret `AWS_ROLE_ARN` with the `role_arn` that step 1 printed.

The region is `eu-central-1`. For another one, use `terraform apply -var region=...` in step 1 and set the repository variable `AWS_REGION` to the same.

## A demo

Under Actions, run **Demo on EKS** with the hours. It costs about 0.21 USD an hour.

The portal has no public address. When the job **Create and test** is green, open a tunnel from your laptop, in this repository, in Git Bash on Windows or a shell on Linux:

```
export AWS_PROFILE=<name>
bash infra/tunnel.sh
```

It prints the link, `http://127.0.0.1:8080`. For another port set `WEB_PORT`, for another region `AWS_REGION`. Leave it running, and run it again if the tunnel drops.

The script gives your own AWS login access to the namespace `radar` of the cluster, with the AWS access policy `AmazonEKSEditPolicy`, the smallest one that allows port-forward. In that namespace it also lets you change things and read the secrets. The access goes away with the cluster.

Cancel the run to destroy everything sooner. If something is left anyway, run **Destroy the demo**. Both are red as long as anything with the tag `project = stack-radar` is left, apart from what step 1 made.

If GitHub may not log in ("Not authorized to perform sts:AssumeRoleWithWebIdentity"), look up the `userName` of that event in AWS CloudTrail and pass it: `terraform apply -var 'subjects=["..."]'`.

## Afterwards

When no demo is planned any more: `terraform destroy` in `infra/setup`. The shared login of GitHub stays.
