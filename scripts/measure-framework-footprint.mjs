import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';

import { discoverWorkspacePackageManifests } from './public-package-catalog.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const scenarios = {
  facade: {
    entryPoints: ['@agentplat/framework', '@agentplat/runtime-mock'],
    example: 'quick-run.mjs',
  },
  minimal: {
    entryPoints: ['@agentplat/core', '@agentplat/runtime-mock'],
    example: 'minimal-runtime.mjs',
  },
};
const sampleCount = 5;
const { values } = parseArgs({ options: { esbuild: { type: 'string' } } });
const esbuild = values.esbuild ? resolve(values.esbuild) : undefined;
const expectedOutput = 'Hello from the deterministic AgentPlat quick run.';
const packages = new Map(
  (await discoverWorkspacePackageManifests(root)).map((record) => [
    record.manifest.name,
    record,
  ]),
);

function runtimeClosure(entryPoints) {
  const names = new Set();
  const pending = [...entryPoints];
  while (pending.length) {
    const name = pending.pop();
    if (names.has(name)) continue;
    const record = packages.get(name);
    assert.ok(record, `Offline measurement needs a local package for ${name}`);
    const { dependencies, optionalDependencies, peerDependencies } =
      record.manifest;
    pending.push(
      ...Object.keys({
        ...dependencies,
        ...optionalDependencies,
        ...peerDependencies,
      }),
    );
    names.add(name);
  }
  return [...names].sort();
}

function fileBytes(directory) {
  return readdirSync(directory, { withFileTypes: true }).reduce(
    (total, entry) => {
      const path = join(directory, entry.name);
      return (
        total + (entry.isDirectory() ? fileBytes(path) : statSync(path).size)
      );
    },
    0,
  );
}

const measureImports = `
  import { statSync } from 'node:fs';
  import { registerHooks } from 'node:module';
  import { relative, sep } from 'node:path';
  import { fileURLToPath } from 'node:url';
  const modules = new Set();
  const hook = registerHooks({
    load(url, context, nextLoad) {
      if (url.startsWith('file:')) modules.add(fileURLToPath(url));
      return nextLoad(url, context);
    },
  });
  const before = performance.now();
  for (const name of JSON.parse(process.argv[1])) await import(name);
  const importMs = performance.now() - before;
  hook.deregister();
  const loadedPackages = new Set();
  for (const file of modules) {
    const [directory, scope, name] = relative(process.cwd(), file).split(sep);
    if (directory === 'node_modules' && scope?.startsWith('@') && name) {
      loadedPackages.add(scope + '/' + name);
    }
  }
  console.log(JSON.stringify({
    importMs,
    modules: modules.size,
    moduleBytes: [...modules].reduce((bytes, file) => bytes + statSync(file).size, 0),
    loadedPackages: [...loadedPackages].sort(),
  }));
`;

function timing(samples) {
  const sorted = [...samples].sort((left, right) => left - right);
  const round = (value) => Math.round(value * 100) / 100;
  return {
    median: round(sorted[Math.floor(sorted.length / 2)]),
    min: round(sorted[0]),
    max: round(sorted.at(-1)),
  };
}

function measureBundle(bundler, consumer, example, options) {
  const bundle = 'bundle.mjs';
  execFileSync(
    bundler,
    [
      example,
      '--bundle',
      '--minify',
      '--format=esm',
      '--platform=node',
      '--target=node22',
      '--log-level=error',
      `--outfile=${bundle}`,
    ],
    { ...options, cwd: consumer },
  );
  const output = execFileSync(process.execPath, [bundle], {
    ...options,
    cwd: consumer,
  }).trim();
  assert.equal(output, expectedOutput);
  const bytes = readFileSync(join(consumer, bundle));
  return {
    bytes: bytes.length,
    gzipBytes: gzipSync(bytes, { level: 9 }).length,
  };
}

const workspace = mkdtempSync(join(tmpdir(), 'agentplat-framework-footprint-'));
const options = {
  encoding: 'utf8',
  env: { ...process.env, npm_config_ignore_scripts: 'true' },
};
const tarballs = new Map();
try {
  for (const name of runtimeClosure(
    Object.values(scenarios).flatMap((scenario) => scenario.entryPoints),
  )) {
    const { directory, manifest } = packages.get(name);
    const output = execFileSync(
      'corepack',
      ['pnpm', 'pack', '--pack-destination', workspace],
      {
        ...options,
        cwd: join(root, directory),
      },
    );
    const filename = `${name.slice(1).replace('/', '-')}-${manifest.version}.tgz`;
    const tarball = join(workspace, filename);
    assert.ok(statSync(tarball).size > 0, output);
    tarballs.set(name, tarball);
  }

  const reports = {};
  for (const [label, { entryPoints, example }] of Object.entries(scenarios)) {
    const closure = runtimeClosure(entryPoints);
    const overrides = Object.fromEntries(
      closure.map((name) => [name, `file:${tarballs.get(name)}`]),
    );
    const dependencies = Object.fromEntries(
      entryPoints.map((name) => [name, overrides[name]]),
    );
    const installSamples = [];
    const importSamples = [];
    let footprint;
    for (let index = 0; index < sampleCount; index += 1) {
      const consumer = join(workspace, `${label}-${index}`);
      mkdirSync(consumer);
      writeFileSync(
        join(consumer, 'package.json'),
        JSON.stringify({ private: true, dependencies, overrides }),
      );
      // Fresh consumer and npm cache for every sample. Tarballs were packed before timing.
      const before = performance.now();
      execFileSync(
        'npm',
        [
          'install',
          '--offline',
          '--ignore-scripts',
          '--no-audit',
          '--no-fund',
          '--package-lock=false',
          '--cache',
          join(consumer, 'cache'),
        ],
        { ...options, cwd: consumer },
      );
      installSamples.push(performance.now() - before);
      assert.deepEqual(
        readdirSync(join(consumer, 'node_modules', '@agentplat')).sort(),
        closure.map((name) => name.slice('@agentplat/'.length)),
      );

      const { importMs, ...imports } = JSON.parse(
        execFileSync(
          process.execPath,
          [
            '--input-type=module',
            '--eval',
            measureImports,
            JSON.stringify(entryPoints),
          ],
          { ...options, cwd: consumer },
        ),
      );
      importSamples.push(importMs);
      const measured = {
        installedBytes: fileBytes(join(consumer, 'node_modules')),
        ...imports,
      };
      if (footprint) assert.deepEqual(measured, footprint);
      footprint = measured;

      copyFileSync(join(root, 'examples', example), join(consumer, example));
      const result = execFileSync(process.execPath, [example], {
        ...options,
        cwd: consumer,
      }).trim();
      assert.equal(result, expectedOutput);
    }

    reports[label] = {
      directDependencies: entryPoints,
      runtimePackages: closure,
      tarballBytes: closure.reduce(
        (bytes, name) => bytes + statSync(tarballs.get(name)).size,
        0,
      ),
      exampleBytes: statSync(join(root, 'examples', example)).size,
      installMs: timing(installSamples),
      coldImportMs: timing(importSamples),
      ...footprint,
      ...(esbuild && {
        bundle: measureBundle(
          esbuild,
          join(workspace, `${label}-${sampleCount - 1}`),
          example,
          options,
        ),
      }),
    };
  }

  const coordination = /^@agentplat\/(?:collective-|(?:mesh|rooms)(?:$|-))/u;
  assert.ok(
    reports.facade.loadedPackages.includes('@agentplat/collective-runtime'),
  );
  assert.ok(
    !reports.minimal.runtimePackages.some((name) => coordination.test(name)),
  );
  assert.ok(
    !reports.minimal.loadedPackages.some((name) => coordination.test(name)),
  );
  console.log(
    JSON.stringify(
      {
        node: process.version,
        npm: execFileSync('npm', ['--version'], options).trim(),
        pnpm: execFileSync('corepack', ['pnpm', '--version'], {
          ...options,
          cwd: root,
        }).trim(),
        platform: `${process.platform}-${process.arch}`,
        ...(esbuild && {
          bundler: {
            esbuild: execFileSync(esbuild, ['--version'], options).trim(),
            target: 'node22',
          },
        }),
        sampleCount,
        frameworkDirectRuntimeDependencies: Object.keys(
          packages.get('@agentplat/framework').manifest.dependencies,
        ).length,
        frameworkRuntimePackageCount: runtimeClosure(['@agentplat/framework'])
          .length,
        scenarios: reports,
      },
      null,
      2,
    ),
  );
} finally {
  rmSync(workspace, { recursive: true, force: true });
}
