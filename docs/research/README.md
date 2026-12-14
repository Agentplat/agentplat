# Research package index

See the [research evidence archive policy](evidence-archives.md) for new large payloads.

Status: living index for paper preparation. No empirical result is claimed.

For runnable prototypes, benchmarks and local diagnostics, start with
[Experiments and evaluations](../../experiments/README.md). Historical evidence
stays at its canonical location; that index distinguishes exploratory work from
registered studies and release/readiness records.

This directory preserves the decisions and reporting structure needed to turn
the collective-control evaluation into a reproducible paper. The normative
contracts remain in the runtime and adaptive-mission documentation; these files
organize that material for research communication.

## Core records

- [Agent Mesh Campaign V28](mesh-campaign-v28.md) records the ineligible analytical
  decision, completed execution and the limits of the available evidence.
- [External obligations assessment](external-obligations-assessment.md) tracks
  prospective pilot evidence against the frozen capability manifest.
- [Verified benchmark replication](benchmark-replication.md) describes the
  reference fixture and submission evidence.
- [Comparative pilot protocol](comparative-pilot-protocol.md) defines common
  measurements, recovery checks and review gates for proposed pilot work.

- [Paper outline V1](./collective-control-paper-outline-v1.md): working title,
  research questions, contribution boundaries, methods and planned figures.
- [Data dictionary V1](./empirical-study-data-dictionary-v1.md): observational
  units, endpoints, estimands, units, directionality and missing-data rules.
- [Research decision ledger V1](./research-decision-ledger-v1.md): decisions
  frozen before results and the evidence that future claims must cite.
- [Local empirical execution package V2](./local-empirical-execution-package-v2.md):
  registered adapter, signed authorization, shard resumption, immutable
  evidence and paper-oriented result exports.
- [Durable local campaign supervisor V1](./durable-local-campaign-supervisor-v1.md):
  detached sequential execution, heartbeat, pause/resume/stop controls,
  hash-chained operational events and an incremental paper report.
- [Agent Morphogenesis Beta 1 operational validation V1](./agent-morphogenesis-beta1-operational-validation-v1.md):
  planned PostgreSQL, Temporal and multi-process Agent Mesh campaign with
  actor-neutral governed decisions and an explicit production-claim boundary.
- [Agent Morphogenesis Beta 1 release evidence V1](./agent-morphogenesis-beta1-release-v1/README.md):
  signed, commit-bound 18-scenario local-profile evidence with explicit
  separation from experiments, operational readiness and production claims.
- [Agent Morphogenesis Beta 1 operational readiness V1](./agent-morphogenesis-beta1-operational-readiness-v1.md):
  frozen 30-minute local/staging soak profile, resource SLOs, recovery gates,
  runbook requirements and exact-digest public-audit repair policy.
- [Agent Morphogenesis Beta 1 operational readiness evidence V2](./agent-morphogenesis-beta1-readiness-v2/README.md):
  authoritative signed 30-minute soak evidence with exact 22-scenario coverage,
  while keeping experiments and production readiness explicitly separate.
- [Superseded Agent Morphogenesis readiness evidence V1](./agent-morphogenesis-beta1-readiness-v1/README.md):
  retained incident record for the scenario-ID mismatch found by the terminal
  coverage audit; it does not establish readiness.
- [Empirical validation protocol V1](../collective-runtime/empirical-validation-protocol-v1.md):
  authoritative hypotheses, study design, statistical plan and cost gates.
- [Evaluation contract V2](../adaptive-mission/evaluation-contract-v2.md):
  runner, environment, trace, accounting and hidden-monitor boundary.
- [Statistical campaign operations](../adaptive-mission/beta-3-statistical-campaign-operations.md):
  normative ladder, acceptance analysis and artifact custody.

## Evidence classes

The paper must keep four evidence classes separate:

1. architecture and formal assumptions;
2. source-development evidence and signed release attestations;
3. deterministic conformance and replay evidence; and
4. empirical measurements from the registered study.

A stronger evidence class cannot be inferred from a weaker one. In particular,
source completion is not an empirical result, simulator evidence is not an
operational deployment result, and a successful sample is not a population
claim without the registered aggregate analysis.

## Publication discipline

Before the first empirical sample, publish the signed scientific registration,
results template and public verification key. After execution begins, retain
every registered sample, invalid operation record, cancellation and exclusion.
Update paper results from machine-verifiable artifacts rather than manually
transcribed summaries.

Authorship, venue, funding, conflicts, acknowledgements, ethics statements and
data-availability wording remain intentionally unset until the responsible
people make those decisions.
