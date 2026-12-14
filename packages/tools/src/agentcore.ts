import type { TenantContext } from "@agentplat/core";
import { invocationTimeout } from "./invocation-signal.js";
import type { ToolRegistry } from "./index.js";
import {
  createReadOnlyBrowserAdapter,
  type ReadOnlyBrowser,
} from "./read-only-browser.js";
import type { SourceReadAdapter, SourceReaderScope } from "./scoped-reads.js";

/** A fresh, host-credentialed AgentCore Browser session. */
export interface AgentCoreBrowserSession {
  readonly browser: ReadOnlyBrowser;
  stop(): Promise<void>;
}

/** Render granted web content in AgentCore using the existing offline read adapter. */
export function createAgentCoreBrowserReadAdapter(options: {
  readonly fetchPage: typeof fetch;
  readonly start: (signal: AbortSignal) => Promise<AgentCoreBrowserSession>;
}): SourceReadAdapter {
  return async (input) => {
    let session: AgentCoreBrowserSession | undefined;
    try {
      const read = createReadOnlyBrowserAdapter({
        fetchPage: options.fetchPage,
        browser: {
          async newContext(contextOptions) {
            session = await options.start(input.signal);
            input.signal.throwIfAborted();
            return session.browser.newContext(contextOptions);
          },
        },
      });
      return await read(input);
    } finally {
      await session?.stop();
    }
  };
}

const languages = ["python", "javascript", "typescript"] as const;
export type AgentCoreScriptLanguage = (typeof languages)[number];

export interface AgentCoreScript {
  readonly language: AgentCoreScriptLanguage;
  readonly code: string;
}

/** A fresh Code Interpreter session with host-configured network and lifetime. */
export interface AgentCoreCodeSession {
  /** Use executeCode and yield bounded text result blocks. */
  execute(script: AgentCoreScript, signal: AbortSignal): AsyncIterable<string>;
  /** Stop the session using a separate deadline from execute. */
  stop(): Promise<void>;
}

export interface AgentCoreCodeToolOptions {
  readonly scope: SourceReaderScope;
  /** Authorize this exact script using verified host state before AWS is called. */
  readonly authorize: (
    scope: SourceReaderScope,
    script: AgentCoreScript,
    tenant: TenantContext,
    signal: AbortSignal,
  ) => Promise<boolean>;
  readonly start: (signal: AbortSignal) => Promise<AgentCoreCodeSession>;
  readonly timeoutMs?: number;
}

const maxCodeBytes = 32_768;
const maxOutputBytes = 65_536;
const encoder = new TextEncoder();

function isLanguage(value: unknown): value is AgentCoreScriptLanguage {
  return languages.some((language) => language === value);
}

/** Register a code-only tool into the verified agent's dedicated registry. */
export async function registerAgentCoreCodeTool(
  registry: ToolRegistry,
  options: AgentCoreCodeToolOptions,
): Promise<void> {
  const { tenantId, actorId, agentId } = options.scope;
  const scope = Object.freeze({ tenantId, actorId, agentId });
  const { authorize, start, timeoutMs = 60_000 } = options;
  if (![tenantId, actorId, agentId].every((id) => id?.trim())) {
    throw new TypeError(
      "Code Interpreter requires a verified tenant, actor and agent",
    );
  }
  if (
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > 300_000
  ) {
    throw new RangeError("Invalid Code Interpreter timeout");
  }

  await registry.register(
    {
      id: "run_script",
      name: "run_script",
      description:
        "Execute an approved script in an isolated Code Interpreter session.",
      parameters: {
        type: "object",
        properties: {
          language: { enum: [...languages] },
          code: { type: "string" },
        },
        required: ["language", "code"],
        additionalProperties: false,
      },
    },
    {
      async invoke(input, { tenant, signal: callerSignal, deadlineAtMs }) {
        if (tenant.tenantId !== tenantId || tenant.actor?.actorId !== actorId) {
          return { ok: false, errorMessage: "Script execution denied" };
        }

        const { language, code, ...extra } = input;
        if (
          !isLanguage(language) ||
          typeof code !== "string" ||
          !code.trim() ||
          code.length > maxCodeBytes ||
          encoder.encode(code).byteLength > maxCodeBytes ||
          Object.keys(extra).length
        ) {
          return { ok: false, errorMessage: "Invalid script" };
        }

        const script = Object.freeze({ language, code });
        const timeout = invocationTimeout(timeoutMs, deadlineAtMs);
        const controller = new AbortController();
        const expire = () =>
          controller.abort(new Error("Script execution timed out"));
        if (timeout === 0) expire();
        const timer = timeout > 0 ? setTimeout(expire, timeout) : undefined;
        const signal = callerSignal
          ? AbortSignal.any([callerSignal, controller.signal])
          : controller.signal;
        let started = false;
        try {
          signal.throwIfAborted();
          if (!(await authorize(scope, script, tenant, signal))) {
            return { ok: false, errorMessage: "Script execution denied" };
          }
          signal.throwIfAborted();
          const session = await start(signal);
          try {
            signal.throwIfAborted();
            const blocks: string[] = [];
            let bytes = 0;
            started = true;
            for await (const block of session.execute(script, signal)) {
              signal.throwIfAborted();
              if (typeof block !== "string" || block.length > maxOutputBytes) {
                throw new Error("Invalid script output");
              }
              const length = encoder.encode(block).byteLength;
              bytes += length;
              if (bytes > maxOutputBytes)
                throw new Error("Script output exceeds its limit");
              if (length) blocks.push(block);
            }
            signal.throwIfAborted();
            return { ok: true, value: { output: blocks.join("") } };
          } finally {
            await session.stop();
          }
        } catch {
          return {
            ok: false,
            errorMessage: "Script execution failed",
            ...(started && signal.aborted
              ? { effectStatus: "indeterminate" }
              : {}),
          };
        } finally {
          clearTimeout(timer);
        }
      },
    },
  );
}
