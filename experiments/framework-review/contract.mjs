import assert from "node:assert/strict";
import { createHash } from "node:crypto";

export const engines = ["agentplat", "langgraph", "mastra"];
export const scenarios = ["revision", "draft-exit", "receipt-exit"];
export function draft(id, version) {
  const cap = version === 1 ? 800 : 500;
  const text = `Purchase cap ${cap} USD. Separate payment approval required.`;
  const hash = createHash("sha256")
    .update(JSON.stringify([id, version, text]))
    .digest("hex");
  return { id, version, text, hash };
}
export function decision(id, version) {
  return {
    reviewer: id + "-reviewer",
    version,
    hash: draft(id, version).hash,
    status: version === 1 ? "needs_revision" : "approved",
  };
}
export function initial(id) {
  return { versions: [draft(id, 1)], decisions: [] };
}

// Identical host checks, before any framework-specific state transition.
export function approveInput(state, input) {
  const current = state.versions.at(-1);
  if (
    state.decisions.length !== state.versions.length - 1 ||
    ![1, 2].includes(current.version)
  )
    throw new Error("Review is not pending");
  assert.equal(current.version, state.versions.length);
  assert.deepEqual(current, draft(current.id, current.version));
  assert.deepEqual(input, decision(current.id, current.version));
}
export function transition(state, input) {
  approveInput(state, input);
  const versions = [...state.versions];
  if (input.status === "needs_revision")
    versions.push(draft(versions[0].id, 2));
  return { versions, decisions: [...state.decisions, input] };
}
export function expected(id, count) {
  // Construct the oracle without calling the transition being checked.
  return {
    versions: count === 0 ? [draft(id, 1)] : [draft(id, 1), draft(id, 2)],
    decisions: [decision(id, 1), decision(id, 2)].slice(0, count),
  };
}

// The destination owns idempotency. It commits one local receipt for a case,
// retaining the exact content digest even if its acknowledgement is lost.
export async function deliver(pool, id, state) {
  assert.deepEqual(state, expected(id, 2));
  const key = id + "-apply";
  const hash = state.versions[1].hash;
  const saved = await pool.query(
    "INSERT INTO review_receipts (operation, digest) VALUES ($1,$2) ON CONFLICT DO NOTHING",
    [key, hash],
  );
  const receipt = await pool.query(
    "SELECT digest FROM review_receipts WHERE operation=$1",
    [key],
  );
  assert.deepEqual(receipt.rows, [{ digest: hash }]);
  return saved.rowCount;
}

export const orders = ["012", "120", "201", "210", "102", "021"];
export function order(round, scenario) {
  const offset = scenarios.indexOf(scenario);
  assert.ok(offset >= 0);
  return [...orders[(round + offset + orders.length) % orders.length]].map(
    (i) => engines[Number(i)],
  );
}
