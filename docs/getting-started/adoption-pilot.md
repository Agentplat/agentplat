# Developer adoption pilot

Status: **pending participants; no observed usability improvement claimed**.

## Protocol

Plan for five independent TypeScript developers with no prior AgentPlat
experience. Freeze the cohort and source commit before the first session.
Obtain authorization before contacting anyone. Participation is voluntary.
Use anonymous participant IDs and synthetic proposal data. Agree with
participants on storage and deletion of notes. Collect timing, errors,
documentation questions and facilitator interventions.

Record OS, Node/npm/pnpm/PostgreSQL versions, Docker availability and whether
prerequisites were installed beforehand. Record prerequisite setup separately,
including failed attempts.

### First review with npm

Use the [npm Room review](../../examples/npm-room-review/README.md) in a fresh
directory with an empty npm cache. Start the clock with the install command.
Record installation time, first human decision time and the time at which the
participant can explain what was reviewed, who decided and where the result
lives. The exploratory objective is to reach the first review and explain
the result within 10 minutes. Record installation errors, help, and any stop
before completion. This exercise has its own timing and result.

### Persistent collaboration

Use the [persistent collaboration guide](persistent-collaboration.md) from a
clean checkout at the recorded commit. Use a dedicated local database.

Start the 45-minute clock when the participant begins the documented install
commands with prerequisites available. Ask them to:

1. Start the API and complete the two-agent proposal demo.
2. Locate the human revision decision and approved proposal version.
3. Run recovery and identify retained work and the operation identity.
4. Explain what is persistent, what is mock, and which protections and identity
   checks the application must configure. Using the
   [architecture overview](../architecture.md), identify who confirms
   an external effect and who preserves its operation receipt.

Allow documentation lookup. Log help verbatim; corrective facilitator help
makes the primary unaided-completion endpoint false. Stop at 45 minutes and
record incomplete work. Do not omit failures or replace participants to improve
results. Do not use real model calls in the timed path.

## Acceptance and analysis

The exploratory target is at least 80% unaided completion of all four tasks
within 45 minutes, with a planned threshold of 4/5. Report individual
durations and counts, including withdrawals and incomplete sessions. Preserve
the outcome even if it falls below the threshold. Report the separately timed
npm exercise and any prior exposure when interpreting the persistence result.

Record blockers, change the guide or example, rerun automated checks and repeat
blocked tasks. Keep initial and follow-up outcomes separate. Technical checks
may pass while this pilot remains pending.

## Observation template

Copy this table for each anonymous participant; leave observations empty until
an actual session. Do not populate it with synthetic success data.

| Field                                              | Observation |
| -------------------------------------------------- | ----------- |
| Participant ID / date / source commit              |             |
| Environment / prerequisite setup time and failures |             |
| Cold npm install elapsed time and errors            |             |
| First human decision and explanation elapsed times  |             |
| Stop, withdrawal or timeout reason / timestamp      |             |
| API start elapsed time                             |             |
| Proposal and review inspection elapsed time        |             |
| Recovery elapsed time                              |             |
| Explanation of persistence and controls            |             |
| Errors / documentation questions                   |             |
| Facilitator help / timestamp                       |             |
| Completed all tasks unaided within 45 minutes?     |             |
| Blockers / follow-up changes / retest outcome      |             |

Aggregate report: planned cohort, attempted sessions, unaided completions,
assisted completions, incomplete sessions, durations, recurring blockers and
follow-up results. Owner schedules sessions when participants are available.
