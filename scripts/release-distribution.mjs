import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repository = "https://github.com/Agentplat/agentplat";
const registry = "https://registry.npmjs.org";
const packagePath = "@agentplat%2fframework";
const root = fileURLToPath(new URL("../", import.meta.url));
const read = (file) => readFile(path.join(root, file), "utf8");
const history = async () => JSON.parse(await read("docs/releases/stable-history.json"));
const stableVersion = /^1\.\d+\.\d+$/u;

const maturityFile = "docs/component-maturity.md";
const reviewDirectory = "examples/npm-room-review";

// Source can be ahead of npm while a new cohort goes through CI.
export function renderPublishedCohort(text, release) {
  const start = "<!-- BEGIN PUBLISHED COHORT -->";
  const end = "<!-- END PUBLISHED COHORT -->";
  const before = text.indexOf(start);
  const after = text.indexOf(end);
  assert.ok(before >= 0 && after > before && text.lastIndexOf(start) === before &&
    text.lastIndexOf(end) === after, "Expected one published cohort section");
  const { version, packageCount, frameworkPublishedAt, run } = release;
  return text.slice(0, before) + [
    start,
    `[AgentPlat ${version}](https://doc.agentplat.com/releases/${version}) shipped ` +
      `**${packageCount} packages** under npm \`latest\` on ${frameworkPublishedAt.slice(0, 10)} UTC.`,
    `The [publication workflow](${repository}/actions/runs/${run}) verified registry bytes, signatures, provenance and clean installs.`,
    end,
  ].join("\n") + text.slice(after + end.length);
}

export function verifyReviewCohort(version, manifest, lock) {
  assert.deepEqual(lock.packages[""].dependencies, manifest.dependencies, "Review lockfile differs from the manifest");
  for (const [name, pin] of Object.entries(manifest.dependencies)) {
    if (!name.startsWith("@agentplat/")) continue;
    assert.equal(pin, version, `Review dependency ${name} must pin ${version}`);
    assert.ok(lock.packages["node_modules/" + name], `Missing ${name} in the review lockfile`);
  }
  for (const [location, pkg] of Object.entries(lock.packages)) {
    if (location.includes("node_modules/@agentplat/"))
      assert.equal(pkg.version, version, `Mixed review cohort at ${location}`);
  }
}

export async function verifyLocalDistribution() {
  const { schemaVersion, releases } = await history();
  assert.equal(schemaVersion, 1);
  assert.ok(releases.length);
  const changelog = await read("CHANGELOG.md");
  const headings = [...changelog.matchAll(/^## (1\.\d+\.\d+)$/gmu)].map((match) => match[1]);
  assert.deepEqual(headings, releases.map(({ version }) => version));
  assert.equal(new Set(headings).size, releases.length);

  const sorted = [...headings].sort((left, right) =>
    right.localeCompare(left, "en", { numeric: true }));
  assert.deepEqual(headings, sorted, "Stable release history must be newest first");

  for (const release of releases) {
    assert.match(release.version, stableVersion);
    assert.match(release.sourceCommit, /^[0-9a-f]{40}$/u);
    assert.match(release.run, /^\d+$/u);
    assert.equal(new Date(release.frameworkPublishedAt).toISOString(), release.frameworkPublishedAt);
    assert.match(release.upgradeNotes, /^docs\/releases\/[\w.-]+\.md$/u);
    assert.ok((await read(release.upgradeNotes)).trim());
    assert.ok(release.changes && release.upgrade);
    assert.ok(changelog.includes(
      `## ${release.version}\n\n${release.frameworkPublishedAt.slice(0, 10)} UTC · [Upgrade notes](${release.upgradeNotes})`,
    ));
    const sourceFile = (file) => JSON.parse(execFileSync(
      "git", ["show", `${release.sourceCommit}:${file}`], { cwd: root, encoding: "utf8" },
    ));
    assert.equal(sourceFile("packages/framework/package.json").version, release.version);
    assert.equal(sourceFile("config/public-packages.json").packages.filter(({ publish }) => publish).length,
      release.packageCount);
    assert.equal(release.method, release.version === "1.4.0"
      ? "direct-oidc-with-interactive-bootstrap"
      : "direct-oidc");
    if (release.manifestDigest !== null) {
      assert.match(release.manifestDigest, /^sha256-[A-Za-z0-9+/]{43}=$/u);
    }
  }

  const [latest] = releases;
  const notes = await read(latest.upgradeNotes);
  for (const field of [latest.sourceCommit, latest.run, latest.manifestDigest, String(latest.packageCount)]) {
    assert.ok(field && notes.includes(field), `Current release notes are missing ${field}`);
  }
  const policyFile = "docs/security/npm-direct-release.md";
  const policy = await read(policyFile);
  assert.ok(policy.includes(`(../${latest.upgradeNotes.slice("docs/".length)})`),
    "Publication policy must link the current release record");
  for (const [, target] of policy.matchAll(/\]\(([^\s)]+)\)/gu)) {
    if (target.startsWith("https://") || target.startsWith("#")) continue;
    await read(path.join(path.dirname(policyFile), target.split("#")[0]));
  }
  const direct = await read(".github/workflows/release-direct.yml");
  const stage = await read(".github/workflows/release.yml");
  assert.match(direct, /^    environment: npm-release$/mu);
  assert.match(stage, /^    environment: npm-production$/mu);
  assert.ok(direct.includes("node scripts/verify-npm-release-provenance.mjs"));
  assert.ok(!(await read("CITATION.cff")).includes("10.5281/zenodo.20564834"));
  return releases;
}

async function publicJson(url) {
  const response = await fetch(url, {
    redirect: "error",
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(15_000),
  });
  assert.ok(response.ok, `HTTP ${response.status} from ${url}`);
  return response.json();
}

export async function compareLatest(releases, get = publicJson) {
  const [npm, github] = await Promise.all([
    get(`${registry}/${packagePath}/latest`),
    get("https://api.github.com/repos/Agentplat/agentplat/releases/latest"),
  ]);
  assert.equal(npm.name, "@agentplat/framework");
  assert.match(npm.version, stableVersion);
  const githubVersion = github.tag_name?.replace(/^v/u, "");
  let tagCommit = null;
  if (githubVersion === npm.version) {
    // The commits endpoint resolves both lightweight and annotated tags.
    const tag = await get(`https://api.github.com/repos/Agentplat/agentplat/commits/${encodeURIComponent(github.tag_name)}`);
    tagCommit = tag.sha;
  }
  const expected = releases[0];
  return {
    npmLatest: npm.version,
    githubLatest: github.tag_name,
    recordedLatest: expected.version,
    tagCommit,
    expectedCommit: expected.sourceCommit,
    aligned: npm.version === expected.version && githubVersion === npm.version &&
      github.draft === false && github.prerelease === false && tagCommit === expected.sourceCommit,
  };
}

async function publicText(url) {
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(15000) });
  assert.ok(response.ok, `HTTP ${response.status} from ${url}`);
  return response.text();
}

// Run after the portal and website roll out. Never couple pre-release CI to
// network availability or require an unpublished source version in production.
export async function checkDeployed(release, get = publicText) {
  const { version, packageCount, sourceCommit } = release;
  const web = "https://agentplat.com";
  const docs = "https://doc.agentplat.com";
  const link = docs + "/releases/" + version;
  const [home, llms, context, docsContext, catalog, page] = await Promise.all(
    [web + "/", web + "/llms.txt", web + "/ai/context.md",
      docs + "/ai/context.md", docs + "/raw/public-api.json", link].map(url => get(url)),
  );
  const current = home.match(/<a\b[^>]*\bid="current-release"[^>]*>[^<]+<\/a>/gu) ?? [];
  assert.equal(current.length, 1, "Expected one current release link");
  assert.ok(current[0].includes(`href="${link}"`) &&
    current[0].includes(`>${version} verified release</a>`), "Website release mismatch");
  for (const [name, text] of [["llms.txt", llms], ["ai/context.md", context]]) {
    const sections = text.split(/^## /mu).filter(section => section.startsWith("Current release\n"));
    assert.equal(sections.length, 1, `Missing or duplicated release section in ${name}`);
    assert.ok(sections[0].includes(`[AgentPlat ${version}](${link})`), `Stale ${name}`);
  }
  assert.ok(docsContext.includes(`AgentPlat ${version}, ${packageCount} packages.`), "Stale portal context");
  assert.ok(page.includes(`AgentPlat ${version} verified distribution`), "Stale release page");
  const api = JSON.parse(catalog);
  assert.equal(api.version, version);
  assert.equal(api.sourceCommit, sourceCommit);
  assert.equal(api.packages.length, packageCount);
  assert.equal(new Set(api.packages.map(pkg => pkg.name)).size, packageCount);
  assert.ok(api.packages.every(pkg => pkg.version === version), "Mixed portal cohort");
}

export function citeSoftware({ version, frameworkPublishedAt, sourceCommit }) {
  return `AgentPlat contributors. (${frameworkPublishedAt.slice(0, 10)}). AgentPlat (${version}) [Software]. ${repository}/commit/${sourceCommit}`;
}

export function draftRelease(release) {
  const { version, frameworkPublishedAt, sourceCommit, run, packageCount, method } = release;
  const source = `${repository}/commit/${sourceCommit}`;
  return `# AgentPlat ${version} · release draft

The framework package was published to npm on ${frameworkPublishedAt.slice(0, 10)} UTC.
The source catalog for the coordinated release contains ${packageCount} packages.
[Source commit ${sourceCommit}](${source}) · [Publication workflow](${repository}/actions/runs/${run})

## Changes and upgrade

${release.changes}

${release.upgrade}
[Upgrade notes](${repository}/blob/main/${release.upgradeNotes})

## Integrity and provenance

- Publication used protected release-level OIDC${method.endsWith("bootstrap") ? " with two pinned interactive artifact-package bootstraps" : ""}.
- ${release.manifestDigest ? `Recorded manifest digest: \`${release.manifestDigest}\`.` : "The cohort manifest digest still needs to be recovered from the retained release evidence."}
- [Framework integrity and registry metadata](${registry}/${packagePath}/${version})
- [Framework provenance fields](${registry}/-/npm/v1/attestations/${packagePath}@${version})

Before posting, review the manifest and cohort verification results, check the
existing GitHub refs and obtain authorization for the exact release record and
any new ref.

## Software citation

${citeSoftware(release)}
`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [mode = "--check", version, ...extra] = process.argv.slice(2);
  assert.equal(extra.length, 0);
  const releases = await verifyLocalDistribution();
  const maturity = await read(maturityFile);
  const rendered = renderPublishedCohort(maturity, releases[0]);
  if (mode === "--write-maturity" && version === undefined) {
    await writeFile(path.join(root, maturityFile), rendered);
    process.exit(0);
  }
  assert.ok(rendered === maturity, "Run node scripts/release-distribution.mjs --write-maturity");
  verifyReviewCohort(releases[0].version,
    JSON.parse(await read(reviewDirectory + "/package.json")),
    JSON.parse(await read(reviewDirectory + "/package-lock.json")));
  assert.ok((await read(reviewDirectory + "/README.md")).includes(`published ${releases[0].version} packages`),
    "Update the npm Room review installation guide");
  if (mode === "--draft") {
    const selected = version ? releases.filter((release) => release.version === version) : releases;
    assert.ok(selected.length, `No release entry for ${version}`);
    process.stdout.write(selected.map(draftRelease).join("\n---\n\n"));
  } else if (mode === "--citation") {
    const release = releases.find((entry) => entry.version === version);
    assert.ok(release, `No release entry for ${version}`);
    console.log(citeSoftware(release));
  } else if ((mode === "--remote" || mode === "--deployed") && !version) {
    const result = await compareLatest(releases);
    if (mode === "--deployed") {
      await checkDeployed(releases[0]);
      result.websiteAndPortal = "verified";
    }
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.aligned ? 0 : 1;
  } else {
    assert.ok(mode === "--check" && !version, "Use --check, --write-maturity, --remote, --deployed, --draft [VERSION] or --citation VERSION");
    console.log(`Verified ${releases.length} stable distribution records`);
  }
}
