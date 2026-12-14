# Synthetic Planner evidence kit

Run from the repository root with Node.js and no service dependencies.

```sh
node experiments/room-planner-evidence/verify.mjs
node scripts/audit-public.mjs
```

The verifier checks the [manifest](manifest.json), runs the repository's Planner
trace evaluator and checks exact results against [expected output](expected.json).
The [fixture](traces.json) contains one invented inventory task and traces for
three strategies under the same configuration. A stale review produces a false
completion, while matching version reviews meet the criteria. Costs and
timestamps are synthetic input values for accounting verification.

This kit exercises trace evaluation. The [historical qualification](../../docs/research/room-planner-qualification-20261015.md)
has a separate custodian and evidence manifest.

The qualification packager writes its archive and matching manifest into the
external custody directory. A disclosure review applies to those campaign
inputs and archive members. The fixture above is the public reproduction.
