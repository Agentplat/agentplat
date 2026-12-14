# ADR 0061 — Execution cancellation and correlation

## Context

Execution owners can lose a lease, reach a deadline, or stop waiting while a
tool, Runner, or A2A peer still has work in progress. Retries and reconnection
need correlation with the existing work and a distinct identity for each
execution attempt.

## Decision

Tool invocation contexts carry the caller's signal and an absolute deadline.
The runtime passes those controls through its tool registry. The Action Gateway
retains an indeterminate grant when dispatch has started and cancellation
leaves the effect outcome unknown. Reconciliation remains with the action owner.

Runner deliveries keep a task ID across attempts and carry a distinct lease ID
and lease deadline. PostgreSQL serializes cancellation with receipt acceptance.
The executing Hub delivers cooperative cancellation to clients that advertise
support. Cancelled leased tasks retain the correlation needed for reconciliation
and the receipt fence. Downstream systems own idempotency using the tenant and
task ID.

A2A separates time to response headers, body idleness, and elapsed time.
Streaming sends and task subscriptions use independent policy profiles.
Subscription recovery reads the known task before resubscribing, using the
existing operation record.

## Consequences

In-flight work can finish after local cancellation. An indeterminate effect
requires reconciliation before another attempt. Earlier Runner clients can
continue using the existing registration, delivery, and receipt frames.
