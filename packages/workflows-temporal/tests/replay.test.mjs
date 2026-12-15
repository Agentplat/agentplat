import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { Worker } from "@temporalio/worker";

test("replays a legacy history that advanced past the rollover threshold", async () => {
  // Captured from the pre-rollover Temporal worker with three synthetic activity results.
  const history = JSON.parse(
    await readFile(
      new URL("./fixtures/legacy-ready-history.json", import.meta.url),
      "utf8",
    ),
  );
  await Worker.runReplayHistory(
    {
      workflowsPath: fileURLToPath(
        new URL("../dist/workflow.js", import.meta.url),
      ),
    },
    history,
    "workflow-legacy-fixture",
  );
});
