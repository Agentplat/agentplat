# Release inventory and test images

## Component and license inventory

Prepare an isolated npm reference project with exact registry dependencies on
every package in the verified release manifest. For example, run the following
from the isolated project directory after setting `RELEASE_MANIFEST` to the
absolute path of the verified manifest.

```sh
jq '{name: "agentplat-reference-inventory", version: "1.0.0", private: true,
     dependencies: (.artifacts | map({key: .name, value: .version}) | from_entries)}' \
  "$RELEASE_MANIFEST" > package.json
```

Generate its lockfile with
npm 11 using `npm install --package-lock-only --lockfile-version=3 --omit=dev
--ignore-scripts --no-audit --no-fund --registry=https://registry.npmjs.org/`.
Use an isolated cache and distinct empty user/global npm config files. Preserve the
resulting lockfile to reproduce the input resolution on later reviews.

```sh
node scripts/release-sbom.mjs RELEASE_ARTIFACT_DIR REFERENCE_PROJECT NEW_OUTPUT_DIR
```

The declared CycloneDX view reads each verified tarball's package manifest,
including declared dependency specifications and license text as supplied by
the package. The reference CycloneDX view uses npm's lockfile inventory for
the full-cohort consumer on the recorded platform. It represents the locked
graph, including optional resolutions according to npm's lockfile SBOM rules.
License metadata comes from the packages or lockfile. It is evidence of
declarations, with absent metadata left unknown. npm adds document-generation metadata to the CycloneDX output.
The evidence receipt binds
both inventories and the reference inputs to the manifest digest and source
commit. Review and authorize public attachment separately.

## Test service images

`node scripts/verify-ci-images.mjs` checks content pins and evidence collection
for PostgreSQL and Temporal services. CI stores the configured registry
reference, platform, local image configuration ID, workflow and checkout
commits, run attempt and test result as an artifact. The step collects records
after tests even when they fail, provided the runner started the services and
reached checkout.

`node scripts/verify-ci-images.mjs --refresh` queries Docker Hub and produces
JSON digest update proposals for the existing tags. Compare the proposed pins,
then run the same test jobs and compare their image evidence. Registered
experiments retain their own pinned versions and evidence rules.
