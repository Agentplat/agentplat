/** A stable operation key and the caller's fingerprint of its immutable input. */
export interface RecoverableExecutionIdentity {
  readonly operationId: string;
  readonly inputDigest: string;
}

export type RecoverableExecutionRecord<Value> =
  | {
      readonly inputDigest: string;
      readonly status: "completed";
      readonly value: Value;
    }
  | { readonly inputDigest: string; readonly status: "unconfirmed" };

export interface RecoverableExecutionPorts<Value, Receipt> {
  /** Atomically grant at most one invocation for an operation across callers and restarts. */
  reserve(
    identity: RecoverableExecutionIdentity,
  ): Promise<"acquired" | "existing" | "denied">;

  read(
    identity: RecoverableExecutionIdentity,
  ): Promise<RecoverableExecutionRecord<Value> | undefined>;

  /** Durably create the result before settlement. Repeated writes must reject differing records. */
  write(
    identity: RecoverableExecutionIdentity,
    record: RecoverableExecutionRecord<Value>,
  ): Promise<void>;

  /** Idempotent for the operation and recorded value, including concurrent calls and lost acknowledgements. */
  settle(
    identity: RecoverableExecutionIdentity,
    value: Value,
  ): Promise<Receipt>;
}

export type RecoverableExecutionOutcome<Value, Receipt> =
  | {
      readonly status: "completed";
      readonly value: Value;
      readonly receipt: Receipt;
    }
  | { readonly status: "conflict" | "denied" | "pending" | "unconfirmed" };

/**
 * Reuse a durable result or invoke once after reservation and persist its result
 * before settlement. The caller supplies all persistence, authority and metering
 * policy. Delivery is a separate operation.
 */
export async function runRecoverableExecution<Value, Receipt>(
  identity: RecoverableExecutionIdentity,
  ports: RecoverableExecutionPorts<Value, Receipt>,
  /** Validate and prepare invocation inputs without external effects. */
  prepare: () => () => Promise<Value>,
): Promise<RecoverableExecutionOutcome<Value, Receipt>> {
  async function recover(
    record: RecoverableExecutionRecord<Value>,
  ): Promise<RecoverableExecutionOutcome<Value, Receipt>> {
    if (record.inputDigest !== identity.inputDigest)
      return { status: "conflict" };
    if (record.status === "unconfirmed") return { status: "unconfirmed" };
    const receipt = await ports.settle(identity, record.value);
    return { status: "completed", value: record.value, receipt };
  }

  const previous = await ports.read(identity);
  if (previous) return recover(previous);

  const invoke = prepare();
  const reservation = await ports.reserve(identity);
  if (reservation === "denied") return { status: "denied" };
  if (reservation === "existing") {
    const saved = await ports.read(identity);
    return saved ? recover(saved) : { status: "pending" };
  }
  if (reservation !== "acquired")
    throw new TypeError("Invalid execution reservation");

  let value: Value;
  try {
    value = await invoke();
  } catch {
    await ports.write(identity, {
      inputDigest: identity.inputDigest,
      status: "unconfirmed",
    });
    return { status: "unconfirmed" };
  }

  const record = {
    inputDigest: identity.inputDigest,
    status: "completed",
    value,
  } as const;
  await ports.write(identity, record);
  return recover(record);
}
