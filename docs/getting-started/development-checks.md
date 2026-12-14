# Choose development checks

## Node and package managers

| Use | Requirement | Validation |
| --- | --- | --- |
| Build this source workspace | Node.js 22.13+ and Corepack running the root `packageManager` pin | Adoption CI uses Node 22.22.0 and main CI uses Node 24.20.0 |
| Run the npm Room review | Node.js 20.19.3+ and npm | Adoption CI exercises the minimum on published tarballs |
| Consume another published package | Use that version's `engines.node` and check its selected dependencies | Packed npm CI exercises Node 22.22.0. An absent `engines` field establishes no package-specific minimum |
| Use a specific adapter | Use the maximum of the declared Node floors in its dependency chain and check its service requirements | For example, `@agentplat/runner-hub` declares Node 22.13+, while many PostgreSQL adapters declare 20.19.3+ |

From the repository root, run `node scripts/dx-preflight.mjs source` before
installing. Match the Node directory on your PATH to the Corepack you intend
to use, and use `corepack pnpm` consistently. Install Corepack separately
when your Node distribution omits it. The first invocation may fetch the
pinned pnpm.

## Change profiles

These commands assume a frozen workspace install. Run the build for checks
that import package entry points. Main CI still runs the full `check` chain.

| Change | Local command or sequence | Extra prerequisites | Equivalent CI step and maintainer area | Local median |
| --- | --- | --- | --- | --- |
| Adoption docs | `corepack pnpm run verify:adoption-docs` | Built public packages | Adoption paths / verify:adoption-docs · documentation | 0.35 s |
| Agent Room domain and checkpoints | `node --test tests/rooms.test.mjs tests/rooms-checkpoints.test.mjs` | Built packages. Git history and services are unnecessary | CI / check / test:unit · Rooms | 0.13 s |
| Adoption contracts | `corepack pnpm run verify:adoption-unit` | Built packages and a loopback listener for the fake HTTP provider | Adoption paths / verify:adoption-unit · adoption and model adapters | 0.34 s |
| Persistent proposal, recovery and explicit action controls | `corepack pnpm run demo:rooms:prepare` followed by `corepack pnpm run verify:adoption-integration` | Dedicated PostgreSQL 16 database configured via `PG*` or `DATABASE_URL`, plus loopback | Adoption paths / prepare and verify:adoption-integration · Rooms API | 1.86 s |
| Release provenance | `node scripts/dx-preflight.mjs provenance` then `node --test tests/beta2-release-evidence.test.mjs` | Full Git checkout with release tags | CI / check / test:unit · release evidence | 0.20 s |
| Package or public type change | `corepack pnpm run type-check:public` and `corepack pnpm run verify:public-consumer` | Built public packages. Pack verification also needs full Git history and tags | CI / check and node22-npm-consumer · package distribution | Unmeasured |
| Full required verification | `corepack pnpm run check` | Full Git history, tags and the services declared by CI | CI / check · repository maintainers | Unmeasured |

Local medians use three sequential runs on macOS arm64 with Node 24.20.0,
Corepack 0.35.0 and pnpm 11.25.0, installed and built packages, and PostgreSQL
16.11 for persistence. The runs used this change on top of source commit
`435d96678a5c37ace34f900b79517af20c285877`. The persistent median covers
integration only. The three runs reused a disposable PostgreSQL cluster and
included the migration command every time. Install and build times are
measured separately. The adoption contracts command failed the fake provider
case with `listen EPERM` in a restricted environment and passed when loopback
was available. Adoption CI calls the same command.

Use `node scripts/dx-preflight.mjs loopback` for tests that open a local HTTP
listener. Use `node scripts/dx-preflight.mjs services` for TCP checks of the
configured PostgreSQL and Temporal endpoints. This probe reports connectivity.
Service-specific checks also need valid credentials, schema and version. For
PostgreSQL over a Unix socket, use `pg_isready` with the dedicated cluster's
settings. Git-backed checks include historical provenance, the packed alpha
compatibility baseline and persistent-memory bundle source identity.

## Conditional root tests

`test:unit` is the historical name of the root test glob. It includes unit,
provenance and conditional integration tests. Check the relevant CI step's
output for the commit under test.

| Conditional tests | Enablement | Where to verify |
| --- | --- | --- |
| Action control, admission and approval PostgreSQL cases (7) | Dedicated DB and `AGENTPLAT_POSTGRES_TEST=1` | CI / Verify standalone action control and independent consumers. Requires zero skips in its TAP report |
| Purpose support demo (2) | Dedicated DB and `AGENTPLAT_POSTGRES_TEST=1` | CI / Verify purpose governance and packed consumers. Requires zero skips and stores the contracts log with its run receipt |
| Memory-preview integrity cases (4) | Verified local `MEMORY_PREVIEW_BUNDLE` from `verify:memory-consumer` | CI / Verify persistent memory npm and pnpm consumers creates the input and runs the tests. The following step retains the verified preview by commit |
| Digest-pinned runner isolation (1) | Optional Docker Engine and exact locally present image, with `AGENTPLAT_DOCKER_ISOLATION_TEST=1` | Run `node --test tests/collective-statistical-registered-runner-worker.test.mjs` on a Docker host with the pinned image. Record the commit, image digest and TAP output |

Adapter package tests may have their own service gates. Their CI invocations
and enabled services are listed in [CI](../../.github/workflows/ci.yml).
