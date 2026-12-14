import { spawnSync } from "node:child_process";
import { createConnection, createServer } from "node:net";
import { fileURLToPath } from "node:url";

const cwd = fileURLToPath(new URL("../", import.meta.url));
const profile = process.argv[2] ?? "source";
function check(ok, success, failure) {
  if (ok) console.log(success);
  else {
    console.error(failure);
    process.exitCode = 1;
  }
}
function command(file, args) {
  return spawnSync(file, args, { cwd, encoding: "utf8", timeout: 10_000 });
}
function executable(name) {
  const result = command(process.platform === "win32" ? "where.exe" : "which", [
    name,
  ]);
  return result.status === 0
    ? result.stdout.trim().split(/\r?\n/)[0]
    : "not on PATH";
}
function git(args) {
  const result = command("git", args);
  return result.status === 0 ? result.stdout.trim() : undefined;
}
async function loopback() {
  const server = createServer();
  return new Promise((resolve) => {
    server.once("error", (error) => resolve(error.code));
    server.listen(0, "127.0.0.1", () => server.close(() => resolve()));
  });
}
async function endpoint(host, port) {
  return new Promise((resolve) => {
    const socket = createConnection({ host, port: Number(port) });
    const finish = (error) => {
      socket.destroy();
      resolve(error);
    };
    socket.setTimeout(1500, () => finish("timeout"));
    socket.once("error", (error) => finish(error.code));
    socket.once("connect", () => finish());
  });
}

if (
  !["source", "provenance", "loopback", "services"].includes(profile) ||
  process.argv.length > 3
) {
  console.error(
    "Usage: node scripts/dx-preflight.mjs [source|provenance|loopback|services]",
  );
  process.exit(1);
}

console.log(`Node ${process.version} (${process.execPath})`);
if (profile === "source") {
  const [major, minor] = process.versions.node.split(".").map(Number);
  check(
    major > 22 || (major === 22 && minor >= 13),
    "Source Node minimum satisfied.",
    "The source workspace requires Node.js 22.13 or newer.",
  );
  for (const name of ["node", "corepack", "pnpm", "npm"]) {
    console.log(`${name} on PATH: ${executable(name)}`);
  }
  const npm = command("npm", ["--version"]);
  if (npm.status === 0) console.log(`npm ${npm.stdout.trim()}`);
  const corepack = command("corepack", ["--version"]);
  check(
    corepack.status === 0,
    `Corepack ${corepack.stdout?.trim()}`,
    "Corepack could not run. Make Corepack available on the same Node PATH.",
  );
  if (corepack.status === 0 && !process.exitCode) {
    const pnpm = command("corepack", ["pnpm", "--version"]);
    check(
      pnpm.status === 0,
      `Workspace pnpm ${pnpm.stdout?.trim()}`,
      "Corepack could not run the pinned pnpm. Check the Node/Corepack paths and whether the pin has been fetched.",
    );
    if (pnpm.status === 0) {
      const node = command("corepack", [
        "pnpm",
        "exec",
        "node",
        "-p",
        "process.version + ' (' + process.execPath + ')'",
      ]);
      check(
        node.status === 0,
        `Node through pnpm ${node.stdout?.trim()}`,
        "Pinned pnpm could not launch Node. Check the active Node and Corepack paths.",
      );
    }
  }
}

if (profile === "provenance") {
  check(
    git(["rev-parse", "--is-shallow-repository"]) === "false" &&
      git(["rev-parse", "--verify", "HEAD"]),
    "Git checkout with non-shallow history.",
    "Provenance checks require a full Git checkout. In a shallow clone, fetch full history and tags.",
  );
  for (const tag of ["v0.3.0-alpha.5", "v0.3.0-beta.2"]) {
    check(
      git(["rev-parse", "--verify", `${tag}^{commit}`]),
      `Git tag found: ${tag}`,
      `Missing Git tag: ${tag}. Fetch release tags.`,
    );
  }
}

if (profile === "loopback" || profile === "services") {
  const error = await loopback();
  check(
    !error,
    "Local ephemeral TCP listener available.",
    `Cannot listen on 127.0.0.1 (${error}). Use an environment that permits local TCP listeners.`,
  );
}

if (profile === "services") {
  let pg = {
    host: process.env.PGHOST ?? "127.0.0.1",
    port: process.env.PGPORT ?? "5432",
  };
  if (process.env.DATABASE_URL) {
    try {
      const url = new URL(process.env.DATABASE_URL);
      if (!["postgres:", "postgresql:"].includes(url.protocol))
        throw new Error();
      pg = {
        host: url.hostname.replace(/^\[|\]$/g, ""),
        port: url.port || "5432",
      };
    } catch {
      console.error("DATABASE_URL must be a valid PostgreSQL URL.");
      process.exit(1);
    }
  }
  let temporal;
  try {
    temporal = new URL(
      `tcp://${process.env.TEMPORAL_ADDRESS ?? "127.0.0.1:7233"}`,
    );
    if (
      !temporal.hostname ||
      temporal.username ||
      temporal.password ||
      temporal.pathname ||
      temporal.search ||
      temporal.hash
    )
      throw new Error();
  } catch {
    console.error("TEMPORAL_ADDRESS must contain a host and optional port.");
    process.exit(1);
  }
  for (const [name, host, port] of [
    ["PostgreSQL", pg.host, pg.port],
    [
      "Temporal",
      temporal.hostname.replace(/^\[|\]$/g, ""),
      temporal.port || "7233",
    ],
  ]) {
    const portNumber = Number(port);
    const error =
      !Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65535
        ? "invalid port"
        : await endpoint(host, port);
    check(
      !error,
      `${name} TCP endpoint reachable.`,
      `${name} TCP probe failed (${error}). Start a dedicated local service and check its address.`,
    );
  }
}
