import { createFixture } from "./fixture.mjs";
import { runPrivateTask } from "./private-task.mjs";

const { host, access, conversationId, inferenceTask, delegationTask } =
  await createFixture({
    recordOmissions: (entry) => console.log(JSON.stringify(entry)),
  });

await runPrivateTask(host, access, conversationId, inferenceTask);
await runPrivateTask(host, access, conversationId, delegationTask);
console.log("Inference and delegation completed using local test doubles.");
