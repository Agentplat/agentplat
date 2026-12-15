import { createCollective } from "@agentplat/framework";
import type { AgentRuntime } from "@agentplat/runtime";

// Independently pin the facade's stable call and result shapes. An assignment
// accepts optional inputs and richer outputs without hiding new requirements.
declare const runtime: AgentRuntime;
const createFromFramework: (options: {
  collectiveId: string;
  objective: { objectiveId: string; summary: string };
  plan: {
    workItems: readonly {
      workItemId: string;
      summary: string;
      requiredCapabilityKeys: readonly string[];
    }[];
  };
  runtime: AgentRuntime;
  tenant: { tenantId: string };
}) => {
  collectiveId: string;
  run: (options?: { executionId?: string }) => Promise<{
    executionId: string;
    status: "running" | "paused" | "completed" | "failed" | "canceled";
  }>;
} = createCollective;

const collective = createFromFramework({
  collectiveId: "collective-a",
  objective: {
    objectiveId: "objective-a",
    summary: "Review a synthetic artifact.",
  },
  plan: {
    workItems: [
      {
        workItemId: "work-a",
        summary: "Review",
        requiredCapabilityKeys: ["review"],
      },
    ],
  },
  runtime,
  tenant: { tenantId: "tenant-a" },
});
void collective.run({ executionId: "execution-a" });
