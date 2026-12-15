import { spawnSync } from "node:child_process";
import { access, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const example = new URL("examples/rooms-api/", root);
const command = "corepack pnpm run demo:rooms:prepare";

export async function checkRoomsDemo() {
  const manifest = JSON.parse(await readFile(new URL("package.json", example)));
  const missing = [];
  for (const [name, source] of Object.entries(manifest.dependencies)) {
    try {
      const installed = new URL(`node_modules/${name}/package.json`, example);
      await access(installed);
      if (source.startsWith("link:")) {
        const pkg = JSON.parse(await readFile(installed));
        const entry = pkg.exports?.["."]?.import ?? pkg.main;
        if (entry) await access(new URL(entry, installed));
      }
    } catch {
      missing.push(name);
    }
  }
  if (missing.length) {
    throw new Error(
      `Rooms API dependencies missing or unbuilt: ${missing.join(", ")}.\n` +
        `Run ${command} from the repository root. The example requires its own locked install with --ignore-workspace.`,
    );
  }
}

function pnpm(args) {
  const result = spawnSync("corepack", ["pnpm", ...args], {
    cwd: fileURLToPath(root),
    stdio: "inherit",
  });
  if (result.error || result.status !== 0) {
    throw new Error(
      `corepack pnpm ${args.join(" ")} failed (${result.error?.code ?? result.signal ?? result.status}).`,
    );
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const [option] = process.argv.slice(2);
    if (
      (option !== undefined && option !== "--check") ||
      process.argv.length > 3
    ) {
      throw new Error("Usage: node scripts/rooms-demo-setup.mjs [--check]");
    }
    if (option !== "--check") {
      try {
        await access(new URL("node_modules/typescript/package.json", root));
      } catch {
        throw new Error(
          "Workspace dependencies are missing. Run corepack pnpm install --frozen-lockfile at the repository root first.",
        );
      }
      pnpm(["run", "build"]);
      pnpm([
        "--dir",
        "examples/rooms-api",
        "install",
        "--frozen-lockfile",
        "--ignore-workspace",
      ]);
    }
    await checkRoomsDemo();
    console.log("Rooms API packages and workspace entry points are available.");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
