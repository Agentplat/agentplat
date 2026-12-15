# External obligations assessment

| Field | Scope |
| --- | --- |
| Source manifest | [Frozen Collective Capability Baseline V1](../../config/collective-capability-baseline-v1.json) |
| Version reviewed | AgentPlat 1.11.0, source revision `435d96678a5c37ace34f900b79517af20c285877` |
| Prospective environment | Single-organization, operator-managed PostgreSQL pilot with supplied synthetic documents and read-only tools |
| Assessment | Desk review of public evidence and requirements |

The role column names the owner needed for closure in the prospective
environment. Assign a real custodian and record dated evidence when the
environment and pilot are approved.

| Frozen obligation | Status for this environment | Evidence available | Evidence needed and accountable role |
| --- | --- | --- | --- |
| `production-deployment` | Pending | [Production guide](../production.md) | Operator demonstrates deployment, rollback, backups and restored work on the selected configuration. |
| `empirical-performance` | Pending | [Adopter evidence](../evidence-for-adopters.md) | Pilot lead collects comparable workflow outcomes, recovery and load evidence under the chosen workload. |
| `operational-security-certification` | Pending | [Integration controls](../getting-started/integration-controls.md) | Security owner qualifies the configured identity, authorization, data boundary and effects. Any certification requires separate review. |
| `provider-selection` | Pending | [First execution](../getting-started/first-execution.md) | Service owner selects and qualifies the model and tools for the scoped workload and retention requirements. |
| `cost-validation` | Pending | [Cost calculator and synthetic ledger](../../experiments/accepted-task-cost/README.md) | Finance owner validates measured consumption, human time and cost per accepted task. |
| `data-ip-rights` | Pending | [Contribution and public artifact policy](../../CONTRIBUTING.md#safety-rule) | Data steward verifies permission, license, retention, disclosure and deletion rules for each real input and artifact class. |

Source or synthetic checks support a scoped evaluation plan. Production
readiness, operational certification, comparative superiority, provider
suitability, measured cost and rights to third-party data are outside the
claims of this assessment.
