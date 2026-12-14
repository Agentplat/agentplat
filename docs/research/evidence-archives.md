# Archive new research evidence

Keep receipts, reproducible commands, input identities and small results in
Git. Use this policy for new evidence payloads over 10 MiB and batches that
would put more than 50 MiB of new evidence in one change. Preserve the
existing tracked evidence and the commands that reproduce it.

Prepare one artifact per gzip stream. A study may first produce a single
distribution archive using its documented reproducible packaging command.

1. Record the full source commit and run the evidence generator. Record the
   generator command, input identities and tool versions in the study's record.
2. Compress the complete output with `gzip -n -c artifact > artifact.gz`.
   Calculate byte counts and SHA-256 for both files with `wc -c` and
   `shasum -a 256` (or `sha256sum`).
3. Give the compressed bytes a versioned location under the repository's
   approved public archival service, including the source commit or digest in
   the path. The evidence owner records a retention date beyond the study's
   review window, and verifies that the host can retain the exact version
   through that date. Use stable public URLs free of credentials or expiry
   tokens. Publication and hosting require the applicable owner authorization.
4. Record the receipt in Git next to the regeneration instructions. Run
   `node scripts/check-evidence-archive.mjs receipt.json artifact.gz` on the
   local artifact and again on a copy retrieved from the recorded location
   before accepting it as available. The verifier checks both the compressed
   file and the bytes produced by decompression. Record a retrieval check
   date and owner with the study.
5. To recover the original, download the recorded version, verify the receipt
   and decompress with `gzip -dc artifact.gz > recovered-artifact` in a
   scratch directory. Recheck its SHA-256 against the restored hash before
   using it. When the recovered output is a distribution archive, inspect
   its contents and extract it into an empty scratch directory.

The JSON receipt uses `schemaVersion` (1), `format` (gzip), `artifactId`
(a generic filename-safe identifier), `sourceCommit` (full Git object ID),
`archiveLocation` (version-specific HTTPS URL), `archivedOn` and
`retainThrough` (UTC calendar dates in YYYY-MM-DD form). The `compressed`
and `restored` objects each contain `bytes` and the lowercase hexadecimal
`sha256`. The archive verifier reads local files and does not contact the host.

Retest recovery before the retention date. Extend retention or publish a
replacement receipt that preserves the same checksum and references the
previous location. Record a lapsed or unavailable artifact explicitly in its
study evidence record.

## Measure source size

Run `node scripts/measure-source-size.mjs HEAD` from a Git checkout. The script
counts blob bytes in the selected tree and streams a tar and a compressed tar
to count archive bytes, without writing archive files. Archive timings include
Git traversal and compression on the current machine. Archive contents follow
Git's export rules.

On macOS arm64 with Git 2.50.1, revision
`435d96678a5c37ace34f900b79517af20c285877` had 7,782 blobs totaling
385,364,497 bytes. The tar stream was 392,355,840 bytes in 0.45 seconds.
The gzip tar stream was 91,684,356 bytes in 3.50 seconds. These timings are
single local runs with unconditioned filesystem caches. The
[standalone npm review](../../examples/npm-room-review/README.md) uses only
three source files and npm tarballs.

Git clone transfer is a separate measurement. To measure it, use a fresh
receiver and the actual Git transport, record shallow depth and tag settings,
and capture transferred pack bytes plus wall time. Report cache state and
whether checkout time was included. Local archive byte counts describe the
archive distribution, and omit Git protocol negotiation and history.
