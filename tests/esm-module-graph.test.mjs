import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, extname, join, normalize } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "@babel/parser";

const packages = ["rooms", "trust", "mesh-sim"];
const root = fileURLToPath(new URL("../packages/", import.meta.url));

function* inlineTypeImports(node) {
  if (!node?.type) return;
  if (node.type === "TSImportType") yield node.argument.value;
  for (const child of Object.values(node)) {
    if (Array.isArray(child)) {
      for (const item of child) yield* inlineTypeImports(item);
    } else {
      yield* inlineTypeImports(child);
    }
  }
}

function staticModuleGraph(directory, extension) {
  const files = readdirSync(directory, { recursive: true })
    .filter((file) => file.endsWith(extension) && !file.endsWith(".d.ts"))
    .sort();
  const graph = new Map(files.map((file) => [file, []]));
  assert.ok(
    graph.has(`index${extension}`),
    `Missing entrypoint in ${directory}`,
  );
  for (const [file, edges] of graph) {
    const { program } = parse(readFileSync(join(directory, file), "utf8"), {
      sourceType: "module",
      plugins: extension === ".ts" ? ["typescript"] : [],
    });
    const specifiers = program.body.map((statement) => statement.source?.value);
    if (extension === ".ts") specifiers.push(...inlineTypeImports(program));
    for (const specifier of specifiers) {
      if (!specifier?.startsWith(".")) continue;
      const target = normalize(join(dirname(file), specifier));
      const dependency =
        extension === ".ts" && extname(target) === ".js"
          ? target.slice(0, -3) + ".ts"
          : target;
      if (graph.has(dependency)) edges.push(dependency);
    }
  }
  return graph;
}

function cyclicComponents(graph) {
  const indices = new Map();
  const stack = [];
  const active = new Set();
  const cycles = [];

  function visit(file) {
    const index = indices.size;
    indices.set(file, index);
    stack.push(file);
    active.add(file);
    let low = index;
    for (const edge of graph.get(file)) {
      if (!indices.has(edge)) low = Math.min(low, visit(edge));
      else if (active.has(edge)) low = Math.min(low, indices.get(edge));
    }
    if (low === index) {
      const component = [];
      let member;
      do {
        member = stack.pop();
        active.delete(member);
        component.push(member);
      } while (member !== file);
      if (component.length > 1 || graph.get(file).includes(file))
        cycles.push(component.sort());
    }
    return low;
  }

  for (const file of graph.keys()) {
    if (!indices.has(file)) visit(file);
  }
  return cycles.sort((a, b) => a[0].localeCompare(b[0]));
}

for (const name of packages) {
  test(`${name} has no static cycles in emitted ESM`, (t) => {
    const source = staticModuleGraph(join(root, name, "src"), ".ts");
    const emitted = staticModuleGraph(join(root, name, "dist"), ".js");
    const sourceCycles = cyclicComponents(source);
    const emittedCycles = cyclicComponents(emitted);
    t.diagnostic(
      `Cyclic components: ${emittedCycles.length} emitted, ${sourceCycles.length} in source including type dependencies`,
    );
    assert.deepEqual(emittedCycles, []);
  });
}
