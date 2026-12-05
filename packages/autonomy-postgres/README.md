# `@agentplat/autonomy-postgres`

PostgreSQL state and append-only decision journal for
`@agentplat/autonomy`.

## Installation (developer preview)

Install the coordinated preview explicitly:

```sh
npm install @agentplat/autonomy-postgres@next
```

Keep all `@agentplat/*` packages on the same release version. npm's default
`latest` tag can point to an older preview. See the
[release channels](https://github.com/Agentplat/agentplat/blob/main/docs/release-channels.md)
for distribution status and version selection.

Policies are immutable by tenant/domain/ID/version. Segment state uses revision
and predecessor-digest CAS. A successful state transition and its exact
decision journal record commit in one transaction.

The package provides persistence and restart continuity, not outcome truth,
approval authority or external-effect execution. Construction performs no I/O;
the host owns the pool, schema, backups and migration lifecycle.

## Standing permissions

Run `runStandingPermissionMigrationsV1(pool, { schema, createSchema: true })`
before constructing `new PostgresStandingPermissionStoreV1(pool, { schema })`.
The opt-in migration has its own ledger. A row lock scopes changes, usage and
audit to the tenant, agent and owner tuple. Budget and external-effect outcome
records are managed by the host's Action Admission and transport.
