# Historical AgentPlat Planner qualification

The selected 1.1.0 source-preview cohort passed the recorded gates for a
controlled pilot using supplied evidence. The cohort, execution scope and
archive digest are recorded in the [historical manifest](../../config/room-planner-pilot-candidate-v1.json).
The underlying archive is held separately by its custodian. The historical
decision covers the recorded source cohort and controlled pilot only.

## Recorded observations

| Strategy | Development cases meeting criteria | Holdout cases meeting criteria |
| --- | ---: | ---: |
| Legacy session | 6/6 | 4/4 |
| Selective routing | 2/6 | 1/4 |
| AgentPlat Planner | 6/6 | 4/4 |

Each cell summarizes a single execution per case and strategy. The cases used
supplied source briefs and scripted reviewer input. The source cohort was
frozen before the holdout. In the four holdout cases, the legacy session
recorded USD 0.002985 in total inference cost and a median of 9.29 s. Planner
recorded USD 0.009360 and a median of 26.69 s for the same cases. The historical record does not establish open-web source
authenticity, human time savings, comparative superiority, or operational
readiness. It follows an [initial no-go](room-planner-qualification-20261015-initial-nogo.md)
in which the review held a correct submission open because of citation format.

## Public reproduction

The [synthetic evidence kit](../../experiments/room-planner-evidence/README.md)
contains a small deterministic trace set, expected evaluator output and a
verifiable manifest. The kit exercises evaluation and accounting logic with
generic data. Reproduction of the historical cohort requires separate custodian
authorization and the exact bytes identified by its manifest.
