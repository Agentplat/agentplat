import type { JsonValue } from "@agentplat/core";

export async function governanceDigestV1(value: JsonValue): Promise<string> {
  const canonical = (v: JsonValue): string =>
    v === null || typeof v !== "object"
      ? JSON.stringify(v)
      : Array.isArray(v)
        ? `[${v.map(canonical).join(",")}]`
        : `{${Object.keys(v)
            .sort()
            .map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`)
            .join(",")}}`;
  const bytes = new TextEncoder().encode(
    `agent-governance-v1\u0000${canonical(value)}`,
  );
  return `sha256:${[...new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", bytes))].map((x) => x.toString(16).padStart(2, "0")).join("")}`;
}
