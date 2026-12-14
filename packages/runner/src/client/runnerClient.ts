import type {
  HubCancellationMessage,
  HubMessage,
  JsonValue,
  RunnerRegistration,
} from "../index.js";
// Event handlers use method variance to accept DOM and Node WebSocket event shapes.
type SocketListener<T> = { handle(event: T): void }["handle"];
export interface RunnerSocket {
  readonly readyState: number;
  onopen: SocketListener<unknown> | null;
  onclose: SocketListener<unknown> | null;
  onerror: SocketListener<unknown> | null;
  onmessage: SocketListener<{ data: unknown }> | null;
  send(data: string): void;
  close(): void;
}
export interface RunnerClientOptions extends RunnerRegistration {
  url: string;
  tenantId: string;
  token: string;
  /** Inject a WebSocket implementation for Node versions without a global WebSocket. */
  socketFactory?: (url: string) => RunnerSocket;
  onError?: (error: unknown) => void;
}
/** Correlation and cooperative cancellation for a single delivery. */
export interface RunnerAttemptContext {
  /** Stable within a tenant across redelivery. Use with tenantId for downstream idempotency. */
  readonly taskId: string;
  readonly tenantId: string;
  /** Lease token unique to this delivery. */
  readonly leaseId: string;
  /** One-based delivery attempt. */
  readonly attempt: number;
  /** Absolute lease expiry as an ISO timestamp, when supplied by the Hub. */
  readonly deadlineAt?: string;
  /** Aborts on cancellation, lease expiry or loss of the delivering socket. */
  readonly signal: AbortSignal;
}

type RunnerHandler = (
  payload: JsonValue,
  context: RunnerAttemptContext,
) => Promise<JsonValue>;

export class AgentPlatRunnerClient {
  private handlers = new Map<string, RunnerHandler>();
  private socket?: RunnerSocket;
  private stopped = true;
  private attempts = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private active = new Set<{
    socket: RunnerSocket;
    taskId: string;
    leaseId: string;
    controller: AbortController;
  }>();
  constructor(private options: RunnerClientOptions) {
    if (
      !Number.isInteger(options.concurrencyLimit) ||
      options.concurrencyLimit < 1
    )
      throw new TypeError("Invalid concurrencyLimit");
  }
  registerHandler(action: string, handler: RunnerHandler): this {
    this.handlers.set(action, handler);
    return this;
  }
  connect(): void {
    if (!this.stopped) return;
    this.stopped = false;
    if (!this.active.size) this.open();
  }
  disconnect(): void {
    this.stopped = true;
    clearTimeout(this.timer);
    this.timer = undefined;
    const socket = this.socket;
    this.socket = undefined;
    if (socket) {
      this.abortSocket(socket);
      socket.close();
    }
  }
  private open(): void {
    if (this.stopped) return;
    try {
      const url = new URL(this.options.url);
      url.searchParams.set("tenantId", this.options.tenantId);
      url.searchParams.set("token", this.options.token);
      const socket = (
        this.options.socketFactory ??
        ((address) => {
          const runtime = globalThis as unknown as {
            WebSocket: new (url: string) => RunnerSocket;
          };
          return new runtime.WebSocket(address);
        })
      )(url.toString());
      this.socket = socket;
      socket.onopen = () =>
        socket.send(
          JSON.stringify({
            type: "register",
            supportsCancellation: true,
            runner: {
              runnerId: this.options.runnerId,
              name: this.options.name,
              capabilities: this.options.capabilities,
              concurrencyLimit: this.options.concurrencyLimit,
            },
          }),
        );
      socket.onmessage = (event) => {
        try {
          void this.message(
            socket,
            JSON.parse(String(event.data)) as
              HubMessage | HubCancellationMessage,
          ).catch((e) => this.options.onError?.(e));
        } catch (e) {
          this.options.onError?.(e);
        }
      };
      socket.onerror = () => socket.close();
      socket.onclose = () => {
        this.abortSocket(socket);
        if (this.socket === socket) {
          this.socket = undefined;
          this.schedule();
        }
      };
    } catch (error) {
      this.options.onError?.(error);
      this.schedule();
    }
  }
  private abortSocket(socket: RunnerSocket): void {
    for (const active of this.active)
      if (active.socket === socket)
        active.controller.abort(new Error("Runner connection lost"));
  }
  private schedule(): void {
    // Keep orphaned handlers in the local capacity budget until they exit.
    if (
      this.stopped ||
      this.socket ||
      this.active.size ||
      this.timer !== undefined
    )
      return;
    const delay = Math.min(30_000, 500 * 2 ** Math.min(this.attempts++, 6));
    this.timer = setTimeout(
      () => {
        this.timer = undefined;
        this.open();
      },
      delay + Math.random() * delay * 0.2,
    );
  }
  private async message(
    socket: RunnerSocket,
    message: HubMessage | HubCancellationMessage,
  ): Promise<void> {
    if (socket !== this.socket || this.stopped) return;
    if (message.type === "registered") {
      this.attempts = 0;
      return;
    }
    if (message.type === "ping") {
      socket.send(JSON.stringify({ type: "pong" }));
      return;
    }
    if (message.type === "cancel") {
      for (const active of this.active)
        if (
          active.socket === socket &&
          active.taskId === message.taskId &&
          active.leaseId === message.leaseId
        )
          active.controller.abort(new Error("Runner task cancelled"));
      return;
    }
    if (message.type !== "task") return;
    const task = message.task;
    const reply = (value: object) => {
      if (socket === this.socket && socket.readyState === 1)
        socket.send(
          JSON.stringify({ taskId: task.id, leaseId: task.leaseId, ...value }),
        );
    };
    if (!task.leaseId)
      throw new Error("Runner task is missing its lease token");
    for (const active of this.active)
      if (
        active.socket === socket &&
        active.taskId === task.id &&
        active.leaseId === task.leaseId
      )
        return;
    if (this.active.size >= this.options.concurrencyLimit) {
      reply({ type: "failed", error: "Local concurrency limit reached" });
      return;
    }
    const controller = new AbortController();
    const active = {
      socket,
      taskId: task.id,
      leaseId: task.leaseId,
      controller,
    };
    this.active.add(active);
    const deadline = Date.parse(task.leaseExpiresAt ?? "");
    const remaining = deadline - Date.now();
    const expire = () => controller.abort(new Error("Runner lease expired"));
    if (remaining <= 0) expire();
    const timer = remaining > 0 ? setTimeout(expire, remaining) : undefined;
    const clearDeadline = () => clearTimeout(timer);
    controller.signal.addEventListener("abort", clearDeadline, { once: true });
    try {
      controller.signal.throwIfAborted();
      const handler = this.handlers.get(task.action);
      if (!handler) throw new Error(`No handler for ${task.action}`);
      const result = await handler(task.payload, {
        tenantId: this.options.tenantId,
        taskId: task.id,
        leaseId: task.leaseId,
        attempt: (task.retries ?? 0) + 1,
        deadlineAt: task.leaseExpiresAt ?? undefined,
        signal: controller.signal,
      });
      reply({ type: "completed", result });
    } catch (error) {
      reply({
        type: "failed",
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      clearDeadline();
      controller.signal.removeEventListener("abort", clearDeadline);
      this.active.delete(active);
      this.schedule();
    }
  }
}
