# Distribution review

The [stable release index](stable-history.json) records version-specific npm
publication dates for `@agentplat/framework`, the cohort package count from the
exact source catalog, and source commits and workflow runs from npm provenance.
Package timestamps can differ within a cohort. A null manifest digest means
that the digest has yet to be recovered and reviewed for this index.

```sh
node scripts/release-distribution.mjs --check
node scripts/release-distribution.mjs --remote
node scripts/release-distribution.mjs --deployed
node scripts/release-distribution.mjs --draft
node scripts/release-distribution.mjs --citation 1.12.0
```

When recording a published release, regenerate the component maturity header
with `node scripts/release-distribution.mjs --write-maturity`. Update the three
direct AgentPlat pins in `examples/npm-room-review/package.json`, its README
and the npm lockfile. Run a clean install and exercise approval and rejection.
The local check compares published pins, including transitive ones, with the
newest verified record. The workspace may be preparing a later version.

After both sites deploy, run `--deployed` to check the release link, AI
discovery documents, portal release page and API catalog against the same
record, along with the npm and GitHub checks. The command exits nonzero on a
mismatch. It reads public endpoints and does not change any deployment.

The local check requires Git history. The remote check reads npm and GitHub,
requires a stable GitHub latest release and checks that its tag resolves to
the source recorded for npm latest. Both checks report failures via exit code.
Drafts go to standard output for review. Check existing refs, recover missing
manifest evidence, review the edition's archive and workflow results and obtain
authorization before creating or changing GitHub release records or refs.

On a checkout of a release's exact source, use the retained Actions artifact
with the provenance verifier described in the [npm publication policy](../security/npm-direct-release.md).
Set `AGENTPLAT_SOURCE_COMMIT`, `AGENTPLAT_RELEASE_ARTIFACT_DIRECTORY`,
`AGENTPLAT_RELEASE_WORKFLOW_PATH=.github/workflows/release-direct.yml` and
`NPM_DIST_TAG=latest`. This verifies the registry tag's current value; historical
versions may have been superseded. The verifier checks npm signatures, bytes
and attestation fields. Full Sigstore certificate and transparency verification
requires separate tooling.
