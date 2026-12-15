# Choose an adoption path

To build a personal agent with scoped web and script tools, start with the
[AgentCore quickstart](personal-agent.md).

| Goal                                         | Path                                                        | Minimum composition                                                           |
| -------------------------------------------- | ----------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Generate text or try an ephemeral session    | [First execution](first-execution.md)                       | Framework and a model or mock provider                                        |
| Build an internal platform with human review | **[Persistent collaboration](persistent-collaboration.md)** | Rooms, runtime, Rooms API and PostgreSQL adapter                              |
| Coordinate independent processes             | [Distributed coordination](distributed-coordination.md)     | Collective Runtime first; Mesh and its transport/storage adapters when needed |

Start with the smallest path that meets your application needs. Read the
[component maturity matrix](../component-maturity.md) before relying on a
capability. No path implies general production readiness.

For applications installing from npm, see [release channels](../release-channels.md)
for the current stable cohort and instructions for pinning packages together.

## Solve a specific problem

- [Build persistent human-agent collaboration in TypeScript](persistent-collaboration.md).
- [Add human approval to a multi-agent workflow](human-approval.md).
- [Resume agent coordination after a process failure](recover-agent-coordination.md).

Compare adoption requirements in [when to use AgentPlat](../when-to-use-agentplat.md)
and inspect [evidence for adopters](../evidence-for-adopters.md).

## Validation

The [example index](example-index.md) lists prerequisites, observed runs and
cleanup by example. Use the [development check profiles](development-checks.md)
to choose a command for a source change.

See the [development validation record](validation.md) for executed checks and
remaining environment limits. The [external developer pilot](adoption-pilot.md)
is a separate, pending usability evaluation.

## Upgrading to 1.1

See [Adopting AgentPlat 1.1.0](adopting-1.1.md) to keep instruction-driven work or opt into governed purpose execution.

## Upgrading to 1.2

See [Adopting AgentPlat 1.2.0](adopting-1.2.md) for the historical standalone action-control upgrade notes.

## Upgrading to 1.4

See the [verified 1.4.0 distribution and adoption notes](../releases/1.4.0-distribution.md), [Planner migration and activation guide](../releases/room-planner-1.4.0-adoption.md), and [persistent-memory consumer guide](persistent-memory-consumer.md). Planner, memory and artifact profiles are opt-in and require explicit migrations where applicable.
