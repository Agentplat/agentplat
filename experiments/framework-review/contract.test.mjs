import test from "node:test";
import assert from "node:assert/strict";
import {
  decision,
  draft,
  initial,
  transition,
  approveInput,
  expected,
  engines,
  scenarios,
  order,
  deliver,
} from "./contract.mjs";

test("every scenario gives each engine every position equally often", () => {
  for (const scenario of scenarios) {
    const rounds = Array.from({ length: 18 }, (_, i) => order(i, scenario));
    assert.equal(new Set(rounds.map((v) => v.join(","))).size, 6);
    for (const name of engines)
      for (let i = 0; i < 3; i++)
        assert.equal(rounds.filter((v) => v[i] === name).length, 6);
  }
});
test("approval binds reviewer, request and latest draft independently of framework", () => {
  const state = initial("a");
  const revised = transition(state, decision("a", 1));
  assert.deepEqual(state, expected("a", 0));
  assert.match(revised.versions[1].text, /500 USD/);
  const ok = decision("a", 2);
  for (const bad of [
    decision("a", 1),
    decision("b", 2),
    { ...ok, reviewer: "other" },
    { ...ok, hash: draft("a", 1).hash },
    { ...ok, status: "needs_revision" },
  ]) {
    assert.throws(() => approveInput(revised, bad));
  }
  const approved = transition(revised, ok);
  assert.deepEqual(approved, expected("a", 2));
  assert.throws(() => approveInput(approved, ok));
});
test("the common destination refuses invalid states before I/O and conflicts on a foreign digest", async () => {
  let calls = 0;
  const destination = {
    query: async () => {
      calls++;
      return { rowCount: 0, rows: [{ digest: "unrelated" }] };
    },
  };
  await assert.rejects(deliver(destination, "a", expected("a", 1)));
  await assert.rejects(deliver(destination, "b", expected("a", 2)));
  assert.equal(calls, 0);
  await assert.rejects(deliver(destination, "a", expected("a", 2)));
  assert.equal(calls, 2);
});
