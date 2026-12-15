# Verified benchmark replication

After building `@agentplat/mesh-sim` and its dependencies, run the local
[reference suite and adapter fixture](../../tests/verified-benchmark-registry.test.mjs).

```sh
node --test tests/verified-benchmark-registry.test.mjs
```

The fixture uses the reference environment adapter, one deterministic
scenario and synthetic candidate/baseline trace evidence. The test constructs
a suite lock, verifies candidate and baseline evidence, and derives ranks
from the evaluator's projection. A submission without a paired baseline is
listed as `submission_invalid` and receives no rank.

To prepare an independent replica, record the participant ID and version,
source and artifact digests, build and replay bindings, and trace evidence
from both participants for the same suite, scenario, seed and interaction
budget. Keep output and failures with the replay artifacts. The registry
expects an evaluator-controlled verifier that validates evidence custody
against a trusted source. The fixture's digest comparisons demonstrate
binding for synthetic inputs.

Supply the candidate and paired baseline to the registry after an evaluator
has agreed to review the artifacts and publication terms. External replicas
and associated accepted measurements are pending. See the
[registry decision](../adr/0041-verified-benchmark-registry-leaderboard.md) for
eligibility and ranking semantics.
