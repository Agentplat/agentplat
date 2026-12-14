export const scenarios = {
  proposal: {
    title: "Launch proposal",
    goal: "Plan a small service desk pilot with a clear stop decision.",
    initial: 6,
    min: 2,
    max: 12,
    suggested: 4,
    requirement: "Pilot duration (weeks)",
    policy: "Include a weekly human review and a stop decision at the stated week.",
    source: "Service desk pilot brief",
    evidence: "The service lead can review progress every Friday.",
    memory: "Use a named human checkpoint before continuing.",
    privateMemory: "Researcher's private working note about alternative schedules.",
    draft: (weeks) => ({
      Duration: `${weeks} weeks`,
      Oversight: "Human review every Friday",
      "Stop decision": `Continue or stop at week ${weeks}`,
    }),
  },
  purchase: {
    title: "Purchase exception",
    goal: "Review a synthetic supplier exception with a capped amount.",
    initial: 800,
    min: 100,
    max: 2000,
    suggested: 500,
    requirement: "Exception cap (USD)",
    policy: "Require a documented quote and prohibit automatic payment.",
    source: "Supplier quote Q-014",
    evidence: "A synthetic quote is on file. Payment requires a separate finance workflow.",
    memory: "Keep the quote reference in the draft.",
    privateMemory: "Researcher's private working note comparing suppliers.",
    draft: (cap) => ({
      "Exception cap": `USD ${cap}`,
      "Evidence required": "Documented supplier quote",
      Payment: "Forward for separate finance review",
    }),
  },
};

export function getScenario(id) {
  return Object.hasOwn(scenarios, id) ? scenarios[id] : undefined;
}
