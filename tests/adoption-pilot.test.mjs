import assert from "node:assert/strict";
import test from "node:test";
import {
  pilotTemplate,
  summarizePilot,
} from "../scripts/summarize-adoption-pilot.mjs";

const template = () => pilotTemplate("a".repeat(40), "1.12.0");
const complete = () => ({
  status: "observed",
  consent: true,
  npmSeconds: 600,
  milestones: [100, 200, 300, 2700],
  helped: false,
});

test("the pilot keeps a fixed denominator and separates the ten-minute exercise", () => {
  const record = template();
  assert.equal(summarizePilot(record).outcome, "pending");
  for (const id of ["D01", "D02", "D03", "D04"]) record.slots[id] = complete();
  record.slots.D02.npmSeconds = 601;
  record.slots.D04.npmSeconds = null;
  assert.equal(summarizePilot(record).outcome, "pending");
  record.slots.D05 = { status: "withdrawn" };
  const report = summarizePilot(record);
  assert.equal(report.planned, 5);
  assert.equal(report.outcome, "target_met");
  assert.equal(report.counts.withdrawn, 1);
  assert.equal(report.npmObserved, 3);
  assert.equal(report.npmWithinTarget, 2);
  assert.doesNotMatch(JSON.stringify(report), /D01|milestones/);
  record.slots.D01.helped = true;
  record.slots.D02.milestones.pop();
  record.slots.D03.milestones[3]++;
  const failed = summarizePilot(record);
  assert.equal(failed.outcome, "target_missed");
  assert.deepEqual(failed.counts, {
    pending: 0,
    withdrawn: 1,
    unavailable: 0,
    incomplete: 1,
    assisted: 1,
    overTime: 1,
    unaided: 1,
  });
});

test("missing slots, invalid times and unconsented or identifying fields are refused", () => {
  for (const change of [
    (r) => delete r.slots.D03,
    (r) => (r.slots.D06 = complete()),
    (r) => (r.slots.D01.consent = false),
    (r) => (r.slots.D01.email = "private"),
    (r) => (r.slots.D01.milestones = [50, 40, 30, 0]),
    (r) => (r.slots.D01.npmSeconds = -1),
    (r) => (r.slots.D01.status = "withdrawn"),
    (r) => (r.slots.D01.helped = null),
    (r) => (r.slots.D01.milestones = [1, 2, 3, 4, 5]),
  ]) {
    const r = template();
    r.slots.D01 = complete();
    change(r);
    assert.throws(() => summarizePilot(r));
  }
});
