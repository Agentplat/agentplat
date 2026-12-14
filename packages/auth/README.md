# @agentplat/auth

Provider-neutral authentication, authorization, permission and tenant-resolution contracts.

## Installation (developer preview)

Install the coordinated preview explicitly:

```sh
npm install @agentplat/auth@next
```

Keep all `@agentplat/*` packages on the same release version. npm's default
`latest` tag can point to an older preview. See the
[release channels](https://github.com/Agentplat/agentplat/blob/main/docs/release-channels.md)
for distribution status and version selection.

The package includes deterministic local adapters for development and tests. Hosted Cognito, SSO and enterprise policy adapters are maintained separately.

The [OIDC integration reference](../../docs/getting-started/integration-controls.md#integrate-verified-identity)
uses an application-owned `AuthProvider` with JWT access tokens and an active
membership directory. The [example](./examples/oidc-auth.mjs) uses a configured
issuer, API audience, and trusted JWKS resolver with JOSE. Its synthetic tests
exercise human and service identities, expiration, key rotation and offboarding.
