import { execFileSync } from "node:child_process";
import { posix } from "node:path";

const [archive, option] = process.argv.slice(2);
if (
  !archive ||
  (option && option !== "--verify-github") ||
  process.argv.length > 4
) {
  console.error(
    "Usage: node scripts/check-packed-readme.mjs PACKAGE.tgz [--verify-github]",
  );
  process.exit(1);
}

function tar(args) {
  return execFileSync("tar", args, { encoding: "utf8" });
}
const files = new Set(
  tar(["-tf", archive])
    .trim()
    .split("\n")
    .map((file) => file.replace(/\/$/, "")),
);
const readme = tar(["-xOf", archive, "package/README.md"]);
const failures = [];
for (const [, href] of readme.matchAll(/!?\[[^\]\n]+\]\(([^\s)]+)\)/g)) {
  const [target] = href.split(/[?#]/, 1);
  if (!target) continue;

  if (/^\w+:/.test(target)) {
    const source = target.match(
      /^https:\/\/github\.com\/Agentplat\/agentplat\/blob\/([a-f0-9]{40})\/(.+)$/,
    );
    if (source && option === "--verify-github") {
      const [, commit, file] = source;
      try {
        const response = await fetch(
          `https://raw.githubusercontent.com/Agentplat/agentplat/${commit}/${file}`,
          {
            method: "HEAD",
            signal: AbortSignal.timeout(10_000),
          },
        );
        if (!response.ok)
          failures.push(`${href} returned HTTP ${response.status}`);
      } catch (error) {
        failures.push(`${href} could not be reached (${error.message})`);
      }
    }
    continue;
  }

  const packedPath = posix.normalize(
    posix.join("package", decodeURIComponent(target)),
  );
  if (
    target.startsWith("/") ||
    !packedPath.startsWith("package/") ||
    ![packedPath, posix.join(packedPath, "README.md")].some((file) =>
      files.has(file),
    )
  ) {
    failures.push(`${href} has no target in the tarball`);
  }
}

if (failures.length) {
  for (const failure of failures) console.error(failure);
  process.exitCode = 1;
} else {
  console.log(
    "Packed README links have package-local targets or use absolute URLs.",
  );
}
