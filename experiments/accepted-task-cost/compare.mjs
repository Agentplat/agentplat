import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { reconcile } from "./calculate.mjs";

// Value rework separately. A ledger must exclude the time charged here.
export function compare({ baseline, candidate, microsPerHour }) {
  assert.ok(
    Number.isSafeInteger(microsPerHour) && microsPerHour > 0,
    "Invalid hourly rate",
  );
  const cost = (arm) => {
    const summary = reconcile(arm.ledger);
    assert.ok(summary.reconciled, "Unreconciled ledger");
    assert.ok(
      Number.isSafeInteger(arm.reworkSeconds) && arm.reworkSeconds >= 0,
      "Invalid rework duration",
    );
    return summary;
  };
  const a = cost(baseline);
  const b = cost(candidate);
  const outcomes = (arm) =>
    new Map(arm.ledger.cases.map((c) => [c.id, c.outcome]));
  assert.deepEqual(
    outcomes(baseline),
    outcomes(candidate),
    "Compare the same cases and terminal outcomes",
  );
  if (
    !a.accepted ||
    baseline.gatesPassed !== true ||
    candidate.gatesPassed !== true
  )
    return {
      eligible: false,
      accepted: a.accepted,
      reason: !a.accepted ? "no_acceptance" : "missing_gate",
    };

  const premium = b.totalMicros - a.totalMicros;
  const saved = baseline.reworkSeconds - candidate.reworkSeconds;
  // Compare integer amounts before rounding the per-acceptance display.
  const net = BigInt(saved) * BigInt(microsPerHour) - BigInt(premium) * 3600n;
  return {
    eligible: true,
    submitted: a.submitted,
    accepted: a.accepted,
    baselineCostPerAcceptedMicros: a.costPerAcceptedMicros,
    candidateCostPerAcceptedMicros: b.costPerAcceptedMicros,
    breakEvenSecondsPerAccepted: (premium * 3600) / microsPerHour / a.accepted,
    savedSecondsPerAccepted: saved / a.accepted,
    netMicrosPerAccepted: Number(net) / 3600 / a.accepted,
    result: net > 0n ? "candidate" : net < 0n ? "baseline" : "tie",
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const file = process.argv[2];
  if (file) {
    const input = JSON.parse(await readFile(file, "utf8"));
    assert.equal(input.schemaVersion, 1);
    assert.ok(["synthetic", "pilot-ledger"].includes(input.evidenceClass));
    console.log(
      JSON.stringify(
        { evidenceClass: input.evidenceClass, ...compare(input) },
        null,
        2,
      ),
    );
  } else {
    const { ledger } = JSON.parse(
      await readFile(new URL("./synthetic.json", import.meta.url), "utf8"),
    );
    const coordinated = structuredClone(ledger);
    // Two accepted tasks at a synthetic USD 0.60 coordination premium each.
    coordinated.sharedMicros.operations += 1_200_000;
    coordinated.accountedMicros.operations += 1_200_000;
    for (const [scenario, seconds] of [
      ["normal", 60],
      ["revision", 144],
      ["interrupted", 240],
    ]) {
      console.log(
        JSON.stringify({
          evidenceClass: "synthetic",
          scenario,
          ...compare({
            microsPerHour: 30_000_000,
            baseline: { ledger, reworkSeconds: seconds, gatesPassed: true },
            candidate: {
              ledger: coordinated,
              reworkSeconds: 0,
              gatesPassed: true,
            },
          }),
        }),
      );
    }
  }
}
