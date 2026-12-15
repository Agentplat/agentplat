# Stability and maintenance

Version 1.0.0 was the first coordinated stable release. This policy applies to
published 1.x versions. See [release channels](release-channels.md) for the
current stable cohort.

## Public compatibility contract

Each coordinated release publishes its packages at one shared version. The npm
compatibility surface covers the packages admitted to that release.
The supported API consists of their package.json export entry points, exported
TypeScript contracts and documented behavior. Internal source paths, examples,
research scripts and undocumented implementation details are outside that API.

Within 1.x, patches fix defects without intentionally breaking supported
contracts. Minor releases add compatible functionality and deprecations.
Removing exports, incompatible type or behavior changes, or requiring an
incompatible persistence/protocol migration requires a new major release.
Deprecations include an alternative and migration instructions before removal.
Security fixes describe any necessary behavior changes in release notes.

Persisted data and protocol versions retain their documented compatibility
rules. Back up before migrations; a successful package install does not prove
that a database downgrade is safe. Consumers should upgrade the coordinated
package set together and retain a lockfile.

## Experimental capabilities

AgentPlat Agent Morphogenesis, including its V1–V8 entry points and associated
opt-in integrations, remains experimental in operational maturity. Simulation,
research evaluation and features explicitly marked experimental or research-only
are not promises of production reliability. Their public exports still receive
the 1.x compatibility protection above; experimental status is not permission
to silently break a stable package.

The component maturity matrix and frozen evidence baseline continue to describe
what has actually been exercised. Stable versioning is a maintainer commitment
to compatibility, not a claim that every adapter combination or deployment scale
has been validated.

## Maintenance and support

Report reproducible defects through repository issues and follow SECURITY.md
for security reports. Fixes target the current 1.x release; support for older
patch versions and prereleases is not promised. There is no response-time SLA
or implied commercial support. Release notes identify migrations and supported
runtime changes. Future retirement of the 1.x line will be announced explicitly.

See [production deployment](production.md), [component maturity](component-maturity.md)
and [release channels](release-channels.md).

## Executable compatibility checks

After building the workspace, run `corepack pnpm run verify:stable1-compatibility`.
The check preserves the 1.0.0 reference and compares each recorded stable
release surface with the current declarations. It compiles public TypeScript
fixtures from those revisions against the current workspace packages with
dependency declaration checking enabled. Append each verified release's source
commit to the stable 1.x history in `scripts/stable1-release-history.mjs`. The
surface check resolves re-exports within each release, distinguishes declared
values from type-only names, and preserves browser entry points and import
side-effect declarations. The pack check also compares those values with
the exports imported from the tarballs. Compile-time fixtures protect specific
signatures, including calls to `createCollective` through `@agentplat/framework`.

Run `corepack pnpm run verify:model-consumer` and
`corepack pnpm run verify:a2a-consumer` to check independent consumers installed
from local tarballs. The model consumer executes the cache and Chrome adapter
tests in Node and checks the browser declarations and bundle separately. Set
`AGENTPLAT_CHROME_BIN` to run the bundle in Chrome with a synthetic Prompt API.
The A2A consumer checks its PostgreSQL and optional entry point declarations
with dependency checking enabled.
