# @agentplat/auth

Provider-neutral authentication, authorization, permission and tenant-resolution contracts.

## Installation

```sh
npm install --save-exact @agentplat/auth@latest
```

Use the same exact release version for every AgentPlat package in your application.
See the [release channels](https://github.com/Agentplat/agentplat/blob/main/docs/release-channels.md) for version selection.

The package includes deterministic local adapters for development and tests. Hosted Cognito, SSO and enterprise policy adapters are maintained separately.

The [OIDC integration reference](../../docs/getting-started/integration-controls.md#integrate-verified-identity)
uses an application-owned `AuthProvider` with JWT access tokens and an active
membership directory. The [example](./examples/oidc-auth.mjs) uses a configured
issuer, API audience, and trusted JWKS resolver with JOSE. Its synthetic tests
exercise human and service identities, expiration, key rotation and offboarding.
