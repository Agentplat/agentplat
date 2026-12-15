# First contributions

Pick one candidate below. Check the target at current `main` and search
[existing issues](https://github.com/Agentplat/agentplat/issues) and
[pull requests](https://github.com/Agentplat/agentplat/pulls). Ask about
availability before starting a change requiring coordination. The mentor
column gives a proposed role from the [draft governance map](../../GOVERNANCE.md).
Confirm a person's availability in the issue or PR. Estimates cover the change
after local setup and exclude review time.

| ID | Task and scope | Acceptance | Mentor role | Estimate |
| --- | --- | --- | --- | --- |
| FIRST-01 | Add an offline troubleshooting entry to the quick run in [first execution](../getting-started/first-execution.md). | Reproduce one setup failure and verify the correction against the documented deterministic result. | Community | 30–60 min |
| FIRST-02 | Add a checked startup troubleshooting entry to the [Rooms API example](../../examples/rooms-api/README.md). | Reproduce one local misconfiguration with synthetic values and verify the remedy on a disposable local setup. | Rooms | 1–2 h |
| FIRST-03 | Explain the difference between a published export and an experimental operating profile in [adopter evidence](../evidence-for-adopters.md). | Cite the current compatibility and maturity references and verify their links. | Community | 30–60 min |
| FIRST-04 | Add an independent search-settings example to the [discovery protocol](../discoverability/measurement.md). | Initialize two temporary batches and show that search settings remain separate. Leave both batches pending. | Research | 45–90 min |
| FIRST-05 | In [the work-management test](../../tests/rooms-work-management.test.mjs), cover independent deliveries for two Room contributions with the same provider. | Use synthetic IDs and the public Rooms entry point. Assert distinct external IDs and successful sync for both. | Rooms | 1–2 h |
| FIRST-06 | Add a deterministic in-memory task adapter example beside the [existing portable example](../../examples/portable-agent-adapter.mjs). | Use the public `WorkManagementProvider` contract with no credentials or network. Demonstrate stable lookup and explain where human approval is recorded. | Rooms | 2–3 h |
| FIRST-07 | Clarify how to replace a provider in the [portable execution guide](../portable-execution.md) using the existing local adapter example. | Reproduce the existing adapter example and identify the inputs that must change when replacing a provider. | Runtime | 1–2 h |
| FIRST-08 | Add one source-backed test command to the [A2A integration guide](../interop/a2a-agent-registry.md). | Run the relevant package-scoped check and explain the integration boundary it covers. | Collective | 1–2 h |

## Asynchronous walkthrough

1. Choose FIRST-01 or a similarly small change. Run the linked command from a
   clean checkout using the [development instructions](../../CONTRIBUTING.md).
2. Edit one guide to distinguish expected output from prerequisites. Re-run the
   command and check local links. Review the diff for private paths, names,
   logs and credentials.
3. Use the [PR checklist](../../.github/pull_request_template.md) to record the
   first-task ID, command and output, compatibility impact and attribution.
4. Ask a reviewer to confirm the documented result. Address feedback in the
   same PR. Link the original task if you take on a second one.

A proposed monthly walkthrough would use the same steps, with a small synthetic
diff, a test run and sample review. Schedule and publish a captioned recording
or transcript after confirming a host and participant consent. The text
walkthrough is already available. Use the [quarterly metrics](maintenance.md#quarterly-report)
to track accepted first-task PRs and contributors who return.
