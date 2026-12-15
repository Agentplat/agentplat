import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { parse } from "@babel/parser";

export function inspectPackedTypeSurface(packageRoot, manifest, subpath) {
  return createPublicApiInspector("packed")(packageRoot, manifest, subpath);
}

export function inspectSourceTypeSurface(packageRoot, manifest, subpath) {
  return createPublicApiInspector("source")(packageRoot, manifest, subpath);
}

// Package roots belong to one cohort. Historical stars must never resolve
// against the candidate workspace, even when it is available locally.
export function createPublicApiInspector(mode, packageRoots) {
  assert.ok(mode === "source" || mode === "packed", "Unknown API surface mode");
  const graph = createExportGraph(mode, packageRoots);

  return (packageRoot, manifest, subpath) => {
    const entrypoint = publicEntrypoint(mode, packageRoot, manifest, subpath);
    const module = graph.load(entrypoint);
    const typeExports = [];
    const valueExports = [];
    for (const name of [...exportedNames(module)].sort(compareAscii)) {
      const bindings = resolveExport(module, name);
      if (bindings.size !== 1) continue;
      typeExports.push(name);
      if (bindings.values().next().value) valueExports.push(name);
    }
    const prefix = mode === "source" ? "source" : "declaration";
    return Object.freeze({
      [`${prefix}Entrypoint`]: path.relative(packageRoot, entrypoint),
      [`${prefix}Sha256`]: module.sha256,
      typeExports: Object.freeze(typeExports),
      valueExports: Object.freeze(valueExports),
    });
  };
}

function publicEntrypoint(mode, packageRoot, manifest, subpath) {
  const target = declarationTarget(manifest, subpath);
  assert.equal(
    typeof target,
    "string",
    `${manifest.name}${subpath === "." ? "" : `/${subpath.slice(2)}`} must declare a types target`,
  );
  const relative =
    mode === "source"
      ? target.replace(/^\.\/dist\//u, "./src/").replace(/\.d\.ts$/u, ".ts")
      : target;
  const entrypoint = path.resolve(packageRoot, relative);
  assert.ok(
    entrypoint.startsWith(`${path.resolve(packageRoot)}${path.sep}`),
    `${mode} declaration target escapes the package`,
  );
  return entrypoint;
}

export function assertPublicApiCompatibility(baselineRecords, currentRecords) {
  assert.ok(
    Array.isArray(baselineRecords),
    "Baseline API records are required",
  );
  assert.ok(Array.isArray(currentRecords), "Current API records are required");
  const current = new Map(
    currentRecords.map((record) => [surfaceKey(record), record]),
  );
  assert.equal(
    current.size,
    currentRecords.length,
    "Current API surface contains duplicate records",
  );
  for (const baseline of baselineRecords) {
    const key = surfaceKey(baseline);
    const candidate = current.get(key);
    assert.ok(candidate, `Current API surface removed ${key}`);
    const candidateTypes = new Set(candidate.typeExports);
    for (const name of baseline.typeExports) {
      assert.ok(
        candidateTypes.has(name),
        `Current API surface removed ${key} export ${name}`,
      );
    }
    if (baseline.valueExports) {
      assertValueExports(
        key,
        baseline.valueExports,
        candidate.valueExports,
        "declared value",
      );
      if (candidate.runtimeExports) {
        assertValueExports(
          key,
          baseline.valueExports,
          candidate.runtimeExports,
          "runtime value",
        );
      }
    }
    if (baseline.runtimeExports) {
      assertValueExports(
        key,
        baseline.runtimeExports,
        candidate.runtimeExports ?? candidate.valueExports,
        "runtime value",
      );
    }
    if (baseline.browser === true) {
      assert.equal(
        candidate.browser,
        true,
        `Current API surface removed browser support from ${key}`,
      );
    }
    if (baseline.sideEffects === false) {
      assert.equal(
        candidate.sideEffects,
        false,
        `Current API surface introduced import side effects in ${key}`,
      );
    }
  }
}

function declarationTarget(manifest, subpath) {
  if (subpath === "." && manifest.types) return manifest.types;
  const entry = manifest.exports?.[subpath];
  if (typeof entry === "string") return entry;
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
    return undefined;
  }
  return entry.types;
}

function assertValueExports(key, expected, actual, kind) {
  assert.ok(Array.isArray(actual), `Missing ${key} ${kind} exports`);
  const names = new Set(actual);
  for (const name of expected) {
    assert.ok(
      names.has(name),
      `Current API surface removed ${key} ${kind} export ${name}`,
    );
  }
}

export function assertRuntimeExportCoverage(record) {
  assertValueExports(
    surfaceKey(record),
    record.valueExports,
    record.runtimeExports,
    "runtime value",
  );
}

function createExportGraph(mode, packageRoots) {
  const modules = new Map();
  const resolvedPaths = new Map();
  const manifests = new Map();

  function resolveSpecifier(module, specifier) {
    if (specifier.startsWith("."))
      return load(path.resolve(path.dirname(module.file), specifier));
    const segments = specifier.split("/");
    const name = segments
      .splice(0, specifier.startsWith("@") ? 2 : 1)
      .join("/");
    const subpath = segments.length ? `./${segments.join("/")}` : ".";
    const root =
      packageRoots === undefined
        ? findInstalledPackage(path.dirname(module.file), name)
        : packageRoots.get(name);
    assert.ok(
      root,
      `Unable to resolve re-export ${specifier} from ${module.file}`,
    );
    if (!manifests.has(root)) {
      manifests.set(
        root,
        JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")),
      );
    }
    return load(publicEntrypoint(mode, root, manifests.get(root), subpath));
  }

  function load(input) {
    if (!resolvedPaths.has(input))
      resolvedPaths.set(input, resolveDeclaration(input));
    const file = resolvedPaths.get(input);
    if (modules.has(file)) return modules.get(file);

    const source = readFileSync(file);
    const statements = parse(source.toString("utf8"), {
      sourceType: "module",
      plugins: [["typescript", { dts: file.endsWith(".d.ts") }]],
      allowUndeclaredExports: true,
    }).program.body;
    const module = {
      file,
      sha256: createHash("sha256").update(source).digest("hex"),
      locals: new Map(),
      explicit: new Map(),
      stars: [],
      resolve: (specifier) => resolveSpecifier(module, specifier),
    };
    modules.set(file, module);

    for (const statement of statements) {
      if (statement.type === "ImportDeclaration") {
        for (const specifier of statement.specifiers) {
          module.locals.set(specifier.local.name, {
            source: statement.source.value,
            name: importedName(specifier),
            typeOnly:
              statement.importKind === "type" ||
              specifier.importKind === "type",
          });
        }
        continue;
      }
      if (statement.type === "ExportAllDeclaration") {
        module.stars.push({
          source: statement.source.value,
          typeOnly: statement.exportKind === "type",
        });
        continue;
      }
      if (statement.type === "ExportNamedDeclaration") {
        addLocalDeclaration(module, statement.declaration, true);
        for (const specifier of statement.specifiers) {
          module.explicit.set(nodeName(specifier.exported), {
            source: statement.source?.value,
            name:
              specifier.type === "ExportNamespaceSpecifier"
                ? undefined
                : nodeName(specifier.local),
            typeOnly:
              statement.exportKind === "type" ||
              specifier.exportKind === "type",
          });
        }
        continue;
      }
      if (
        statement.type === "ExportDefaultDeclaration" ||
        statement.type === "TSExportAssignment"
      ) {
        const declaration = statement.declaration ?? statement.expression;
        const name =
          declaration.type === "Identifier"
            ? declaration.name
            : (declaration.id?.name ?? "default");
        if (declaration.type !== "Identifier") {
          addLocal(module, name, declaration.type !== "TSInterfaceDeclaration");
        }
        module.explicit.set("default", { name });
        continue;
      }
      addLocalDeclaration(module, statement, false);
    }
    return module;
  }

  return { load };
}

function findInstalledPackage(directory, name) {
  for (let current = directory; ; current = path.dirname(current)) {
    const root = path.join(current, "node_modules", name);
    if (
      statSync(path.join(root, "package.json"), {
        throwIfNoEntry: false,
      })?.isFile()
    )
      return root;
    if (current === path.dirname(current)) return undefined;
  }
}

function importedName(specifier) {
  if (specifier.type === "ImportDefaultSpecifier") return "default";
  if (specifier.type === "ImportNamespaceSpecifier") return undefined;
  return nodeName(specifier.imported);
}

function nodeName(node) {
  return node.name ?? node.value;
}

function addLocal(module, name, value) {
  const existing = module.locals.get(name);
  if (existing && existing.source === undefined) {
    existing.value ||= value;
  } else {
    module.locals.set(name, { value });
  }
}

function addLocalDeclaration(module, declaration, exported) {
  if (!declaration) return;
  const typeOnly =
    declaration.type === "TSTypeAliasDeclaration" ||
    declaration.type === "TSInterfaceDeclaration" ||
    declaration.const === true;
  const names =
    declaration.type === "VariableDeclaration"
      ? declaration.declarations.flatMap(({ id }) => bindingNames(id))
      : declaration.id?.name
        ? [declaration.id.name]
        : [];
  for (const name of names) {
    addLocal(module, name, !typeOnly);
    if (exported) module.explicit.set(name, { name });
  }
}

function bindingNames(pattern) {
  switch (pattern?.type) {
    case "Identifier":
      return [pattern.name];
    case "ObjectPattern":
      return pattern.properties.flatMap((property) =>
        bindingNames(property.value ?? property.argument),
      );
    case "ArrayPattern":
      return pattern.elements.flatMap(bindingNames);
    case "AssignmentPattern":
      return bindingNames(pattern.left);
    case "RestElement":
      return bindingNames(pattern.argument);
    default:
      return [];
  }
}

function exportedNames(
  module,
  names = new Set(module.explicit.keys()),
  visited = new Set(),
) {
  if (visited.has(module)) return names;
  visited.add(module);
  for (const edge of module.stars) {
    const target = module.resolve(edge.source);
    for (const name of target.explicit.keys())
      if (name !== "default") names.add(name);
    exportedNames(target, names, visited);
  }
  return names;
}

// An export resolves to the defining binding. The same binding may reach a
// facade through several paths. Distinct bindings with the same name are
// ambiguous unless an explicit export takes precedence.
function resolveExport(
  module,
  name,
  active = new Map(),
  bindings = new Map(),
  typeOnly = false,
) {
  if (active.get(module)?.has(name)) return bindings;
  if (!active.has(module)) active.set(module, new Set());
  active.get(module).add(name);

  const explicit = module.explicit.get(name);
  if (explicit) {
    const binding = explicit.source
      ? explicit
      : module.locals.get(explicit.name);
    assert.ok(binding, `Unresolved export ${name} in ${module.file}`);
    const erased = typeOnly || explicit.typeOnly || binding.typeOnly;
    if (binding.source) {
      const target = module.resolve(binding.source);
      if (binding.name === undefined) {
        bindings.set(target, bindings.get(target) || !erased);
      } else {
        resolveExport(target, binding.name, active, bindings, erased);
      }
    } else {
      bindings.set(
        binding,
        bindings.get(binding) || (!erased && binding.value),
      );
    }
  } else if (name !== "default") {
    for (const edge of module.stars) {
      resolveExport(
        module.resolve(edge.source),
        name,
        active,
        bindings,
        typeOnly || edge.typeOnly,
      );
    }
  }

  active.get(module).delete(name);
  return bindings;
}

function resolveDeclaration(input) {
  const jsDeclarationCandidates = input.endsWith(".js")
    ? [input.replace(/\.js$/u, ".d.ts"), input.replace(/\.js$/u, ".ts")]
    : [];
  const candidates = [
    ...jsDeclarationCandidates,
    input,
    `${input}.d.ts`,
    `${input}.ts`,
    path.join(input, "index.d.ts"),
    path.join(input, "index.ts"),
  ];
  for (const candidate of candidates) {
    if (statSync(candidate, { throwIfNoEntry: false })?.isFile())
      return realpathSync(candidate);
  }
  throw new Error(`Unable to resolve packed declaration ${input}`);
}

function surfaceKey(record) {
  assert.ok(record && typeof record === "object", "API record is invalid");
  assert.equal(typeof record.package, "string", "API package is invalid");
  assert.equal(typeof record.subpath, "string", "API subpath is invalid");
  assert.ok(Array.isArray(record.typeExports), "API exports are invalid");
  return `${record.package}${record.subpath === "." ? "" : `/${record.subpath.slice(2)}`}`;
}

function compareAscii(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}
