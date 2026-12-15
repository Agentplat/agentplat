import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { compare } from "../experiments/accepted-task-cost/compare.mjs";

async function fixture() {
  const { ledger } = JSON.parse(
    await readFile(
      new URL(
        "../experiments/accepted-task-cost/synthetic.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const candidate = structuredClone(ledger);
  candidate.sharedMicros.operations += 1_200_000;
  candidate.accountedMicros.operations += 1_200_000;
  return {
    baseline: { ledger, gatesPassed: true, reworkSeconds: 144 },
    candidate: { ledger: candidate, gatesPassed: true, reworkSeconds: 0 },
    microsPerHour: 30_000_000,
  };
}

test("failed and abandoned attempts count, but only accepted work amortizes the premium", async () => {
  const pair = await fixture();
  const tie = compare(pair);
  assert.equal(tie.submitted, 4);
  assert.equal(tie.accepted, 2);
  assert.equal(tie.baselineCostPerAcceptedMicros, 327_000);
  assert.equal(tie.breakEvenSecondsPerAccepted, 72);
  assert.equal(tie.result, "tie");
  pair.baseline.reworkSeconds = 60;
  assert.equal(compare(pair).netMicrosPerAccepted, -350000);
  pair.baseline.reworkSeconds = 240;
  assert.equal(compare(pair).netMicrosPerAccepted, 400000);
  pair.candidate.gatesPassed = false;
  assert.equal(compare(pair).reason, "missing_gate");
  assert.equal(compare(pair).result, undefined);
});

test("reject mismatched outcomes, missing reconciliation and invalid prices", async () => {
  const pair = await fixture();
  assert.throws(() => compare({ ...pair, microsPerHour: 0 }), /hourly/);
  pair.candidate.ledger.cases[0].outcome = "failed";
  assert.throws(() => compare(pair), /same cases/);
  for (const arm of [pair.candidate, pair.baseline])
    for (const row of arm.ledger.cases) row.outcome = "failed";
  assert.equal(compare(pair).reason, "no_acceptance");
  pair.candidate.ledger.accountedMicros.review++;
  assert.throws(() => compare(pair), /Unreconciled/);
});
