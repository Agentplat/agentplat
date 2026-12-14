import type { MeshLogicalTime } from '@agentplat/mesh';

export type MeshSimulationPrngVersion = 'xorshift32-v1';

export type MeshSimulationFaultKind =
  | 'peer.crash'
  | 'peer.resume'
  | 'message.drop'
  | 'message.duplicate'
  | 'message.delay'
  | 'message.reorder'
  | 'network.partition'
  | 'network.heal'
  | 'clock.offset';

interface MeshSimulationFaultBase {
  readonly faultId: string;
  readonly logicalTime: MeshLogicalTime;
  readonly priority: number;
}

export type MeshSimulationFault =
  | (MeshSimulationFaultBase & {
      readonly kind: 'peer.crash' | 'peer.resume';
      readonly peerId: string;
    })
  | (MeshSimulationFaultBase & {
      readonly kind: 'message.drop';
      readonly deliveryEventId: string;
    })
  | (MeshSimulationFaultBase & {
      readonly kind: 'message.duplicate';
      readonly deliveryEventId: string;
      readonly copies: number;
    })
  | (MeshSimulationFaultBase & {
      readonly kind: 'message.delay';
      readonly deliveryEventId: string;
      readonly delay: MeshLogicalTime;
    })
  | (MeshSimulationFaultBase & {
      readonly kind: 'message.reorder';
      readonly deliveryEventId: string;
      readonly newLogicalTime: MeshLogicalTime;
      readonly newPriority: number;
    })
  | (MeshSimulationFaultBase & {
      readonly kind: 'network.partition' | 'network.heal';
      readonly links: readonly {
        readonly fromPeerId: string;
        readonly toPeerId: string;
      }[];
    })
  | (MeshSimulationFaultBase & {
      readonly kind: 'clock.offset';
      readonly peerId: string;
      readonly offset: number;
    });

/** Closed, serialized fault schedule interpreted only at driver boundaries. */
export interface MeshSimulationFaultPlan {
  readonly schemaVersion: 1;
  readonly faults: readonly MeshSimulationFault[];
}

export const MESH_SIMULATION_FAULT_LIMITS = Object.freeze({
  maximumFaults: 4_096,
  maximumDuplicateCopies: 16,
  maximumClockOffset: 24 * 60 * 60 * 1_000,
  maximumLinksPerFault: 4_096,
});

export interface MeshSimulationLink {
  readonly fromPeerId: string;
  readonly toPeerId: string;
  readonly latency: number;
  readonly enabled: boolean;
}
