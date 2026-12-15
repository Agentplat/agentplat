# Agent Mesh Campaign V28

**Analytical decision: ineligible. Empirical claim permission: false.** The
preregistered analysis reported these three reasons.

| Reason code | Criterion |
| --- | --- |
| `normative_role_coherence_horizon_invalid` | The observed role-coherence horizon failed the registered requirement. |
| `normative_role_useful_rate_below_threshold` | The useful role-decision rate fell below the registered threshold. |
| `normative_convergence_evidence_missing` | The required convergence evidence was missing. |

The execution record describes 48 of 48 authorized shards and 960 of 960
projections completed with zero recorded execution failures. It also records
two supervisor recoveries, 102 hash-chained operational events and 3,840
content-addressed objects. These counts describe execution closure and
provenance. The comparative and confirmatory outcomes remain ineligible.

## Records available for review

- [Paper record and reporting structure](agent-mesh-paper-structure-v1.md#82-confirmatory-analytical-decision)
  records the decision and operational counts.
- [Statistical campaign operations](../adaptive-mission/beta-3-statistical-campaign-operations.md)
  describes the registered verification and analysis flow.
- The paper lists `normative-analysis.json`, `paper-tables.json` and canonical
  raw rows as the supporting analytical artifacts. They need to be made
  available through the campaign's evidence custody before independent
  reproduction of V28. The public summary carries the recorded reasons and
  omits endpoint estimates that require those files.

## Later diagnostic work

The [convergence instrumentation validation](convergence-instrumentation-validation-v1.md)
uses synthetic and local diagnostics after V28. The 1,000-observation setting
can repeat local evidence and is distinct from independent missions. A new
confirmatory campaign requires its own registration, authorization and
analyzer decision.

## Registered sensitivity to failures

This is a calculation from the registered design with 60 mission pairs per
stratum. It describes the threshold's sensitivity to case counts. The campaign
decision additionally depends on paired non-inferiority, Holm, safety,
closure, replay and the applicable recovery and convergence gates.

| Stratum | Tested mission-success gate | Passing boundary | Failing boundary |
| --- | --- | --- | --- |
| Nominal | One-sided Wilson 95% lower bound ≥ 0.95 | 60/60, 0.9569 | 59/60, 0.9287 |
| Benign | One-sided Wilson 95% lower bound ≥ 0.90 | 58/60, 0.9042 | 57/60, 0.8813 |
| Adversarial | Report raw rates and apply hard gates | No Wilson threshold | No Wilson threshold |
| Mixed | Report raw rates and apply hard gates | No Wilson threshold | No Wilson threshold |

For benign recovery, the nearest-rank p95 is observation 57 of 60 and must
be at most 250 interactions, with complete recovery evidence. Benign
convergence requires at least 95% participant agreement by
`min(1000, 2 × peer count)` interactions in each applicable run.
Run the [analyzer boundary tests](../../tests/collective-statistical-campaign-normative-analysis.test.mjs)
after building `@agentplat/mesh-sim` and its dependencies. Any different
design needs a new registration.
