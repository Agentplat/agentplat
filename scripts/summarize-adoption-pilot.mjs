import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const slots = ["D01", "D02", "D03", "D04", "D05"];
const blank = () => ({ status: "pending" });

export function pilotTemplate(sourceCommit, packageVersion) {
  return {
    schemaVersion: 1,
    sourceCommit,
    packageVersion,
    slots: Object.fromEntries(slots.map((id) => [id, blank()])),
  };
}

function fields(record, expected) {
  assert.ok(record && typeof record === "object" && !Array.isArray(record));
  assert.deepEqual(Object.keys(record).sort(), expected.toSorted());
}

function duration(value) {
  assert.ok(Number.isSafeInteger(value) && value >= 0);
  return value;
}

// Never output free text, contact information, individual times or slot IDs.
export function summarizePilot(pilot) {
  fields(pilot, ["schemaVersion", "sourceCommit", "packageVersion", "slots"]);
  assert.equal(pilot.schemaVersion, 1);
  assert.match(pilot.sourceCommit, /^[0-9a-f]{40}$/);
  assert.match(pilot.packageVersion, /^\d+\.\d+\.\d+$/);
  fields(pilot.slots, slots);
  const counts = {
    pending: 0,
    withdrawn: 0,
    unavailable: 0,
    incomplete: 0,
    assisted: 0,
    overTime: 0,
    unaided: 0,
  };
  let npmWithinTarget = 0,
    npmObserved = 0;
  for (const id of slots) {
    const row = pilot.slots[id];
    if (["pending", "withdrawn", "unavailable"].includes(row?.status)) {
      fields(row, ["status"]);
      counts[row.status]++;
      continue;
    }
    fields(row, ["status", "consent", "npmSeconds", "milestones", "helped"]);
    assert.equal(row.status, "observed");
    assert.equal(row.consent, true);
    assert.equal(typeof row.helped, "boolean");
    if (row.npmSeconds !== null) {
      npmObserved++;
      if (duration(row.npmSeconds) <= 600) npmWithinTarget++;
    }
    assert.ok(Array.isArray(row.milestones) && row.milestones.length <= 4);
    const times = row.milestones.map(duration);
    assert.ok(times.every((n, i) => i === 0 || n >= times[i - 1]));
    if (times.length < 4) counts.incomplete++;
    else if (times[3] > 2700) counts.overTime++;
    else if (row.helped) counts.assisted++;
    else counts.unaided++;
  }
  return {
    sourceCommit: pilot.sourceCommit,
    packageVersion: pilot.packageVersion,
    planned: slots.length,
    counts,
    npmObserved,
    npmWithinTarget,
    outcome: counts.pending
      ? "pending"
      : counts.unaided >= 4
        ? "target_met"
        : "target_missed",
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const [arg, ...more] = process.argv.slice(2);
    assert.ok(arg && !more.length);
    if (arg === "--template") {
      const commit = execFileSync("git", ["rev-parse", "HEAD"], {
        encoding: "utf8",
        cwd: new URL("../", import.meta.url),
      }).trim();
      const pkg = JSON.parse(
        await readFile(
          new URL("../examples/npm-room-review/package.json", import.meta.url),
          "utf8",
        ),
      );
      console.log(
        JSON.stringify(
          pilotTemplate(commit, pkg.dependencies["@agentplat/rooms"]),
          null,
          2,
        ),
      );
    } else {
      const record = JSON.parse(await readFile(arg, "utf8"));
      console.log(JSON.stringify(summarizePilot(record), null, 2));
    }
  } catch {
    console.error(
      "Invalid pilot input. Use --template or supply the anonymous five-slot JSON record.",
    );
    process.exitCode = 1;
  }
}
