import { serve } from '@hono/node-server';
import { InMemoryEventBus } from '@agentplat/events';
import {
  AgentDefinitionRegistry,
  AgentRoomCoordinationRuntime,
  AgentRoomCoordinationWorker,
  AgentRoomCoordinator,
  AgentRoomHandoffCoordinator,
  AgentRoomLiveViewService,
  AgentRoomOperationalEventProjector,
  AgentRoomPlannerBridge,
  DefaultAgentRoomCoordinationExecutionPort,
  HumanContributionCoordinator,
  KnowledgeBundleRegistry,
  LocalWorkManagementProvider,
  PolicyBoundRoomRoutingStrategy,
  RepositoryAgentRoomCoordinationStore,
  RoomExecutionCoordinator,
  RoomParticipantMembershipCoordinator,
  RoomService,
  WorkManagementDeliveryRuntime,
} from '@agentplat/rooms';
import { createRoomsApp } from '@agentplat/rooms-api';
import {
  checkPostgresPool,
  createPostgresPool,
  getMigrationStatus,
  PostgresAgentDefinitionRegistryStore,
  PostgresAgentRoomPlanStore,
  PostgresHumanContributionDeliveryStore,
  PostgresHumanContributionStore,
  PostgresKnowledgeBundleStore,
  PostgresRoomExecutionSessionStore,
  PostgresRoomHandoffStore,
  PostgresAgentRoomOperationalEventStore,
  PostgresAgentRoomProjectionCheckpointStore,
  PostgresRoomParticipantMembershipStore,
  PostgresRoomRepository,
} from '@agentplat/rooms-postgres';
import { DefaultAgentRuntime } from '@agentplat/runtime';
import { MockAgentProvider } from '@agentplat/runtime-mock';
import { createOperation } from './operation.mjs';
import { createProposalProvider } from './proposal-provider.mjs';

function parsePort(value) {
  const port = Number(value ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(
      `PORT must be an integer between 1 and 65535; got "${value}".`
    );
  }
  return port;
}

const port = parsePort(process.env.PORT);
const hostname = process.env.HOST ?? '0.0.0.0';
const pool = createPostgresPool({ connectionTimeoutMillis: 1_000 });
pool.on('error', () => console.error('Idle Agent Room database connection failed.'));
const probePool = createPostgresPool({
  max: 1,
  connectionTimeoutMillis: 500,
  query_timeout: 500,
});
probePool.on('error', () => {});

const telemetry = process.env.ROOMS_OTEL === '1'
  ? (await import('./telemetry.mjs')).createTelemetry('agentplat-rooms-api')
  : undefined;

const repository = new PostgresRoomRepository(pool);
const eventBus = new InMemoryEventBus();
const runtime = new DefaultAgentRuntime();
runtime.registerProvider('mock', new MockAgentProvider());
runtime.registerProvider('proposal', await createProposalProvider());

const service = new RoomService({
  repository,
  eventPublisher: eventBus,
  runtime,
  automaticCoordination: {},
});

const agentRegistry = new AgentDefinitionRegistry(
  new PostgresAgentDefinitionRegistryStore(pool)
);
const executionStore = new PostgresRoomExecutionSessionStore(pool);
const handoffStore = new PostgresRoomHandoffStore(pool);
const contributionStore = new PostgresHumanContributionStore(pool);
const deliveryStore = new PostgresHumanContributionDeliveryStore(pool);
const coordinationStore = new RepositoryAgentRoomCoordinationStore(repository);
const planStore = new PostgresAgentRoomPlanStore(pool);
const membershipStore = new PostgresRoomParticipantMembershipStore(pool);
const operationalEvents = new PostgresAgentRoomOperationalEventStore(pool);
const execution = new RoomExecutionCoordinator(service, executionStore, {
  agentRegistry,
});
const handoffs = new AgentRoomHandoffCoordinator(
  service,
  handoffStore,
  agentRegistry
);
const humanContributions = new HumanContributionCoordinator(
  service,
  contributionStore
);
const workManagement = new WorkManagementDeliveryRuntime(deliveryStore, [
  new LocalWorkManagementProvider(),
]);
const knowledge = new KnowledgeBundleRegistry(
  new PostgresKnowledgeBundleStore(pool)
);
const liveView = new AgentRoomLiveViewService(
  service,
  coordinationStore,
  execution,
  handoffs,
  humanContributions,
  deliveryStore,
  planStore,
  membershipStore,
  operationalEvents
);
const planner = new AgentRoomPlannerBridge(
  planStore,
  service,
  humanContributions,
  handoffs
);
const operationalProjector = new AgentRoomOperationalEventProjector(
  operationalEvents,
  new PostgresAgentRoomProjectionCheckpointStore(pool),
  coordinationStore,
  handoffs,
  planner
);
const participantMembership = new RoomParticipantMembershipCoordinator(
  service,
  membershipStore
);
const routing = new AgentRoomCoordinator(
  service,
  new PolicyBoundRoomRoutingStrategy()
);
const coordinationExecution = new DefaultAgentRoomCoordinationExecutionPort(
  service,
  agentRegistry,
  execution,
  handoffs
);
const coordinationRuntime = new AgentRoomCoordinationRuntime(
  coordinationStore,
  routing,
  handoffs,
  coordinationExecution,
  { humanContributions }
);
let currentPoll;
// Discovery can finish during shutdown. Discard the batch before the worker can
// claim it, while allowing already leased work to drain.
const workerStore = {
  async listReady(input) {
    if (currentPoll.signal.aborted) return [];
    const states = await coordinationStore.listReady(input);
    if (currentPoll.signal.aborted) return [];
    currentPoll.discovered();
    telemetry?.queue(states);
    return states;
  },
};
const coordinationWorker = new AgentRoomCoordinationWorker(
  workerStore,
  coordinationRuntime,
  {
    workerId: `rooms-api:${process.pid}`,
    beforePoll: () => operationalProjector.projectAll().then(() => undefined),
  }
);

const app = createRoomsApp({
  service,
  agentRegistry,
  execution,
  handoffs,
  humanContributions,
  workManagement,
  knowledge,
  liveView,
  planner,
  participantMembership,
});
const operation = createOperation({
  async probe() {
    const database = await checkPostgresPool(probePool, { timeoutMs: 500 });
    if (!database.ok) return false;
    const migrations = await getMigrationStatus(probePool);
    return migrations.pendingVersions.length === 0;
  },
  async poll(poll) {
    currentPoll = poll;
    await coordinationWorker.runOnce();
  },
  async closeResources() {
    await Promise.all([pool.end(), probePool.end(), telemetry?.shutdown()]);
  },
  telemetry,
});
const server = serve({
  fetch: (request) => operation.fetch(request, app.fetch),
  hostname,
  port,
});

function shutdown() {
  void operation.shutdown(server).catch((error) => {
    console.error('Graceful shutdown failed.', error);
    process.exit(1);
  });
}

operation.start((error) => {
  console.error('Agent Room coordination worker failed.', error);
  process.exitCode = 1;
  shutdown();
});

console.log(`AgentPlat Agent Room API listening on http://${hostname}:${port}`);
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
