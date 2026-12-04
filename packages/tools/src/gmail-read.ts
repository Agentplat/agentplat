import { readBoundedResponseText } from "./read-only-browser.js";
import type { SourceReadAdapter, SourceReaderScope } from "./scoped-reads.js";

/** The minimum scope needed by the personal mailbox reader. */
export const GMAIL_READ_ONLY_SCOPE =
  "https://www.googleapis.com/auth/gmail.readonly";

const apiBase = "https://gmail.googleapis.com/gmail/v1/users/me/";

/** A verified OAuth credential linked to one owner, agent and source. */
export interface GmailReadCredential {
  readonly purpose: "personal-mail";
  readonly tenantId: string;
  readonly userId: string;
  readonly agentId: string;
  readonly sourceId: string;
  readonly accessToken: string;
  readonly scopes: readonly string[];
  readonly personalMailbox: string;
  readonly agentMailbox: string;
}

export interface GmailReadAdapterOptions {
  /** Resolve the current, consented credential from trusted host state. */
  readonly resolveCredential: (input: {
    readonly scope: SourceReaderScope;
    readonly sourceId: string;
    readonly signal: AbortSignal;
  }) => Promise<GmailReadCredential | undefined>;
  /** Override HTTP transport for controlled egress or local tests. */
  readonly fetchMail?: typeof fetch;
}

function mailbox(value: unknown): string | undefined {
  return typeof value === "string" ? value.trim().toLowerCase() : undefined;
}

/** Read one granted message's subject and snippet from a verified personal mailbox. */
export function createGmailReadAdapter({
  resolveCredential,
  fetchMail = globalThis.fetch,
}: GmailReadAdapterOptions): SourceReadAdapter {
  return async ({ scope, address, target, signal, maximumBytes }) => {
    if (typeof target !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(target)) {
      throw new Error("Invalid message identifier");
    }
    signal.throwIfAborted();
    const credential = await resolveCredential({
      scope,
      sourceId: address.sourceId,
      signal,
    });
    signal.throwIfAborted();
    if (
      credential?.purpose !== "personal-mail" ||
      credential.tenantId !== scope.tenantId ||
      credential.userId !== scope.actorId ||
      credential.agentId !== scope.agentId ||
      credential.sourceId !== address.sourceId ||
      typeof credential.accessToken !== "string" ||
      !credential.accessToken.trim() ||
      !Array.isArray(credential.scopes) ||
      credential.scopes.length !== 1 ||
      credential.scopes[0] !== GMAIL_READ_ONLY_SCOPE
    ) {
      throw new Error("Personal mail connection unavailable");
    }
    const personal = mailbox(credential.personalMailbox);
    const agent = mailbox(credential.agentMailbox);
    if (!personal || !agent || personal === agent) {
      throw new Error("Invalid mailbox binding");
    }

    const { accessToken } = credential;
    async function get(path: string) {
      signal.throwIfAborted();
      const response = await fetchMail(new URL(path, apiBase), {
        method: "GET",
        redirect: "error",
        credentials: "omit",
        signal,
        headers: {
          authorization: `Bearer ${accessToken}`,
          accept: "application/json",
        },
      });
      return JSON.parse(await readBoundedResponseText(response, maximumBytes));
    }

    const profile = (await get("profile?fields=emailAddress")) as {
      emailAddress?: unknown;
    } | null;
    if (mailbox(profile?.emailAddress) !== personal) {
      throw new Error("Personal mail account mismatch");
    }
    const query = new URLSearchParams({
      format: "full",
      fields: "id,snippet,payload(headers)",
    });
    const message = (await get(`messages/${target}?${query}`)) as {
      id?: unknown;
      snippet?: unknown;
      payload?: { headers?: unknown };
    } | null;
    if (message?.id !== target || typeof message.snippet !== "string") {
      throw new Error("Invalid personal mail response");
    }
    const headers = message.payload?.headers;
    const subject = Array.isArray(headers)
      ? headers.find(
          (header) =>
            typeof header?.name === "string" &&
            header.name.toLowerCase() === "subject" &&
            typeof header.value === "string",
        )?.value
      : undefined;
    return {
      text: subject ? `${subject}\n${message.snippet}` : message.snippet,
    };
  };
}
