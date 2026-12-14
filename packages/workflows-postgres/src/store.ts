import {
  WorkflowValidationErrorV1,
  validateProcessDefinitionV1,
  validateProcessRunV1,
  validateProcessSignalV1,
  validateTaskDefinitionV1,
  validateTaskRunV1,
  type ProcessDefinitionV1,
  type ProcessRunV1,
  type ProcessSignalV1,
  type RunnableProcessCursorV1,
  type SubjectReferenceV1,
  type TaskDefinitionV1,
  type TaskRunStatusV1,
  type TaskRunV1,
  type WorkflowDigestV1,
  type WorkflowOperationRecordV1,
  type WorkflowStoreV1,
} from "@agentplat/workflows";
import {
  defaultPostgresSchema,
  normalizePostgresIdentifier,
  quotePostgresIdentifier,
} from "@agentplat/postgres";
import type { Pool, PoolClient } from "pg";

export interface PostgresWorkflowStoreOptionsV1 {
  readonly schema?: string;
}

interface JsonRow {
  readonly value: unknown;
}

/** PostgreSQL implementation of the portable WorkflowStoreV1 contract. */
export class PostgresWorkflowStoreV1 implements WorkflowStoreV1 {
  readonly #prefix: string;

  constructor(
    readonly pool: Pool,
    options: PostgresWorkflowStoreOptionsV1 = {},
  ) {
    if (!pool) throw new TypeError("PostgreSQL workflow pool is required");
    this.#prefix = `${quotePostgresIdentifier(
      normalizePostgresIdentifier(
        options.schema ?? defaultPostgresSchema,
        "schema",
      ),
    )}.`;
  }

  async registerTaskDefinition(
    tenantId: string,
    definitionInput: TaskDefinitionV1,
  ): Promise<"created" | "replayed"> {
    required(tenantId, "tenantId");
    const definition = validateTaskDefinitionV1(definitionInput);
    const result = await this.pool.query(
      `INSERT INTO ${this.#prefix}workflow_task_definitions
        (tenant_id, task_definition_id, task_definition_version,
         definition_digest, definition)
       VALUES ($1,$2,$3,$4,$5::jsonb)
       ON CONFLICT DO NOTHING`,
      [
        tenantId,
        definition.taskDefinitionId,
        definition.version,
        definition.definitionDigest,
        JSON.stringify(definition),
      ],
    );
    if ((result.rowCount ?? 0) === 1) return "created";
    const current = await this.getTaskDefinition(
      tenantId,
      definition.taskDefinitionId,
      definition.version,
    );
    if (!current || current.definitionDigest !== definition.definitionDigest)
      conflict("workflow_task_definition_conflict");
    return "replayed";
  }

  async getTaskDefinition(
    tenantId: string,
    taskDefinitionId: string,
    taskDefinitionVersion: string,
  ): Promise<TaskDefinitionV1 | undefined> {
    required(tenantId, "tenantId");
    required(taskDefinitionId, "taskDefinitionId");
    required(taskDefinitionVersion, "taskDefinitionVersion");
    const result = await this.pool.query<JsonRow>(
      `SELECT definition AS value
         FROM ${this.#prefix}workflow_task_definitions
        WHERE tenant_id=$1 AND task_definition_id=$2
          AND task_definition_version=$3`,
      [tenantId, taskDefinitionId, taskDefinitionVersion],
    );
    return result.rows[0]
      ? validateTaskDefinitionV1(result.rows[0].value as TaskDefinitionV1)
      : undefined;
  }

  async registerProcessDefinition(
    tenantId: string,
    definitionInput: ProcessDefinitionV1,
  ): Promise<"created" | "replayed"> {
    required(tenantId, "tenantId");
    const definition = validateProcessDefinitionV1(definitionInput);
    const result = await this.pool.query(
      `INSERT INTO ${this.#prefix}workflow_process_definitions
        (tenant_id, process_id, process_version, definition_digest, definition)
       VALUES ($1,$2,$3,$4,$5::jsonb)
       ON CONFLICT DO NOTHING`,
      [
        tenantId,
        definition.processId,
        definition.version,
        definition.definitionDigest,
        JSON.stringify(definition),
      ],
    );
    if ((result.rowCount ?? 0) === 1) return "created";
    const current = await this.getProcessDefinition(
      tenantId,
      definition.processId,
      definition.version,
    );
    if (!current || current.definitionDigest !== definition.definitionDigest)
      conflict("workflow_process_definition_conflict");
    return "replayed";
  }

  async getProcessDefinition(
    tenantId: string,
    processId: string,
    processVersion: string,
  ): Promise<ProcessDefinitionV1 | undefined> {
    required(tenantId, "tenantId");
    required(processId, "processId");
    required(processVersion, "processVersion");
    const result = await this.pool.query<JsonRow>(
      `SELECT definition AS value
         FROM ${this.#prefix}workflow_process_definitions
        WHERE tenant_id=$1 AND process_id=$2 AND process_version=$3`,
      [tenantId, processId, processVersion],
    );
    return result.rows[0]
      ? validateProcessDefinitionV1(result.rows[0].value as ProcessDefinitionV1)
      : undefined;
  }

  async createProcessRun(runInput: ProcessRunV1): Promise<boolean> {
    return this.#createProcessRun(runInput);
  }

  async createProcessRunWithStart(
    run: ProcessRunV1,
    operationInput: WorkflowOperationRecordV1,
  ): Promise<boolean> {
    const operation = validateOperation(operationInput);
    if (
      operation.operationKind !== "start" ||
      operation.tenantId !== run.tenantId ||
      operation.runId !== run.runId ||
      run.revision !== 0 ||
      operation.pending
    )
      throw new TypeError("workflow_start_receipt_invalid");
    return this.#createProcessRun(run, operation);
  }

  async #createProcessRun(
    runInput: ProcessRunV1,
    operation?: WorkflowOperationRecordV1,
  ): Promise<boolean> {
    const run = validateProcessRunV1(runInput);
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query(
        `INSERT INTO ${this.#prefix}workflow_process_runs
          (tenant_id,run_id,process_id,process_version,definition_digest,
           revision,state_digest,status,subject_type,subject_id,state,
           created_at,updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13)
         ON CONFLICT DO NOTHING`,
        processRunValues(run),
      );
      if ((result.rowCount ?? 0) === 0) {
        await client.query("ROLLBACK");
        return false;
      }
      if (operation && !(await this.#insertOperation(client, operation))) {
        await client.query("ROLLBACK");
        return false;
      }
      await this.#appendTransition(client, run, null);
      await client.query("COMMIT");
      return true;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async getProcessRun(
    tenantId: string,
    runId: string,
  ): Promise<ProcessRunV1 | undefined> {
    required(tenantId, "tenantId");
    required(runId, "runId");
    const result = await this.pool.query<JsonRow>(
      `SELECT state AS value FROM ${this.#prefix}workflow_process_runs
        WHERE tenant_id=$1 AND run_id=$2`,
      [tenantId, runId],
    );
    return result.rows[0]
      ? validateProcessRunV1(result.rows[0].value as ProcessRunV1)
      : undefined;
  }

  async listRunnableProcessRuns(input: {
    readonly tenantId?: string;
    readonly limit: number;
  }): Promise<ProcessRunV1[]> {
    limit(input.limit, "limit", 1_000);
    const values: unknown[] = [];
    const tenant = input.tenantId
      ? `tenant_id=$${values.push(input.tenantId)}`
      : "TRUE";
    values.push(input.limit);
    const result = await this.pool.query<JsonRow>(
      `SELECT state AS value FROM ${this.#prefix}workflow_process_runs
        WHERE ${tenant} AND status IN ('pending','running','waiting','canceling')
        ORDER BY updated_at,run_id LIMIT $${values.length}`,
      values,
    );
    return result.rows.map((row) =>
      validateProcessRunV1(row.value as ProcessRunV1),
    );
  }

  async listRunnableProcessPage(input: {
    readonly tenantId?: string;
    readonly limit: number;
    readonly cursor?: RunnableProcessCursorV1;
  }): Promise<{
    readonly runs: readonly ProcessRunV1[];
    readonly nextCursor: RunnableProcessCursorV1 | null;
  }> {
    limit(input.limit, "limit", 1_000);
    const tenantScope = input.tenantId ?? null;
    if (tenantScope !== null) required(tenantScope, "tenantId");
    const { cursor } = input;
    if (cursor) {
      if (
        cursor.schemaVersion !== 1 ||
        cursor.tenantScope !== tenantScope ||
        (tenantScope !== null && cursor.tenantId !== tenantScope) ||
        (cursor.priority !== 0 && cursor.priority !== 1) ||
        typeof cursor.dueBy !== "string" ||
        !Number.isFinite(Date.parse(cursor.dueBy)) ||
        new Date(cursor.dueBy).toISOString() !== cursor.dueBy
      )
        throw new TypeError("workflow_runnable_cursor_invalid");
      required(cursor.tenantId, "cursor.tenantId");
      required(cursor.runId, "cursor.runId");
    }
    const dueBy = cursor?.dueBy ?? new Date().toISOString();
    const result = await this.pool.query<
      JsonRow & {
        priority: RunnableProcessCursorV1["priority"];
      }
    >(
      `SELECT state AS value, priority FROM (
         SELECT tenant_id, run_id, state, CASE WHEN EXISTS (
           SELECT FROM jsonb_array_elements(state->'stageStates') AS stage
           WHERE stage->>'status' = 'waiting'
             AND (stage->>'waitUntil') COLLATE "C" <= $1::text
         ) THEN 0 ELSE 1 END AS priority
         FROM ${this.#prefix}workflow_process_runs
         WHERE ($2::text IS NULL OR tenant_id = $2)
           AND status IN ('pending','running','waiting','canceling')
       ) AS runnable
       WHERE ($3::integer IS NULL OR (priority, tenant_id, run_id) > ($3, $4, $5))
       ORDER BY priority, tenant_id, run_id LIMIT $6`,
      [
        dueBy,
        tenantScope,
        cursor?.priority,
        cursor?.tenantId,
        cursor?.runId,
        input.limit + 1,
      ],
    );
    const rows = result.rows.slice(0, input.limit);
    const runs = rows.map((row) =>
      validateProcessRunV1(row.value as ProcessRunV1),
    );
    const last = runs.at(-1);
    return {
      runs,
      nextCursor:
        last && result.rows.length > input.limit
          ? {
              schemaVersion: 1,
              dueBy,
              tenantScope,
              priority: rows[rows.length - 1]!.priority,
              tenantId: last.tenantId,
              runId: last.runId,
            }
          : null,
    };
  }

  async listProcessRuns(input: {
    readonly tenantId: string;
    readonly status?: ProcessRunV1["status"];
    readonly updatedBefore?: string;
    readonly limit?: number;
  }): Promise<ProcessRunV1[]> {
    required(input.tenantId, "tenantId");
    const maximum = input.limit ?? 100;
    limit(maximum, "limit", 1_000);
    const values: unknown[] = [input.tenantId];
    const conditions = ["tenant_id=$1"];
    if (input.status) {
      conditions.push(`status=$${values.push(input.status)}`);
    }
    if (input.updatedBefore) {
      conditions.push(`updated_at<$${values.push(input.updatedBefore)}`);
    }
    values.push(maximum);
    const result = await this.pool.query<JsonRow>(
      `SELECT state AS value FROM ${this.#prefix}workflow_process_runs
        WHERE ${conditions.join(" AND ")}
        ORDER BY updated_at,run_id LIMIT $${values.length}`,
      values,
    );
    return result.rows.map((row) =>
      validateProcessRunV1(row.value as ProcessRunV1),
    );
  }

  async compareAndSetProcessRun(input: {
    readonly expectedRevision: number;
    readonly expectedStateDigest: WorkflowDigestV1;
    readonly run: ProcessRunV1;
    readonly expectedSignalCount?: number;
    readonly operation?: WorkflowOperationRecordV1;
    readonly operationLimit?: number;
  }): Promise<boolean> {
    const run = validateProcessRunV1(input.run);
    const operation = input.operation && validateOperation(input.operation);
    if (
      operation &&
      (operation.pending ||
        operation.tenantId !== run.tenantId ||
        operation.runId !== run.runId)
    )
      throw new TypeError("workflow_transition_operation_mismatch");
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      if (input.expectedSignalCount !== undefined) {
        await this.#lockProcessRun(client, run.tenantId, run.runId);
        const count = await this.#countSignals(client, run.tenantId, run.runId);
        if (count !== input.expectedSignalCount) {
          await client.query("ROLLBACK");
          return false;
        }
      }
      const result = await client.query(
        `UPDATE ${this.#prefix}workflow_process_runs SET
          process_id=$3,process_version=$4,definition_digest=$5,revision=$6,
          state_digest=$7,status=$8,subject_type=$9,subject_id=$10,
          state=$11::jsonb,updated_at=$12
         WHERE tenant_id=$1 AND run_id=$2 AND revision=$13 AND state_digest=$14
           AND process_id=$3 AND process_version=$4 AND definition_digest=$5`,
        [
          ...processRunUpdateValues(run),
          input.expectedRevision,
          input.expectedStateDigest,
        ],
      );
      if ((result.rowCount ?? 0) === 0) {
        await client.query("ROLLBACK");
        return false;
      }
      if (
        operation &&
        !(await this.#commitOperation(client, operation, input.operationLimit))
      ) {
        await client.query("ROLLBACK");
        return false;
      }
      await this.#appendTransition(client, run, input.expectedStateDigest);
      await client.query("COMMIT");
      return true;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async createTaskRun(runInput: TaskRunV1): Promise<boolean> {
    const run = validateTaskRunV1(runInput);
    const result = await this.pool.query(
      `INSERT INTO ${this.#prefix}workflow_task_runs
        (tenant_id,task_run_id,process_run_id,stage_id,attempt,revision,
         idempotency_key,input_digest,binding_digest,lease_owner_id,lease_token,
         lease_generation,lease_expires_at,status,subject_type,subject_id,
         state_digest,state,created_at,updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18::jsonb,$19,$20)
       ON CONFLICT DO NOTHING`,
      taskRunValues(run),
    );
    if ((result.rowCount ?? 0) === 1) return true;
    const current = await this.getTaskRun(run.tenantId, run.taskRunId);
    if (current) {
      if (current.stateDigest !== run.stateDigest)
        conflict("workflow_task_run_identity_conflict");
      return false;
    }
    const idempotent = await this.findTaskRunByIdempotencyKey(
      run.tenantId,
      run.idempotencyKey,
    );
    if (idempotent) conflict("workflow_task_idempotency_conflict");
    conflict("workflow_task_run_insert_conflict");
  }

  async getTaskRun(
    tenantId: string,
    taskRunId: string,
  ): Promise<TaskRunV1 | undefined> {
    required(tenantId, "tenantId");
    required(taskRunId, "taskRunId");
    const result = await this.pool.query<JsonRow>(
      `SELECT state AS value FROM ${this.#prefix}workflow_task_runs
        WHERE tenant_id=$1 AND task_run_id=$2`,
      [tenantId, taskRunId],
    );
    return result.rows[0]
      ? validateTaskRunV1(result.rows[0].value as TaskRunV1)
      : undefined;
  }

  async findTaskRunByIdempotencyKey(
    tenantId: string,
    idempotencyKey: string,
  ): Promise<TaskRunV1 | undefined> {
    required(tenantId, "tenantId");
    required(idempotencyKey, "idempotencyKey");
    const result = await this.pool.query<JsonRow>(
      `SELECT state AS value FROM ${this.#prefix}workflow_task_runs
        WHERE tenant_id=$1 AND idempotency_key=$2`,
      [tenantId, idempotencyKey],
    );
    return result.rows[0]
      ? validateTaskRunV1(result.rows[0].value as TaskRunV1)
      : undefined;
  }

  async listTaskRuns(input: {
    readonly tenantId: string;
    readonly processRunId?: string;
    readonly status?: TaskRunStatusV1;
    readonly subject?: SubjectReferenceV1;
  }): Promise<TaskRunV1[]> {
    required(input.tenantId, "tenantId");
    const values: unknown[] = [input.tenantId];
    const conditions = ["tenant_id=$1"];
    if (input.processRunId)
      conditions.push(`process_run_id=$${values.push(input.processRunId)}`);
    if (input.status) conditions.push(`status=$${values.push(input.status)}`);
    if (input.subject) {
      conditions.push(
        `subject_type=$${values.push(input.subject.subjectType)}`,
      );
      conditions.push(`subject_id=$${values.push(input.subject.subjectId)}`);
    }
    const result = await this.pool.query<JsonRow>(
      `SELECT state AS value FROM ${this.#prefix}workflow_task_runs
        WHERE ${conditions.join(" AND ")} ORDER BY created_at,task_run_id`,
      values,
    );
    return result.rows.map((row) => validateTaskRunV1(row.value as TaskRunV1));
  }

  async listStuckTaskRuns(input: {
    readonly tenantId: string;
    readonly updatedBefore: string;
    readonly limit?: number;
  }): Promise<TaskRunV1[]> {
    required(input.tenantId, "tenantId");
    const maximum = input.limit ?? 100;
    limit(maximum, "limit", 1_000);
    const result = await this.pool.query<JsonRow>(
      `SELECT state AS value FROM ${this.#prefix}workflow_task_runs
        WHERE tenant_id=$1 AND status IN ('claimed','running','indeterminate')
          AND updated_at<$2
        ORDER BY updated_at,task_run_id LIMIT $3`,
      [input.tenantId, input.updatedBefore, maximum],
    );
    return result.rows.map((row) => validateTaskRunV1(row.value as TaskRunV1));
  }

  async listExpiredTaskRuns(input: {
    readonly tenantId: string;
    readonly logicalTime: string;
    readonly limit?: number;
  }): Promise<TaskRunV1[]> {
    required(input.tenantId, "tenantId");
    const maximum = input.limit ?? 100;
    limit(maximum, "limit", 1_000);
    const result = await this.pool.query<JsonRow>(
      `SELECT state AS value FROM ${this.#prefix}workflow_task_runs
        WHERE tenant_id=$1 AND status IN ('claimed','running')
          AND lease_expires_at<=$2
        ORDER BY lease_expires_at,task_run_id LIMIT $3`,
      [input.tenantId, input.logicalTime, maximum],
    );
    return result.rows.map((row) => validateTaskRunV1(row.value as TaskRunV1));
  }

  async compareAndSetTaskRun(input: {
    readonly expectedRevision: number;
    readonly expectedStateDigest: WorkflowDigestV1;
    readonly run: TaskRunV1;
  }): Promise<boolean> {
    const run = validateTaskRunV1(input.run);
    const result = await this.pool.query(
      `UPDATE ${this.#prefix}workflow_task_runs SET
        process_run_id=$3,stage_id=$4,attempt=$5,revision=$6,
        idempotency_key=$7,input_digest=$8,binding_digest=$9,
        lease_owner_id=$10,lease_token=$11,lease_generation=$12,
        lease_expires_at=$13,status=$14,subject_type=$15,subject_id=$16,
        state_digest=$17,state=$18::jsonb,updated_at=$19
       WHERE tenant_id=$1 AND task_run_id=$2 AND revision=$20
         AND state_digest=$21 AND process_run_id=$3 AND stage_id=$4
         AND attempt=$5 AND idempotency_key=$7 AND input_digest=$8
         AND binding_digest=$9`,
      [
        ...taskRunUpdateValues(run),
        input.expectedRevision,
        input.expectedStateDigest,
      ],
    );
    return (result.rowCount ?? 0) === 1;
  }

  async getOperation(
    tenantId: string,
    operationKind: WorkflowOperationRecordV1["operationKind"],
    idempotencyKey: string,
  ): Promise<WorkflowOperationRecordV1 | undefined> {
    return this.#getOperation(
      this.pool,
      tenantId,
      operationKind,
      idempotencyKey,
    );
  }

  async #getOperation(
    client: Pool | PoolClient,
    tenantId: string,
    operationKind: WorkflowOperationRecordV1["operationKind"],
    idempotencyKey: string,
  ): Promise<WorkflowOperationRecordV1 | undefined> {
    const result = await client.query<JsonRow>(
      `SELECT operation AS value FROM ${this.#prefix}workflow_operations
        WHERE tenant_id=$1 AND operation_kind=$2 AND idempotency_key=$3`,
      [tenantId, operationKind, idempotencyKey],
    );
    return result.rows[0] ? validateOperation(result.rows[0].value) : undefined;
  }

  async saveOperation(
    recordInput: WorkflowOperationRecordV1,
  ): Promise<boolean> {
    const record = validateOperation(recordInput);
    if (await this.#insertOperation(this.pool, record)) return true;
    if (!record.pending && (await this.#completeOperation(this.pool, record)))
      return true;
    this.#assertSameOperation(
      await this.getOperation(
        record.tenantId,
        record.operationKind,
        record.idempotencyKey,
      ),
      record,
    );
    return false;
  }

  async #insertOperation(
    client: Pool | PoolClient,
    record: WorkflowOperationRecordV1,
  ): Promise<boolean> {
    const result = await client.query(
      `INSERT INTO ${this.#prefix}workflow_operations
        (tenant_id,operation_kind,idempotency_key,request_digest,run_id,operation)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb) ON CONFLICT DO NOTHING`,
      [
        record.tenantId,
        record.operationKind,
        record.idempotencyKey,
        record.requestDigest,
        record.runId,
        JSON.stringify(record),
      ],
    );
    return result.rowCount === 1;
  }

  async #completeOperation(
    client: Pool | PoolClient,
    record: WorkflowOperationRecordV1,
  ): Promise<boolean> {
    const result = await client.query(
      `UPDATE ${this.#prefix}workflow_operations
          SET operation=$6::jsonb
        WHERE tenant_id=$1 AND operation_kind=$2 AND idempotency_key=$3
          AND request_digest=$4 AND run_id=$5 AND operation @> '{"pending": true}'`,
      [
        record.tenantId,
        record.operationKind,
        record.idempotencyKey,
        record.requestDigest,
        record.runId,
        JSON.stringify(record),
      ],
    );
    return result.rowCount === 1;
  }

  async #commitOperation(
    client: PoolClient,
    record: WorkflowOperationRecordV1,
    maximumRetainedOperations?: number,
  ): Promise<boolean> {
    if (maximumRetainedOperations === undefined)
      return this.#completeOperation(client, record);
    const current = await this.#getOperation(
      client,
      record.tenantId,
      record.operationKind,
      record.idempotencyKey,
    );
    if (current) {
      this.#assertSameOperation(current, record);
      return current.pending ? this.#completeOperation(client, record) : false;
    }
    await this.#assertOperationCapacity(
      client,
      record,
      maximumRetainedOperations,
    );
    return this.#insertOperation(client, record);
  }

  #assertSameOperation(
    current: WorkflowOperationRecordV1 | undefined,
    record: WorkflowOperationRecordV1,
  ): asserts current is WorkflowOperationRecordV1 {
    if (
      !current ||
      current.requestDigest !== record.requestDigest ||
      current.runId !== record.runId
    )
      conflict("workflow_operation_idempotency_conflict");
  }

  async reserveOperation(
    recordInput: WorkflowOperationRecordV1,
    maximumRetainedOperations: number,
    signal?: {
      readonly value: ProcessSignalV1;
      readonly maximumRetainedSignals: number;
    },
  ): Promise<"reserved" | "pending" | "replayed"> {
    const record = validateOperation(recordInput);
    const { tenantId, operationKind, idempotencyKey, runId } = record;
    if (
      signal &&
      (operationKind !== "signal" ||
        signal.value.tenantId !== tenantId ||
        signal.value.runId !== runId)
    )
      throw new TypeError("workflow_signal_operation_mismatch");
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await this.#lockProcessRun(client, tenantId, runId);
      let current = await this.#getOperation(
        client,
        tenantId,
        operationKind,
        idempotencyKey,
      );
      if (!current) {
        await this.#assertOperationCapacity(
          client,
          record,
          maximumRetainedOperations,
        );
        if (await this.#insertOperation(client, { ...record, pending: true })) {
          if (signal)
            await this.#appendSignal(
              client,
              validateProcessSignalV1(signal.value),
              signal.maximumRetainedSignals,
            );
          await client.query("COMMIT");
          return "reserved";
        }
        current = await this.#getOperation(
          client,
          tenantId,
          operationKind,
          idempotencyKey,
        );
      }
      this.#assertSameOperation(current, record);
      await client.query("COMMIT");
      return current.pending ? "pending" : "replayed";
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async #assertOperationCapacity(
    client: PoolClient,
    operation: WorkflowOperationRecordV1,
    maximumRetainedOperations: number,
  ): Promise<void> {
    const retained = await client.query<{ count: string; has_cancel: boolean }>(
      `SELECT count(*) AS count, coalesce(bool_or(operation_kind='cancel'), false) AS has_cancel
         FROM ${this.#prefix}workflow_operations WHERE tenant_id=$1 AND run_id=$2`,
      [operation.tenantId, operation.runId],
    );
    const count = Number(retained.rows[0].count);
    if (
      count >= maximumRetainedOperations &&
      !(
        operation.operationKind === "cancel" &&
        count === maximumRetainedOperations &&
        !retained.rows[0].has_cancel
      )
    )
      throw new WorkflowValidationErrorV1(
        "workflow retained operation limit exceeded",
      );
  }

  async countOperations(tenantId: string, runId: string): Promise<number> {
    const result = await this.pool.query<{ readonly count: string | number }>(
      `SELECT count(*) AS count FROM ${this.#prefix}workflow_operations
        WHERE tenant_id=$1 AND run_id=$2`,
      [tenantId, runId],
    );
    const count = Number(result.rows[0]?.count ?? 0);
    if (!Number.isSafeInteger(count) || count < 0)
      throw new TypeError("workflow_operation_count_invalid");
    return count;
  }

  async appendSignal(
    signalInput: ProcessSignalV1,
  ): Promise<"created" | "replayed"> {
    const signal = validateProcessSignalV1(signalInput);
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await this.#lockProcessRun(client, signal.tenantId, signal.runId);
      const result = await this.#appendSignal(client, signal);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async #lockProcessRun(
    client: PoolClient,
    tenantId: string,
    runId: string,
  ): Promise<void> {
    await client.query(
      `SELECT 1 FROM ${this.#prefix}workflow_process_runs
        WHERE tenant_id=$1 AND run_id=$2 FOR NO KEY UPDATE`,
      [tenantId, runId],
    );
  }

  async countSignals(tenantId: string, runId: string): Promise<number> {
    return this.#countSignals(this.pool, tenantId, runId);
  }

  async #countSignals(
    client: Pool | PoolClient,
    tenantId: string,
    runId: string,
  ): Promise<number> {
    const result = await client.query<{ count: string }>(
      `SELECT count(*) AS count FROM ${this.#prefix}workflow_signals
        WHERE tenant_id=$1 AND run_id=$2`,
      [tenantId, runId],
    );
    return Number(result.rows[0].count);
  }

  async #appendSignal(
    client: PoolClient,
    signal: ProcessSignalV1,
    maximumRetainedSignals?: number,
  ): Promise<"created" | "replayed"> {
    const result = await client.query(
      `INSERT INTO ${this.#prefix}workflow_signals
        (tenant_id,run_id,signal_id,signal_type,correlation_key,signal_digest,
         received_at,signal)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb) ON CONFLICT DO NOTHING`,
      [
        signal.tenantId,
        signal.runId,
        signal.signalId,
        signal.signalType,
        signal.correlationKey ?? null,
        signal.signalDigest,
        signal.receivedAt,
        JSON.stringify(signal),
      ],
    );
    if ((result.rowCount ?? 0) === 1) {
      if (
        maximumRetainedSignals !== undefined &&
        (await this.#countSignals(client, signal.tenantId, signal.runId)) >
          maximumRetainedSignals
      )
        throw new WorkflowValidationErrorV1(
          "workflow retained signal limit exceeded",
        );
      return "created";
    }
    const current = (
      await client.query<JsonRow>(
        `SELECT signal AS value FROM ${this.#prefix}workflow_signals
          WHERE tenant_id=$1 AND run_id=$2 AND signal_id=$3`,
        [signal.tenantId, signal.runId, signal.signalId],
      )
    ).rows[0];
    if (
      !current ||
      validateProcessSignalV1(current.value as ProcessSignalV1).signalDigest !==
        signal.signalDigest
    )
      conflict("workflow_signal_idempotency_conflict");
    return "replayed";
  }

  async listSignals(
    tenantId: string,
    runId: string,
  ): Promise<ProcessSignalV1[]> {
    const result = await this.pool.query<JsonRow>(
      `SELECT signal AS value FROM ${this.#prefix}workflow_signals
        WHERE tenant_id=$1 AND run_id=$2 ORDER BY received_at,signal_id`,
      [tenantId, runId],
    );
    return result.rows.map((row) =>
      validateProcessSignalV1(row.value as ProcessSignalV1),
    );
  }

  async #appendTransition(
    client: PoolClient,
    run: ProcessRunV1,
    predecessorStateDigest: WorkflowDigestV1 | null,
  ): Promise<void> {
    await client.query(
      `INSERT INTO ${this.#prefix}workflow_transition_events
        (tenant_id,run_id,revision,predecessor_state_digest,state_digest,
         status,state,occurred_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8)`,
      [
        run.tenantId,
        run.runId,
        run.revision,
        predecessorStateDigest,
        run.stateDigest,
        run.status,
        JSON.stringify(run),
        run.updatedAt,
      ],
    );
  }
}

function processRunValues(run: ProcessRunV1): unknown[] {
  return [
    run.tenantId,
    run.runId,
    run.processId,
    run.processVersion,
    run.definitionDigest,
    run.revision,
    run.stateDigest,
    run.status,
    run.subject?.subjectType ?? null,
    run.subject?.subjectId ?? null,
    JSON.stringify(run),
    run.createdAt,
    run.updatedAt,
  ];
}

function processRunUpdateValues(run: ProcessRunV1): unknown[] {
  return [
    run.tenantId,
    run.runId,
    run.processId,
    run.processVersion,
    run.definitionDigest,
    run.revision,
    run.stateDigest,
    run.status,
    run.subject?.subjectType ?? null,
    run.subject?.subjectId ?? null,
    JSON.stringify(run),
    run.updatedAt,
  ];
}

function taskRunValues(run: TaskRunV1): unknown[] {
  return [
    run.tenantId,
    run.taskRunId,
    run.processRunId,
    run.stageId,
    run.attempt,
    run.revision,
    run.idempotencyKey,
    run.inputDigest,
    run.binding.bindingDigest,
    run.leaseOwnerId,
    run.leaseToken,
    run.leaseGeneration,
    run.leaseExpiresAt,
    run.status,
    run.subject?.subjectType ?? null,
    run.subject?.subjectId ?? null,
    run.stateDigest,
    JSON.stringify(run),
    run.createdAt,
    run.updatedAt,
  ];
}

function taskRunUpdateValues(run: TaskRunV1): unknown[] {
  return [
    run.tenantId,
    run.taskRunId,
    run.processRunId,
    run.stageId,
    run.attempt,
    run.revision,
    run.idempotencyKey,
    run.inputDigest,
    run.binding.bindingDigest,
    run.leaseOwnerId,
    run.leaseToken,
    run.leaseGeneration,
    run.leaseExpiresAt,
    run.status,
    run.subject?.subjectType ?? null,
    run.subject?.subjectId ?? null,
    run.stateDigest,
    JSON.stringify(run),
    run.updatedAt,
  ];
}

function validateOperation(input: unknown): WorkflowOperationRecordV1 {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new TypeError("workflow_operation_invalid");
  const value = input as Record<string, unknown>;
  const expected = [
    "tenantId",
    "operationKind",
    "idempotencyKey",
    "requestDigest",
    "runId",
    ...("pending" in value ? ["pending"] : []),
  ].sort();
  const actual = Object.getOwnPropertyNames(value).sort();
  if (
    actual.length !== expected.length ||
    actual.some((key, index) => key !== expected[index]) ||
    typeof value.tenantId !== "string" ||
    !["start", "signal", "cancel", "advance"].includes(
      String(value.operationKind),
    ) ||
    typeof value.idempotencyKey !== "string" ||
    typeof value.runId !== "string" ||
    ("pending" in value &&
      (value.pending !== true || value.operationKind === "start")) ||
    typeof value.requestDigest !== "string" ||
    !/^sha256:[0-9a-f]{64}$/u.test(value.requestDigest)
  )
    throw new TypeError("workflow_operation_invalid");
  return Object.freeze({ ...value }) as unknown as WorkflowOperationRecordV1;
}

function required(value: unknown, label: string): asserts value is string {
  if (typeof value !== "string" || value.length < 1 || value.length > 160)
    throw new TypeError(`workflow_${label}_invalid`);
}

function limit(value: unknown, label: string, maximum: number): void {
  if (
    !Number.isSafeInteger(value) ||
    (value as number) < 1 ||
    (value as number) > maximum
  )
    throw new RangeError(`workflow_${label}_invalid`);
}

function conflict(message: string): never {
  throw new WorkflowValidationErrorV1(message);
}
