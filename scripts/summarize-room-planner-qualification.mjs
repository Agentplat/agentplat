import {
  readFile,
  writeFile,
  mkdir,
  cp,
  lstat,
  mkdtemp,
  rm,
  realpath,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { isPathOutside } from "./public-audit-terminology.mjs";
const [previewArg, developmentId, holdoutId] = process.argv.slice(2);
if (
  !previewArg ||
  ![developmentId, holdoutId].every((id) =>
    /^\d{4}-\d{2}-\d{2}-[a-z0-9]{8}$/.test(id ?? ""),
  )
)
  throw Error(
    "Usage: node scripts/summarize-room-planner-qualification.mjs EXTERNAL_EVIDENCE_DIRECTORY DEVELOPMENT_ID HOLDOUT_ID",
  );
const preview = await realpath(previewArg);
if (!isPathOutside(await realpath(new URL("..", import.meta.url)), preview)) {
  throw Error("The evidence directory must be outside the public checkout");
}
async function resolveEvidencePath(path) {
  const resolved = await realpath(path);
  if (!isPathOutside(preview, resolved)) return resolved;
  throw Error("Evidence input resolves outside the custody directory");
}
const campaigns = [];
for (const id of [developmentId, holdoutId]) {
  const dir = await resolveEvidencePath(join(preview, "qualification", id));
  const readRecord = async (name) =>
    JSON.parse(
      await readFile(await resolveEvidencePath(join(dir, name)), "utf8"),
    );
  const [summary, , protocol, cohort] = await Promise.all(
    ["summary.json", "details.json", "protocol.json", "cohort.json"].map(
      readRecord,
    ),
  );
  campaigns.push({ id, dir, summary, protocol, cohort });
}
const [development, holdout] = campaigns;
if (development.cohort.cohortDigest !== holdout.cohort.cohortDigest)
  throw Error("Candidate changed between development and holdout");
for (const path of [
  "src/server/room-planner.ts",
  "src/server/agent-runtime.ts",
  "src/server/planner-policy.mjs",
]) {
  if (
    development.protocol.consumer.find((f) => f.path === path)?.sha256 !==
    holdout.protocol.consumer.find((f) => f.path === path)?.sha256
  )
    throw Error("Product logic changed before holdout");
}
const budget = JSON.parse(
  await readFile(
    await resolveEvidencePath(join(preview, "qualification-budget.json")),
    "utf8",
  ),
);
const cost = budget.calls.reduce((n, c) => n + (c.costMicros ?? 0), 0),
  reserved = budget.calls
    .filter((c) => c.status !== "completed")
    .reduce((n, c) => n + c.upperMicros, 0);
if (cost + reserved > budget.limitMicros || budget.overrun)
  throw Error("Qualification budget boundary violated");
const gateRows = campaigns.flatMap((c) => c.summary.pilotGates ?? []);
const qualified =
  gateRows.length === 10 &&
  gateRows.every(
    (g) =>
      g.businessComplete &&
      g.governedComplete &&
      g.correctionContinuity &&
      g.directWhenRequested !== false,
  ) &&
  reserved === 0;
const sha = (value) => createHash("sha256").update(value).digest("hex"),
  cohort = holdout.cohort;
const outputStem = `qualification-${developmentId}-${holdoutId}`;
const archiveFile = `${outputStem}.tar.gz`;
const archive = join(preview, archiveFile);
const stage = await mkdtemp(join(tmpdir(), "room-planner-evidence-"));
try {
  await mkdir(join(stage, "campaigns"));
  await mkdir(join(stage, "packages"));
  for (const c of campaigns)
    await cp(c.dir, join(stage, "campaigns", c.id), {
      recursive: true,
      async filter(path) {
        const status = await lstat(path);
        if (!status.isFile() && !status.isDirectory()) {
          throw Error(
            "Campaign archive inputs must be regular files or directories",
          );
        }
        return true;
      },
    });
  for (const p of cohort.packages) {
    if (!/^[a-z0-9][a-z0-9._-]*\.tgz$/u.test(p.artifact)) {
      throw Error("Invalid package artifact filename");
    }
    const bytes = await readFile(
      await resolveEvidencePath(
        join(preview, "cohorts", cohort.cohortDigest, p.artifact),
      ),
    );
    if (sha(bytes) !== p.sha256)
      throw Error("Frozen package artifact mismatch");
    await writeFile(join(stage, "packages", p.artifact), bytes);
  }
  await writeFile(join(stage, "budget.json"), JSON.stringify(budget, null, 2));
  await writeFile(
    join(stage, "README.txt"),
    `Restricted source qualification evidence.\nCandidate digest: ${cohort.cohortDigest}\nThe archive copies campaign inputs from the custody directory. Review disclosure separately.\nThe package and campaign records retain the scope of the source qualification.\n`,
  );
  execFileSync("python3", [
    "-c",
    `
import pathlib,hashlib,json,tarfile,gzip,sys,io,os
stage=pathlib.Path(sys.argv[1]);target=pathlib.Path(sys.argv[2]);entries=[]
for p in sorted(stage.rglob('*')):
 if p.is_file():entries.append({'path':str(p.relative_to(stage)),'sha256':hashlib.sha256(p.read_bytes()).hexdigest()})
(stage/'MANIFEST.json').write_text(json.dumps(entries,indent=2))
with os.fdopen(os.open(target,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600),'wb') as raw,gzip.GzipFile(fileobj=raw,mode='wb',mtime=0) as gz,tarfile.open(fileobj=gz,mode='w') as archive:
 for p in sorted(stage.rglob('*')):
  if not p.is_file():continue
  body=p.read_bytes();info=tarfile.TarInfo(str(p.relative_to(stage)));info.size=len(body);info.mode=0o644;info.mtime=0;archive.addfile(info,io.BytesIO(body))
`,
    stage,
    archive,
  ]);
} finally {
  await rm(stage, { recursive: true, force: true });
}
const archiveSha = sha(await readFile(archive));
const candidate = {
  schemaVersion: 1,
  profile: "agentplat-room-planner-source-pilot-v1",
  date: "2026-10-15",
  sourceHead: cohort.revision,
  dirtySource: cohort.dirty,
  cohortDigest: cohort.cohortDigest,
  distribution: "source-only",
  published: false,
  deploymentEnabled: false,
  qualifiedFor: qualified
    ? "controlled supplied-evidence pilot"
    : "not yet qualified",
  qualification: {
    developmentCampaignId: developmentId,
    holdoutCampaignId: holdoutId,
    sourceBoundary: holdout.summary.evidenceBoundary,
    archiveFile,
    archiveSha256: archiveSha,
    accountedCostMicros: cost,
    budgetLimitMicros: budget.limitMicros,
    reservedMicros: reserved,
  },
  packages: cohort.packages.map((p) => ({
    name: p.name,
    version: p.version,
    artifact: p.artifact,
    sha256: p.sha256,
  })),
};
await writeFile(
  join(preview, `${outputStem}.json`),
  JSON.stringify(candidate, null, 2) + "\n",
  { flag: "wx", mode: 0o600 },
);
console.log(
  JSON.stringify(
    {
      qualified,
      cohortDigest: cohort.cohortDigest,
      costUsd: cost / 1e6,
      archiveSha256: archiveSha,
    },
    null,
    2,
  ),
);
