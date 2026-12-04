/** Transport for immutable objects in private, owner-specific buckets. */
export interface PrivateObjectTransport {
  /** Create or verify the bucket's privacy and encryption before writes. */
  prepareBucket(bucket: string): Promise<void>;
  /** Atomically create an immutable object. Return "exists" on a precondition failure. */
  putIfAbsent(input: {
    bucket: string;
    key: string;
    bytes: Uint8Array;
    sha256: string;
  }): Promise<"stored" | "exists">;
  /** Return bytes without exceeding the given limit. */
  get(input: {
    bucket: string;
    key: string;
    maximumBytes: number;
  }): Promise<Uint8Array>;
}

export interface PrivateOwnerObjectScope {
  readonly tenantId: string;
  readonly ownerId: string;
}

export interface PrivateOwnerObjects {
  put(id: string, bytes: Uint8Array): Promise<{ sha256: string }>;
  read(id: string, expectedSha256: string): Promise<Uint8Array>;
}

async function sha256(value: Uint8Array<ArrayBuffer>): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", value);
  return Array.from(new Uint8Array(hash), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

const utf8 = new TextEncoder();
const hashName = (value: string) => sha256(utf8.encode(value));

/** Bind a host-verified tenant and owner to a separate immutable object bucket. */
export function createPrivateOwnerObjectStore({
  bucketPrefix,
  transport,
  maximumBytes = 2 * 1024 * 1024,
}: {
  readonly bucketPrefix: string;
  readonly transport: PrivateObjectTransport;
  readonly maximumBytes?: number;
}): { bind(scope: PrivateOwnerObjectScope): PrivateOwnerObjects } {
  if (!/^[a-z0-9][a-z0-9-]{0,29}-$/.test(bucketPrefix))
    throw new Error("Invalid private bucket prefix");
  if (!Number.isSafeInteger(maximumBytes) || maximumBytes < 1)
    throw new Error("Invalid object limit");
  const provisioning = new Map<string, Promise<void>>();

  async function prepare(bucket: string) {
    let pending = provisioning.get(bucket);
    if (!pending) {
      pending = transport.prepareBucket(bucket);
      provisioning.set(bucket, pending);
    }
    try {
      await pending;
    } finally {
      if (provisioning.get(bucket) === pending) provisioning.delete(bucket);
    }
  }

  return {
    bind({ tenantId, ownerId }) {
      if (
        ![tenantId, ownerId].every((id) => typeof id === "string" && id.trim())
      ) {
        throw new Error("A verified tenant and owner are required");
      }
      const bucketName = hashName(JSON.stringify([tenantId, ownerId])).then(
        (hash) => bucketPrefix + hash.slice(0, 32),
      );

      async function location(id: string) {
        if (typeof id !== "string" || !id.trim() || id.length > 512) {
          throw new Error("Invalid private object identifier");
        }
        return {
          bucket: await bucketName,
          key: "objects/" + (await hashName(id)),
        };
      }

      async function read(id: string, expectedSha256: string) {
        if (!/^[a-f0-9]{64}$/.test(expectedSha256))
          throw new Error("Invalid private object digest");
        const bytes = new Uint8Array(
          await transport.get({ ...(await location(id)), maximumBytes }),
        );
        if (
          bytes.byteLength > maximumBytes ||
          (await sha256(bytes)) !== expectedSha256
        ) {
          throw new Error("Private object failed integrity verification");
        }
        return bytes;
      }

      return {
        async put(id, content) {
          if (
            !(content instanceof Uint8Array) ||
            content.byteLength > maximumBytes
          ) {
            throw new Error("Invalid private object size");
          }
          const bytes = new Uint8Array(content);
          const target = await location(id);
          const digest = await sha256(bytes);
          await prepare(target.bucket);
          const result = await transport.putIfAbsent({
            ...target,
            bytes,
            sha256: digest,
          });
          if (result === "exists") await read(id, digest);
          return { sha256: digest };
        },
        read,
      };
    },
  };
}
