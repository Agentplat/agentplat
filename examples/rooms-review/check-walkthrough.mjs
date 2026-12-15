import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { scenarios } from "./scenarios.mjs";

const digest = (value) =>
  "sha256:" + createHash("sha256").update(JSON.stringify(value)).digest("hex");

// Check the specific first download in the proposal walkthrough. Never
// reproduce the participant's free text, identifiers or timestamps in output.
export function checkWalkthrough(receipt) {
  if (
    receipt?.schemaVersion !== 1 ||
    receipt.roomId !== "proposal" ||
    receipt.artifactId !== "proposal-draft" ||
    !Array.isArray(receipt.effects) ||
    receipt.effects.length ||
    !Array.isArray(receipt.decisions) ||
    receipt.decisions.length !== 5
  )
    throw new Error(
      "Expected the first proposal receipt with five decisions and no effects",
    );

  const expected = new Map([
    ["artifact:1", "needs_revision"],
    ["task:1", "rejected"],
    ["artifact:2", "needs_revision"],
    ["task:2", "rejected"],
    ["artifact:3", "approved"],
  ]);
  const ids = new Set();
  const weeks = [6, 4, 5];
  const sourceDigest = digest(scenarios.proposal.evidence);
  let denialTime, approvalTime;
  for (const row of receipt.decisions) {
    const version = row?.artifactVersion;
    const key = row?.targetType + ":" + version;
    const when = Date.parse(row?.decidedAt);
    if (
      !Number.isInteger(version) ||
      !expected.has(key) ||
      row.status !== expected.get(key) ||
      row.tenantId !== "local-review" ||
      row.roomId !== receipt.roomId ||
      row.decidedBy !== "proposal-reviewer" ||
      !Number.isFinite(when) ||
      typeof row.id !== "string" ||
      !row.id ||
      ids.has(row.id) ||
      row.source?.id !== "proposal-source" ||
      row.source.revision !== 1 ||
      row.source.digest !== sourceDigest ||
      row.contentDigest !== digest(scenarios.proposal.draft(weeks[version - 1]))
    )
      throw new Error("Unexpected decision, source or revision");
    ids.add(row.id);
    expected.delete(key);
    if (row.targetType === "artifact") {
      if (row.targetId !== receipt.artifactId || row.targetVersion !== version)
        throw new Error("Draft approval target mismatch");
      if (version === 3) approvalTime = when;
    } else {
      if (
        row.targetId !== "proposal-local-effect-" + version ||
        row.action !== "task.run.external_write"
      )
        throw new Error("Effect target mismatch");
      if (version === 2) {
        if (row.explicitDenial !== true)
          throw new Error(
            "Explicit denial cannot be established from this receipt",
          );
        denialTime = when;
      }
    }
  }
  if (denialTime > approvalTime) throw new Error("Approval precedes denial");
  return {
    deniedRevision: 2,
    approvedRevision: 3,
    effects: 0,
    restartVerified: false,
    humanParticipationVerified: false,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const receipt = JSON.parse(await readFile(process.argv[2], "utf8"));
    console.log(JSON.stringify(checkWalkthrough(receipt)));
  } catch {
    console.error(
      "Unable to verify the walkthrough. Check the first download, revisions and explicit denial marker.",
    );
    process.exitCode = 1;
  }
}
