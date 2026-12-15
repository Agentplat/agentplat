import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const categories = ["compute", "storage", "review", "retries", "operations"];
const outcomes = new Set(["accepted", "rejected", "abandoned", "failed"]);

function count(value, label) {
  assert.ok(Number.isSafeInteger(value) && value >= 0, `Invalid ${label}`);
  return value;
}

function costs(value) {
  assert.deepEqual(
    Object.keys(value).sort(),
    categories.toSorted(),
    "Cost categories differ",
  );
  return Object.fromEntries(
    categories.map((category) => [category, count(value[category], category)]),
  );
}

function total(byCategory) {
  return count(
    Object.values(byCategory).reduce((sum, value) => sum + value, 0),
    "total cost",
  );
}

function report(submitted, accepted, byCategory) {
  const totalMicros = total(byCategory);
  return {
    submitted,
    accepted,
    byCategoryMicros: byCategory,
    totalMicros,
    costPerAcceptedMicros: accepted === 0 ? null : totalMicros / accepted,
  };
}

function project({
  title,
  volumes,
  acceptanceBps,
  perSubmittedMicros,
  fixedPeriodMicros,
}) {
  assert.equal(typeof title, "string");
  assert.ok(
    volumes.length >= 3 && new Set(volumes).size === volumes.length,
    "Use three or more distinct volumes",
  );
  assert.ok(
    count(acceptanceBps, "acceptanceBps") <= 10_000,
    "Acceptance exceeds 100%",
  );
  const perCase = costs(perSubmittedMicros);
  const fixed = costs(fixedPeriodMicros);
  return {
    title,
    scenarios: volumes.map((volume) => {
      assert.ok(count(volume, "volume") > 0);
      const accepted = Math.floor(
        count(volume * acceptanceBps, "projected acceptance") / 10_000,
      );
      return report(
        volume,
        accepted,
        Object.fromEntries(
          categories.map((category) => [
            category,
            count(volume * perCase[category] + fixed[category], category),
          ]),
        ),
      );
    }),
  };
}

export function reconcile({ cases, sharedMicros, accountedMicros }) {
  assert.ok(Array.isArray(cases) && cases.length > 0);
  const observed = costs(sharedMicros);
  const accounted = costs(accountedMicros);
  const outcomeCounts = Object.fromEntries(
    [...outcomes].map((outcome) => [outcome, 0]),
  );
  const seen = new Set();
  for (const row of cases) {
    assert.ok(
      typeof row.id === "string" && row.id.length > 0 && !seen.has(row.id),
      "Missing or duplicate case",
    );
    assert.ok(outcomes.has(row.outcome), "Invalid case outcome");
    seen.add(row.id);
    outcomeCounts[row.outcome] += 1;
    const rowCosts = costs(row.costMicros);
    for (const category of categories) {
      observed[category] = count(
        observed[category] + rowCosts[category],
        category,
      );
    }
  }
  const delta = Object.fromEntries(
    categories.map((category) => [
      category,
      observed[category] - accounted[category],
    ]),
  );
  return {
    ...report(cases.length, outcomeCounts.accepted, observed),
    outcomeCounts,
    accountedMicros: accounted,
    reconciliationDeltaMicros: delta,
    reconciled: Object.values(delta).every((difference) => difference === 0),
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const file = process.argv[2];
  assert.ok(
    file,
    "Usage: node experiments/accepted-task-cost/calculate.mjs INPUT.json",
  );
  const input = JSON.parse(await readFile(file, "utf8"));
  assert.equal(input.schemaVersion, 1);
  assert.ok(["synthetic", "pilot-ledger"].includes(input.evidenceClass));
  const pilot = reconcile(input.ledger);
  console.log(
    JSON.stringify(
      {
        schemaVersion: 1,
        evidenceClass: input.evidenceClass,
        projections: input.projections.map(project),
        ledger: pilot,
      },
      null,
      2,
    ),
  );
  if (!pilot.reconciled) process.exitCode = 1;
}
