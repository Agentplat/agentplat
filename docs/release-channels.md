# Release channels

AgentPlat uses one fixed version per coordinated release cohort.
This source tree coordinates **1.12.0** across **71 publishable packages**.
See the [public package catalog](../config/public-packages.json) for the
inventory. The [1.12.0 distribution record](https://doc.agentplat.com/releases/1.12.0)
reports that the full cohort was verified under npm `latest` at publication.
See the [stable changelog](../CHANGELOG.md) and [distribution history](releases/stable-history.json) for historical cohorts and source evidence.

Stable 1.x releases follow the [stability contract](stability.md). The `next`
tag is reserved for prereleases and can still point to an older preview.
Check the tag and version for each package before selecting a preview or
upgrading an application. Stable promotion requires successful
public checks, exact artifact verification, reference integration validation,
and clean registry consumers for the entire coordinated release.

For a new application, confirm that the packages you need have matching
`latest` versions in the registry. Save those versions exactly and commit the
lockfile. For an existing application, select the same exact release for every
AgentPlat dependency, including any already installed.

```sh
npm install --save-exact @agentplat/framework@latest @agentplat/rooms@latest @agentplat/rooms-postgres@latest
```

Configure optional integrations explicitly. Review the
[production and migration guide](production.md) and
[component maturity matrix](component-maturity.md) for deployment requirements.

## Historical preview observations

`0.3.0-alpha.4` was the coordinated Evidence and Trust preview. It added a scoped
Evidence lifecycle, deterministic multidimensional Trust Profiles,
policy-exact eligibility, contradiction, quarantine and recovery, while
retaining Alpha 1/2 Mesh and Alpha 3 Inference Control defaults and contracts.

Trust exposes a browser-safe root and pure `mesh-records` normalizers. Explicit
server-only adapters live at `@agentplat/mesh/trust` and
`@agentplat/inference-control/trust`. Only calls routed through those opt-in
adapters receive Trust filtering or restriction; direct Mesh, provider,
handler and dispatcher calls keep their existing behavior.

The session and browser APIs used `next` during preview. Their stable promotion
criteria included the Next.js reference controls, public contract tests, package
smoke tests, downstream validation and a stable API review.

New scoped packages can receive `latest` from npm on their first publication
even when published with `next`; npm does not permit removing the only
version's `latest` tag. This caveat applies to the first publication of
`@agentplat/trust`, as it did when the four Agent Mesh packages were introduced
in Alpha 1.

## Publication workflow

The [release-level OIDC profile](security/npm-direct-release.md) prepares a
verified cohort for one protected deployment approval. Update the source cohort
statement above when changing the workspace version or the publishable catalog.
Record registry verification after publication.
