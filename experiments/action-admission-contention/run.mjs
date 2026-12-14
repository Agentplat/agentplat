import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { Pool } from "pg";
import {
  PostgresActionAdmissionStoreV1,
  runActionAdmissionMigrationsV1,
} from "../../packages/collective-control-postgres/dist/action-admission.js";
import { ActionAdmissionServiceV1 } from "../../packages/inference-control/dist/action-admission.js";
import {
  accounts,
  fences,
  request,
} from "../../tests/helpers/action-admission-scenarios.mjs";
import { summarizeDurations } from "../../scripts/mesh-benchmark-measurement.mjs";

const host = process.env.PGHOST;
assert.ok(
  host?.startsWith("/") || ["127.0.0.1", "::1", "localhost"].includes(host),
  "Set PGHOST to an isolated local PostgreSQL endpoint",
);
const rateInput = process.env.BENCHMARK_INFRA_USD_PER_HOUR;
const rate = rateInput === undefined ? null : Number(rateInput);
assert.ok(
  rate === null ||
    (rateInput.trim() !== "" && Number.isFinite(rate) && rate >= 0),
);
const concurrency = 4;
const pool = new Pool({
  host,
  max: concurrency,
  connectionTimeoutMillis: 5_000,
});
const observations = [];

try {
  for (const volume of [20, 80]) {
    for (const [distribution, schedule] of [
      ["balanced", [0, 1, 2]],
      ["hot", [0, 0, 1, 0, 0, 0, 0, 1, 0, 2, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]],
    ]) {
      observations.push(await runCell(volume, distribution, schedule));
    }
  }
  console.log(
    JSON.stringify(
      { schemaVersion: 1, concurrency, diagnosticOnly: true, observations },
      null,
      2,
    ),
  );
} finally {
  await pool.end();
}

async function runCell(volume, distribution, schedule) {
  const schema = `admission_bench_${randomBytes(8).toString("hex")}`;
  await pool.query(`CREATE SCHEMA "${schema}"`);
  try {
    await runActionAdmissionMigrationsV1(pool, { schema });
    const organizations = [];
    for (let index = 0; index < 3; index += 1) {
      const tenantId = `tenant:benchmark-${index}`;
      const store = new PostgresActionAdmissionStoreV1(pool, {
        schema,
        tenantId,
      });
      const service = new ActionAdmissionServiceV1(store);
      for (const fence of fences) await service.configureFence(tenantId, fence);
      for (const account of accounts) {
        await service.configureBudget(tenantId, {
          ...account,
          maximumUnits: volume * 10,
        });
      }
      const admissionDelays = [];
      const reserveTimes = [];
      const measuredService = new ActionAdmissionServiceV1({
        transaction(id, operation, approval) {
          const started = performance.now();
          return store.transaction(
            id,
            (state) => {
              admissionDelays.push(performance.now() - started);
              return operation(state);
            },
            approval,
          );
        },
      });
      organizations.push({
        tenantId,
        store,
        service,
        measuredService,
        admissionDelays,
        reserveTimes,
        issued: [],
      });
    }
    const started = performance.now();
    for (let offset = 0; offset < volume; offset += concurrency) {
      await Promise.all(
        Array.from(
          { length: Math.min(concurrency, volume - offset) },
          async (_, batchIndex) => {
            const index = offset + batchIndex;
            const org = organizations[schedule[index % schedule.length]];
            const quote = request(`effect:benchmark-${index}`, {
              tenantId: org.tenantId,
            });
            const from = performance.now();
            const result = await org.measuredService.reserve(quote);
            org.reserveTimes.push(performance.now() - from);
            assert.equal(result.status, "admitted");
            org.issued.push(result.receipt);
          },
        ),
      );
    }
    const wallTimeMs = performance.now() - started;
    const tenants = [];
    for (const org of organizations) {
      const count = org.issued.length;
      assert.ok(count > 0);
      const first = org.issued[0];
      assert.equal(
        (await org.service.reserve(first.request)).status,
        "replayed",
      );
      const proof = async () => ({
        requestDigest: first.requestDigest,
        outcome: "not_applied",
        proofRef: "terminal:benchmark:receipt",
      });
      await Promise.all([
        org.service.reconcile(org.tenantId, first.request.effectId, proof),
        org.service.reconcile(org.tenantId, first.request.effectId, proof),
      ]);
      const state = await org.store.transaction(org.tenantId, (state) => ({
        state,
        result: state,
      }));
      assert.equal(state.effects.length, count);
      assert.equal(
        new Set(state.effects.map(({ request }) => request.effectId)).size,
        count,
      );
      assert.deepEqual(
        state.budgets.map(({ usedUnits }) => usedUnits),
        [count - 1, (count - 1) * 10],
      );
      const { rows } = await pool.query(
        `SELECT pg_column_size(record) AS bytes FROM "${schema}".action_admission_states_v1 WHERE tenant_id = $1`,
        [org.tenantId],
      );
      tenants.push({
        organization: org.tenantId,
        syntheticReservations: count,
        timeUntilLockedStateCallback: summarizeDurations(org.admissionDelays),
        reserveLatency: summarizeDurations(org.reserveTimes),
        persistedRecordBytes: rows[0].bytes,
        syntheticBudgetUsed: state.budgets.map(({ account, usedUnits }) => ({
          unit: account.unit,
          usedUnits,
        })),
      });
    }
    return {
      volume,
      distribution,
      measuredReservations: volume,
      admissionWallTimeMs: wallTimeMs,
      modeledInfraUsdPerReservation:
        rate === null ? null : (rate * wallTimeMs) / (3_600_000 * volume),
      tenants,
    };
  } finally {
    await pool.query(`DROP SCHEMA "${schema}" CASCADE`);
  }
}
