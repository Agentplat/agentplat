import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";

const directory = new URL("../.github/workflows/", import.meta.url);
const pinned = /^(postgres|temporalio\/auto-setup):([\w.-]+)@sha256:([a-f0-9]{64})$/u;
const references = new Map();
for (const name of (await readdir(directory)).sort()) {
  if (!/\.ya?ml$/u.test(name)) continue;
  const workflow = await readFile(new URL(name, directory), "utf8");
  const jobs = workflow.split(/^  [\w-]+:\s*$/mu);
  for (const job of jobs) {
    const images = [...job.matchAll(/^\s+image:\s+["']?((?:postgres|temporalio\/auto-setup):[^\s"'#]+)/gmu)];
    if (!images.length) continue;
    assert.ok(job.includes("uses: ./.github/actions/record-service-images"), `Missing image evidence in ${name}`);
    for (const [, reference] of images) {
      assert.match(reference, pinned, `Unpinned service image in ${name}`);
      const workflows = references.get(reference) ?? new Set();
      workflows.add(name);
      references.set(reference, workflows);
    }
  }
}
assert.ok(references.size, "No critical services found");

const [mode] = process.argv.slice(2);
assert.ok(process.argv.length <= 3 && (!mode || mode === "--refresh"), "Use --refresh to propose digest updates");
if (!mode) {
  console.log(`Verified ${references.size} pinned test service image references`);
} else {
  const proposals = [];
  for (const [reference, workflows] of references) {
    const [, name, tag, oldDigest] = reference.match(pinned);
    const repository = name === "postgres" ? "library/postgres" : name;
    const auth = new URL("https://auth.docker.io/token");
    auth.search = new URLSearchParams({ service: "registry.docker.io", scope: `repository:${repository}:pull` });
    const options = { redirect: "error", signal: AbortSignal.timeout(15_000) };
    const tokenResponse = await fetch(auth, options);
    assert.ok(tokenResponse.ok, `Cannot read Docker Hub token for ${name}`);
    const { token } = await tokenResponse.json();
    const manifest = await fetch(`https://registry-1.docker.io/v2/${repository}/manifests/${tag}`, {
      ...options,
      method: "HEAD",
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json",
      },
    });
    assert.ok(manifest.ok, `Cannot read Docker Hub manifest for ${name}:${tag}`);
    const digest = manifest.headers.get("docker-content-digest");
    assert.match(digest ?? "", /^sha256:[a-f0-9]{64}$/u);
    if (digest !== `sha256:${oldDigest}`) {
      proposals.push({ before: reference, after: `${name}:${tag}@${digest}`, workflows: [...workflows] });
    }
  }
  console.log(JSON.stringify(proposals, null, 2));
}
