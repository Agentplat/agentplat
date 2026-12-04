import assert from "node:assert/strict";
import test from "node:test";
import { createPrivateOwnerObjectStore } from "@agentplat/artifacts";

function transport() {
  const buckets = new Map();
  return {
    buckets,
    async prepareBucket(bucket) {
      if (!buckets.has(bucket)) buckets.set(bucket, new Map());
    },
    async putIfAbsent({ bucket, key, bytes }) {
      const objects = buckets.get(bucket);
      if (objects.has(key)) return "exists";
      objects.set(key, bytes);
      return "stored";
    },
    async get({ bucket, key }) {
      const value = buckets.get(bucket)?.get(key);
      if (!value) throw new Error("missing");
      return value;
    },
  };
}

test("owner object buckets are lazy and isolated by tenant and owner", async () => {
  const port = transport();
  const store = createPrivateOwnerObjectStore({
    bucketPrefix: "example-private-",
    transport: port,
  });
  const owner = store.bind({ tenantId: "tenant-a", ownerId: "owner-a" });
  const other = store.bind({ tenantId: "tenant-a", ownerId: "owner-b" });
  const tenant = store.bind({ tenantId: "tenant-b", ownerId: "owner-a" });
  const body = new Uint8Array([0, 33, 244, 255]);
  assert.equal(port.buckets.size, 0);

  const [first, retry] = await Promise.all([
    owner.put("document", body),
    owner.put("document", body),
  ]);
  assert.deepEqual(first, retry);
  assert.equal(port.buckets.size, 1);
  assert.equal([...port.buckets.values()][0].size, 1);
  await assert.rejects(other.read("document", first.sha256), /missing/);
  await assert.rejects(tenant.read("document", first.sha256), /missing/);
  await other.put("document", new Uint8Array([2]));
  assert.equal(port.buckets.size, 2);
  await assert.rejects(other.read("document", first.sha256), /integrity/);
  await assert.rejects(owner.put("document", new Uint8Array([2])), /integrity/);
  assert.deepEqual(await owner.read("document", first.sha256), body);
  for (const [name, objects] of port.buckets) {
    assert.match(name, /^example-private-[a-f0-9]{32}$/);
    assert.match([...objects.keys()][0], /^objects\/[a-f0-9]{64}$/);
  }
});

test("object limits and transient provisioning errors support safe retries", async () => {
  const port = transport();
  const prepare = port.prepareBucket;
  let calls = 0;
  port.prepareBucket = async (name) => {
    if (++calls === 1) throw new Error("temporary");
    return prepare(name);
  };
  const store = createPrivateOwnerObjectStore({
    bucketPrefix: "example-private-",
    transport: port,
    maximumBytes: 3,
  });
  const owner = store.bind({ tenantId: "tenant", ownerId: "owner" });
  await assert.rejects(owner.put("a", new Uint8Array(4)), /size/);
  assert.equal(calls, 0);
  await assert.rejects(owner.put("a", new Uint8Array(3)), /temporary/);
  const ref = await owner.put("a", new Uint8Array(3));
  assert.deepEqual(await owner.read("a", ref.sha256), new Uint8Array(3));
});
