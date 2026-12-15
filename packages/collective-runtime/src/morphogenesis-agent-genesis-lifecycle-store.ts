import type { PlanningDigestV1 } from "@agentplat/collective-planning";
import type { AgentPlatID } from "@agentplat/core";
import { freeze } from "./morphogenesis-agent-genesis-lifecycle-records.js";
import type {
  MorphogenesisAgentGenesisLifecycleStateV6,
  MorphogenesisAgentGenesisLifecycleStoreV6,
} from "./morphogenesis-agent-genesis-lifecycle.js";

export class InMemoryMorphogenesisAgentGenesisLifecycleStoreV6 implements MorphogenesisAgentGenesisLifecycleStoreV6 {
  readonly #states = new Map<
    string,
    MorphogenesisAgentGenesisLifecycleStateV6
  >();
  async load(stateKey: AgentPlatID) {
    return this.#states.get(stateKey) ?? null;
  }
  async save(input: {
    readonly state: MorphogenesisAgentGenesisLifecycleStateV6;
    readonly expectedRevision: number | null;
    readonly expectedStateDigest: PlanningDigestV1 | null;
  }) {
    const current = this.#states.get(input.state.stateKey);
    if (
      (current?.revision ?? null) !== input.expectedRevision ||
      (current?.stateDigest ?? null) !== input.expectedStateDigest
    )
      return false;
    this.#states.set(
      input.state.stateKey,
      freeze(structuredClone(input.state)),
    );
    return true;
  }
}
