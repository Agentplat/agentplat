import { execFileSync, spawn } from "node:child_process";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

const cwd = fileURLToPath(new URL("../", import.meta.url));
const revision = process.argv[2] ?? "HEAD";
function git(args) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
}
const commit = git([
  "rev-parse",
  "--verify",
  "--end-of-options",
  `${revision}^{commit}`,
]).trim();
const tree = git(["ls-tree", "-r", "-l", "-z", commit]);
const byDirectory = new Map();
let trackedFiles = 0;
let trackedBytes = 0;
for (const entry of tree.split("\0").filter(Boolean)) {
  const separator = entry.indexOf("\t");
  const [, type, , size] = entry.slice(0, separator).trim().split(/\s+/);
  if (type !== "blob") continue;
  const filename = entry.slice(separator + 1);
  const directory = filename.includes("/")
    ? filename.split("/")[0]
    : "(root files)";
  const bytes = Number(size);
  trackedFiles++;
  trackedBytes += bytes;
  byDirectory.set(directory, (byDirectory.get(directory) ?? 0) + bytes);
}

async function archive(format) {
  const start = performance.now();
  const child = spawn("git", ["archive", `--format=${format}`, commit], {
    cwd,
    stdio: ["ignore", "pipe", "inherit"],
  });
  const done = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`git archive (${format}) exited ${code}`));
    });
  });
  let bytes = 0;
  child.stdout.on("data", (chunk) => {
    bytes += chunk.length;
  });
  await done;
  return { bytes, elapsedMs: Math.round(performance.now() - start) };
}

console.log(
  JSON.stringify(
    {
      commit,
      git: git(["--version"]).trim(),
      trackedFiles,
      trackedBytes,
      trackedBytesByTopLevel: Object.fromEntries(
        [...byDirectory].sort((a, b) => b[1] - a[1]),
      ),
      tar: await archive("tar"),
      tarGzip: await archive("tar.gz"),
    },
    null,
    2,
  ),
);
