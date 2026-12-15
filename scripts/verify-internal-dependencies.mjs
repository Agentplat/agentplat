import { execFileSync } from 'node:child_process';
import {
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse } from '@babel/parser';

import { PACKED_RUNTIME_DEPENDENCY_FIELDS } from './packed-manifest.mjs';
import { discoverWorkspacePackageManifests } from './public-package-catalog.mjs';

const sourceExtension = /\.[cm]?[jt]sx?$/u;
const jsExtension = /\.[cm]?jsx?$/u;
const declarationExtension = /\.d\.[cm]?ts$/u;
const buildDependencyFields = [
  ...PACKED_RUNTIME_DEPENDENCY_FIELDS,
  'devDependencies',
];
const compiler = fileURLToPath(
  new URL('./bin/tsc', import.meta.resolve('typescript/package.json'))
);

export async function inspectPackageImports(root, { directory, manifest }) {
  const publicDependencies = dependencyNames(
    manifest,
    PACKED_RUNTIME_DEPENDENCY_FIELDS
  );
  const buildDependencies = dependencyNames(manifest, buildDependencyFields);
  const referenced = new Set();
  const findings = [];
  const layers = [
    ['src', sourceExtension, buildDependencies, 'source'],
    ['dist', jsExtension, publicDependencies, 'emitted JavaScript'],
    ['dist', declarationExtension, publicDependencies, 'emitted declarations'],
  ];

  for (const [subdirectory, extension, declared, layer] of layers) {
    const files = await sourceFiles(
      path.join(root, directory, subdirectory),
      extension
    );
    for (const file of files) {
      const relativeFile = path.relative(root, file);
      for (const { specifier, line } of moduleReferences(
        await readFile(file, 'utf8'),
        relativeFile
      )) {
        const packageName = /^(@agentplat\/[^/]+)(?:\/|$)/u.exec(
          specifier
        )?.[1];
        if (!packageName || packageName === manifest.name) continue;
        referenced.add(packageName);
        if (!declared.has(packageName)) {
          findings.push(
            `${relativeFile}:${line}: ${specifier} in ${layer} requires a direct ${subdirectory === 'dist' ? 'published ' : ''}dependency`
          );
        }
      }
    }
  }

  return {
    findings,
    unused: [...publicDependencies].filter(
      (name) => name.startsWith('@agentplat/') && !referenced.has(name)
    ),
  };
}

export async function compileIsolatedPackage(root, { directory, manifest }) {
  const temporary = await mkdtemp(
    path.join(tmpdir(), 'agentplat-isolated-build-')
  );
  try {
    const project = path.join(temporary, directory);
    const original = path.join(root, directory);
    await mkdir(project, { recursive: true });
    await copyFile(
      path.join(root, 'tsconfig.base.json'),
      path.join(temporary, 'tsconfig.base.json')
    );
    for (const entry of ['package.json', 'tsconfig.json', 'src']) {
      await cp(path.join(original, entry), path.join(project, entry), {
        recursive: true,
      });
    }

    // Copy the sources away from the workspace so TypeScript cannot walk up
    // to its root node_modules. Preserve the installed dependencies' own resolution.
    const dependencies = dependencyNames(manifest, buildDependencyFields);
    for (const name of dependencies) {
      const installed = path.join(original, 'node_modules', name);
      const target = await realpath(installed).catch((error) => {
        if (error.code !== 'ENOENT') throw error;
      });
      if (!target) continue;
      const link = path.join(project, 'node_modules', name);
      await mkdir(path.dirname(link), { recursive: true });
      await symlink(target, link, 'junction');
    }

    try {
      execFileSync(
        process.execPath,
        [compiler, '-p', 'tsconfig.json', '--noEmit', '--pretty', 'false'],
        {
          cwd: project,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        }
      );
    } catch (error) {
      const diagnostics = [error.stdout, error.stderr]
        .filter(Boolean)
        .join('\n')
        .trim();
      throw new Error(
        `${manifest.name} failed isolated TypeScript compilation:\n${diagnostics || error.message}`
      );
    }
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

function dependencyNames(manifest, fields) {
  return new Set(fields.flatMap((field) => Object.keys(manifest[field] ?? {})));
}

async function sourceFiles(directory, extension) {
  const entries = await readdir(directory, {
    recursive: true,
    withFileTypes: true,
  });
  const files = entries
    .filter((entry) => entry.isFile() && extension.test(entry.name))
    .map((entry) => path.join(entry.parentPath, entry.name))
    .sort();
  if (files.length === 0)
    throw new Error(`No files matching ${extension} in ${directory}`);
  return files;
}

function moduleReferences(source, fileName) {
  const ast = parse(source, {
    sourceFilename: fileName,
    sourceType: 'unambiguous',
    createImportExpressions: true,
    plugins: [
      ['typescript', { dts: declarationExtension.test(fileName) }],
      ...(/\.[jt]sx$/u.test(fileName) ? ['jsx'] : []),
    ],
    allowUndeclaredExports: true,
  });
  const references = [];
  const add = (value, line) => references.push({ specifier: value, line });
  const visit = (node) => {
    if (!node || typeof node.type !== 'string') return;

    let literal;
    switch (node.type) {
      case 'ImportDeclaration':
      case 'ExportNamedDeclaration':
      case 'ExportAllDeclaration':
      case 'ImportExpression':
        literal = node.source;
        break;
      case 'TSImportType':
        literal = node.argument;
        break;
      case 'TSExternalModuleReference':
        literal = node.expression;
        break;
      case 'TSModuleDeclaration':
        literal = node.id;
        break;
      case 'CallExpression':
        if (
          node.callee.type === 'Identifier' &&
          node.callee.name === 'require'
        ) {
          literal = node.arguments[0];
        }
        break;
    }
    if (literal?.type === 'StringLiteral')
      add(literal.value, literal.loc.start.line);
    if (
      literal?.type === 'TemplateLiteral' &&
      literal.expressions.length === 0
    ) {
      add(literal.quasis[0].value.cooked, literal.loc.start.line);
    }
    for (const [key, value] of Object.entries(node)) {
      if (key.endsWith('Comments')) continue;
      if (Array.isArray(value)) {
        for (const child of value) visit(child);
      } else {
        visit(value);
      }
    }
  };
  visit(ast.program);
  for (const comment of ast.comments) {
    if (comment.type !== 'CommentLine') continue;
    const match =
      /^\/\s*<reference\s+[^>]*\btypes\s*=\s*(["'])([^"']+)\1[^>]*\/>\s*$/u.exec(
        comment.value
      );
    if (match) add(match[2], comment.loc.start.line);
  }
  return references;
}

async function verifyInternalDependencies(root = process.cwd()) {
  const records = await discoverWorkspacePackageManifests(root);
  const findings = [];
  for (const record of records) {
    const result = await inspectPackageImports(root, record);
    findings.push(...result.findings);
    for (const dependency of result.unused) {
      console.warn(
        `${record.manifest.name} declares ${dependency} without a reference in src or dist`
      );
    }
  }
  if (findings.length) throw new Error(findings.join('\n'));

  for (const record of records) await compileIsolatedPackage(root, record);
  console.log(
    `Verified internal imports and isolated TypeScript compilation for ${records.length} packages.`
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await verifyInternalDependencies();
}
