
## Setup tools

```
curl -fsSL https://get.pulumi.com | sh
```

```
# install azure-cli
```

## Deploy app


Check resources:
```
pnpm init
pulumi stack init dev
pulumi config set azure-native:location francecentral
pulumi preview
```

Deploy:
```
pulumi up
```

Undeploy:
```
pulumi destroy
```
