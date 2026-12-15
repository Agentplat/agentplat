# npm publication policy

AgentPlat uses [release-level OIDC](../../.github/workflows/release-direct.yml)
for coordinated stable publication. The [stable distribution history](../releases/stable-history.json)
records the actual method, source commit, package count, workflow run and known
manifest digest for each 1.x release. The [1.12.0 distribution record](../releases/1.12.0-distribution.md)
links the verified 71-package manifest and archive. The 1.4.0 record identifies
its two interactive package bootstraps.

The publishing job uses the `npm-release` protected environment and a single
approval of the exact prepared cohort. npm trusts that workflow/environment
identity with direct publication permission. Account 2FA stays enabled, and
the workflow uses short-lived OIDC credentials. The separate
[historical stage-only policy](npm-release-security.md) applies to
[release.yml](../../.github/workflows/release.yml) and `npm-production`, where
npm requires individual approval of staged bytes with 2FA.

## Execution and checks

1. Manual dispatch is restricted to the owner's immutable GitHub identity, both
   initial actor and rerun actor, on `main`. Dry-run is the default. Non-dry runs
   also require the repository enablement flag.
2. An unprivileged job installs the frozen lockfile, performs the public and
   dependency audits, builds, tests and checks the selected release scope. Full
   scope retains the existing complete checks, PostgreSQL faults, soak and adapter
   benchmark. The exact packed tarballs are independently consumed before upload.
3. `npm-release` gates publication once for the whole prepared artifact. The owner
   may approve his own requested release, following the standing owner policy;
   no second person is required. Other accounts cannot initiate this profile.
4. The OIDC job installs no project dependencies and executes no build. It verifies
   the source commit, version, cohort, sizes, SHA-512, package identity and absence
   of lifecycle hooks for EVERY archive before publishing any. It refuses symlinks
   and extra or missing files. npm runs from an isolated directory with user/global
   configuration disabled, explicit public registry, `--ignore-scripts` and
   `--provenance`. Only the previously verified tarballs are passed to npm.
5. Existing versions are skipped only when their actual downloaded bytes, registry
   ECDSA signature, distribution tag, workflow provenance and source commit match
   this exact release. Any disagreement or registry uncertainty stops before new
   publication. Dependencies are published first, using the existing topological
   package ordering. A command failure stops before dependent packages.
6. Read-only verification checks public registry bytes, ECDSA signatures, provenance
   fields and tags, then exercises clean pnpm/npm consumers (including the durable
   PostgreSQL profile and Node 22). These results are required before announcing
   a completed release. Provenance fields come from npm's attestation endpoint;
   this verifier is not an independent implementation of Sigstore certificate /
   transparency-log verification.

npm has no atomic transaction spanning the coordinated packages. A network failure can leave
part of a cohort public. Rerun the SAME original workflow/commit/artifact; the
publisher verifies existing versions rather than rebuilding, republishing or
silently repairing tags. A mismatched existing version requires investigation.
The progress report is diagnostic; registry evidence determines resume behavior.

## Required configuration and release record

- `npm-release` requires the repository owner as its exact reviewer, allows
  owner self-approval and disables administrator bypass. Its only deployment
  rule is the protected `main` branch. The workflow verifies the original and
  rerun actor identities and checks branch protection.
- The npm trusted publisher for each admitted package must match organization
  `Agentplat`, repository `agentplat`, workflow `release-direct.yml` and
  environment `npm-release`, with direct publish permission. The historical
  stage-only relationship uses its own workflow and environment.
- Check prerequisites with
  `AGENTPLAT_NPM_RELEASE_MODE=direct node scripts/verify-npm-release-governance.mjs`.
  The [governance verifier](../../scripts/verify-npm-release-governance.mjs)
  checks GitHub controls and the repository/environment gates. The gates
  are `AGENTPLAT_NPM_DIRECT_RELEASE_ENABLED` and
  `AGENTPLAT_NPM_DIRECT_PUBLISH_CONFIRMED`. Inspect npm trusted publisher
  settings separately when onboarding a package or changing a relationship.
- Review the [prepared manifest](../../scripts/prepare-npm-release-artifacts.mjs)
  `npm-release-artifacts-v1.json` and exact tarballs from the dry-run. The
  owner approval binds the reviewed source and artifact set to the protected
  job. Reconcile the workflow evidence with the dry-run manifest before
  announcing the cohort.
- After publication, the [registry verifier](../../scripts/verify-npm-release-provenance.mjs)
  and [clean consumer](../../scripts/verify-registry-consumer.mjs) must pass.
  Record the source, manifest digest, workflow run and any bootstrap
  exceptions. See the [distribution review commands](../releases/distribution-review.md)
  for local checks, release drafts and software citation.

The historical beta.9 cohort used staging and remained partially public.
The unpublished beta.10 candidate was superseded by 1.0.0. Keep their
original source references and immutable published versions.

## Disable / rollback

Set `AGENTPLAT_NPM_DIRECT_RELEASE_ENABLED=false` to block new direct runs. Cancel
any still-running publication separately: changing a variable cannot undo a job
already underway. Revoke the `release-direct.yml` publisher relationships if
required. Already-public npm versions are immutable and are not rolled back.
The legacy staged workflow remains available for a separately prepared cohort.

## Validation and sources

Tests cover disabled flags, foreign actors/workflows/branches, incomplete archives,
changed bytes, lifecycle scripts, symlinks, dependency order/cycles, publication
failure, exact reruns and altered signatures/provenance/tags. Simulated publisher
calls never contact npm for writes. The cryptographic byte/signature reader was
also checked read-only against already-public beta.9 packages. See the stable
release records for results from completed direct publications.

- [npm trusted publishing and allowed actions](https://docs.npmjs.com/trusted-publishers/)
- [npm staged publishing](https://docs.npmjs.com/staged-publishing/)
- [npm registry signature format](https://docs.npmjs.com/about-registry-signatures/)

## Artifact package authentication probe

Dispatch `release-direct.yml` on protected `main` with
`validate_artifact_oidc=true`, `dry_run=true` and `dist_tag=latest` to exchange
GitHub OIDC for only `@agentplat/artifacts` and `@agentplat/artifacts-postgres`.
This mode skips preparation and publication, retains the `npm-release` approval,
and requires the same owner identity and enablement guards as direct release.
The fixed package list cannot be expanded by dispatch inputs. Credentials stay
in process memory and are excluded from logs and the retained JSON report.

A successful exchange proves npm accepts the workflow/environment identity for
these packages. It does not prove direct-publish permission, provenance generation,
or a successful publication, and does not test the separate stage-only publisher.
The interactive bootstrap versions remain immutable and are not republished.

## 1.4.0 interactive bootstrap evidence

The owner authorized the initial `@agentplat/artifacts@1.4.0` and
`@agentplat/artifacts-postgres@1.4.0` publications from the exact tarballs of
protected dry-run [39854878760](https://github.com/Agentplat/agentplat/actions/runs/39854878760),
source `acb64cad435987484eab7835d8674681ee2e7c75`, manifest digest
`sha256-e2WzUPN6jmUwA0YUyNjBKfbhipDAQKL8ORAWWj8KjLM=`. Both were published
interactively with owner 2FA because new package names require bootstrap.

`scripts/npm-bootstrap-evidence.mjs` pins only these two exact versions, sizes
and SHA-512 values. The direct publisher and verifier may recognize this evidence
instead of CI provenance only when the fresh cohort contains those identical
bytes and npm still serves `latest=1.4.0`. ECDSA registry signature and downloaded
byte checks remain mandatory. Different package names, versions, bytes, tags,
and stage-only verification never receive this exception. Any supplied attestation
must pass normal provenance checks. There is no environment override or wildcard.

These two packages are recorded as interactive bootstrap publications, never as
CI-provenance publications. All remaining 1.4.0 packages must be published through
the protected OIDC workflow and retain its normal source/provenance checks.
The owner subsequently authorized publication of the remaining full 1.4.0 cohort,
including AgentPlat Planner. No existing package version is overwritten.
