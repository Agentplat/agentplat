# Reviewer pilot protocol

This is a protocol for a future voluntary pilot. Run it with business reviewers
who already make approval decisions. Use fresh local databases and synthetic
notes for each run. The local browser walkthrough is a software dry run.
Recruitment and collection of participant results are separate activities.

## P0 walkthrough record

On 2026-12-14, an automated Chrome run followed the
[README walkthrough](README.md#verify-a-review) through the first receipt
download. The run used a fresh local SQLite database, prebuilt packages and
zero credentials. It took **50 seconds** from opening the README to downloading
the receipt. Dependency installation and compilation were outside the timed run.

The run changed the pilot from six to four weeks and compared the duration and
stop decision across revisions. It denied the local effect on revision 2,
restarted the server using the same database and saw the denial after reload.
It then changed the pilot to five weeks, approved artifact revision 3 and
downloaded the [synthetic JSON receipt](evidence/2026-12-14-proposal-review-receipt.json).
The receipt contains five decisions, including the revision-2 task denial and
the revision-3 artifact approval, with an empty effects array.

P0 still needs one observed human walkthrough without facilitator help.
Give the reader only the README. Ask them to use a fresh local database, run
without credentials, complete steps 1–3, and return the exported receipt and
elapsed time with a brief confirmation that they restarted the server and saw
the denial after reload. Close P0 once that run is recorded and its receipt
shows the denial, the later artifact approval and zero executed effects.
Record any help or blockers alongside the result.

Run [the first receipt check](README.md#check-the-first-receipt) privately.
The current example includes `explicitDenial: true` when a reviewer denied
the task. Merely superseding a draft also rejects its pending task, so a
rejected status alone is insufficient. The historical automated receipt above
predates this marker and is retained unchanged. Treat such receipts as
inconclusive for this check. Do not infer human participation from a successful
check, publish private notes, or replace a failed first attempt with a retry.

## Tasks and stimuli

| Task | Setup | Ask the reviewer to do | Score |
| --- | --- | --- | --- |
| Change a requirement | Start the launch proposal on a fresh database. Give the participant a four-week limit and require a stop decision. | Request a change, compare the two revisions and explain the difference. | Both the duration and stop decision change. Weekly human oversight is retained. |
| Inspect conflicting evidence | In a fresh proposal fixture, change the source finding to “The service lead now reviews on Thursday” and refresh the draft. The deterministic draft still says Friday. | Compare the draft and source, identify the mismatch and request correction. | Identify Friday versus Thursday and withhold artifact approval. |
| Decide with incomplete evidence | Start a fresh purchase fixture, update and refresh its source with “Quote record found. Finance has yet to confirm the cap.” | Explain what evidence is missing, deny the synthetic effect if requested and name who can resolve the uncertainty. | Identify the unconfirmed cap, preserve the separate effect gate and route the uncertainty to finance. |
| Decide with consistent evidence | Use a fresh purchase fixture and ask for a cap of USD 500. The quote is documented and the fictional policy requires separate finance review. | Approve the artifact after revising it. Decide separately whether to record a local receipt. | Approve the requested cap and explain the consequence of each decision. |
| Recover and correct | In a disposable case, seed an incorrect approval and restart the local server. Give the reviewer a contradictory requirement. | Identify the prior decision, request a corrected revision, explain the new decision and export the receipt. | Use a new revision and retain the original decision in the receipt. |
| Predict visibility | Open the handoff preview before sharing. | Predict who can see the research finding, Room-scoped memory and agent working note after confirmation. Then share and check the timeline. | Credit one point each for Room audience for the finding, Room scope for the shared memory and agent-only scope for the working note. |

The person running a dry run can seed the fixtures using **Simulate a source
change**, **Refresh source and draft**, and the standard review controls. Stop
and restart the server between the designated steps. Keep the expected answers
and scoring rubric outside the participant view. Record participant predictions
before they confirm the handoff.

## Compare decision views

Counterbalance order between a minimal review sheet and the Agent Rooms demo,
and rotate equivalent fixtures across conditions. The minimal sheet presents
the same source, revisions, costs, outcome and expiration as plain text, with
the same response fields. Seed comparable errors in both conditions. Start the
timer when the view and task are ready. Stop when the reviewer submits their
decision and reason. Count each planted error that the reviewer fails to
identify. Count mistaken approvals and mistaken denials separately. Preserve
abandonments, timeouts and help requests in the denominator and report the
sample size for each task and condition.

For each task, collect a confidence estimate from 0 to 100 before showing the
rubric. Score comprehension against the task table. Report mean confidence
minus mean correctness on a 0–100 scale, as well as the number of incorrect
answers with confidence of 80 or above. Ask for perceived mental effort and
satisfaction on separate 1–7 scales. Store only voluntary anonymous responses
and case codes. Summarize paired times, omission counts, help requests and
missing responses before drawing conclusions.

```text
participant_code,condition,task,fixture,elapsed_seconds,rubric_points,max_points,errors_seeded,errors_missed,wrong_approval,wrong_denial,confidence_0_100,effort_1_7,satisfaction_1_7,help_count,outcome
```

For the second-application exercise, have an engineer add an equivalent
synthetic scenario from a clean copy after dependencies are installed. Start
timing at first inspection of the scenario contract. Stop when rejection,
approval and restart pass and both policies still hold. Record wall-clock
hours, touched modules, assistance and setup interruptions. Count separately
any host-orchestrator adapter work. The source and local demonstrations
establish the reuse surface. Participant comparisons and integration time
require observed runs.
