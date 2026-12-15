import assert from "node:assert/strict";
import { Mastra } from "@mastra/core/mastra";
import { createStep, createWorkflow } from "@mastra/core/workflows";
import { PostgresStore } from "@mastra/pg";
import { z } from "zod";
import { transition } from "./contract.mjs";

export async function open(pool, id, setup) {
  const store = new PostgresStore({
    id: "review-db",
    pool,
    disableInit: !setup,
  });
  const decision = z.object({
    version: z.number(),
    hash: z.string(),
    reviewer: z.string(),
    status: z.enum(["needs_revision", "approved"]),
  });
  const state = z.object({
    versions: z.array(
      z.object({
        id: z.string(),
        version: z.number(),
        text: z.string(),
        hash: z.string(),
      }),
    ),
    decisions: z.array(decision),
  });
  const step = (name) =>
    createStep({
      id: name,
      inputSchema: state,
      outputSchema: state,
      suspendSchema: state,
      resumeSchema: decision,
      execute: async ({ inputData, suspend, resumeData }) =>
        resumeData
          ? transition(inputData, resumeData)
          : await suspend(inputData),
    });
  const workflow = createWorkflow({
    id: "review",
    inputSchema: state,
    outputSchema: state,
  })
    .then(step("revise"))
    .then(step("approve"))
    .commit();
  const mastra = new Mastra({
    workflows: { review: workflow },
    storage: store,
    logger: false,
  });
  if (setup) await store.init();
  const wf = mastra.getWorkflow("review");
  let run;
  async function handle() {
    return (run ??= await wf.createRun({ runId: id }));
  }
  return {
    async start(inputData) {
      assert.equal(
        (await (await handle()).start({ inputData })).status,
        "suspended",
      );
    },
    async decide(resumeData) {
      const step = resumeData.version === 1 ? "revise" : "approve";
      const result = await (await handle()).resume({ step, resumeData });
      assert.equal(result.status, step === "revise" ? "suspended" : "success");
    },
    async read() {
      const stored = await wf.getWorkflowRunById(id);
      if (stored.status === "success") return stored.result;
      assert.equal(stored.status, "suspended");
      return (stored.steps.approve ?? stored.steps.revise).suspendPayload;
    },
  };
}
