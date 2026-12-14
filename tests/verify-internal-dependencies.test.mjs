import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  compileIsolatedPackage,
  inspectPackageImports,
} from '../scripts/verify-internal-dependencies.mjs';

const directory = 'packages/consumer';
const name = '@agentplat/consumer';
const buildType = '@agentplat/build-type';

async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'agentplat-dependency-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const write = async (file, source) => {
    const target = path.join(root, file);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, source);
  };
  return { root, write };
}

test('private build types are allowed and public types require a published dependency', async (t) => {
  const { root, write } = await fixture(t);
  const manifest = {
    name,
    devDependencies: { [buildType]: 'workspace:^' },
    peerDependencies: { '@agentplat/public-types': 'workspace:^' },
    dependencies: { '@agentplat/unused': 'workspace:^' },
  };
  await write(
    `${directory}/src/index.ts`,
    `import type { Contract } from "${buildType}";\nexport type Result = string;`
  );
  await write(`${directory}/dist/index.js`, 'export {};');
  const declaration = `${directory}/dist/index.d.ts`;
  await write(
    declaration,
    'export type Result = import("@agentplat/public-types/contracts").Contract;'
  );
  assert.deepEqual(await inspectPackageImports(root, { directory, manifest }), {
    findings: [],
    unused: ['@agentplat/unused'],
  });

  await write(
    declaration,
    `/// <reference types="${buildType}" preserve="true" />\nexport type Result = import("${buildType}").Contract;`
  );
  await write(
    `${directory}/dist/index.js`,
    'void import(`@agentplat/undeclared/entry`);'
  );
  const result = await inspectPackageImports(root, { directory, manifest });
  assert.deepEqual(result.findings, [
    `${directory}/dist/index.js:1: @agentplat/undeclared/entry in emitted JavaScript requires a direct published dependency`,
    `${declaration}:2: ${buildType} in emitted declarations requires a direct published dependency`,
    `${declaration}:1: ${buildType} in emitted declarations requires a direct published dependency`,
  ]);
});

test('isolated TypeScript cannot use a dependency exposed by the workspace root', async (t) => {
  const { root, write } = await fixture(t);
  const manifest = { name, type: 'module' };
  const dependency = path.join('node_modules', buildType);
  await write(
    path.join(dependency, 'package.json'),
    '{"types":"./index.d.ts"}'
  );
  await write(
    path.join(dependency, 'index.d.ts'),
    'export type Contract = string;'
  );
  await write(
    'tsconfig.base.json',
    '{"compilerOptions":{"module":"NodeNext","strict":true}}'
  );
  await write(
    `${directory}/tsconfig.json`,
    '{"extends":"../../tsconfig.base.json","include":["src"]}'
  );
  await write(`${directory}/package.json`, JSON.stringify(manifest));
  await write(
    `${directory}/src/index.ts`,
    `import type { Contract } from "${buildType}";\nexport const result: string = "synthetic" satisfies Contract;`
  );
  await write(
    `${directory}/dist/index.js`,
    'export const result = "synthetic";'
  );
  await write(
    `${directory}/dist/index.d.ts`,
    'export declare const result: string;'
  );

  const record = { directory, manifest };
  const missingDependency =
    /src\/index\.ts\(1,31\): error TS2307: Cannot find module '@agentplat\/build-type'/u;
  const { findings } = await inspectPackageImports(root, record);
  assert.match(
    findings[0],
    /build-type in source requires a direct dependency/u
  );
  await assert.rejects(compileIsolatedPackage(root, record), missingDependency);

  manifest.devDependencies = { [buildType]: 'workspace:^' };
  await write(`${directory}/package.json`, JSON.stringify(manifest));
  const link = path.join(root, directory, dependency);
  await mkdir(path.dirname(link), { recursive: true });
  await symlink(path.join(root, dependency), link, 'junction');
  await compileIsolatedPackage(root, record);
  await rm(link);
  await assert.rejects(compileIsolatedPackage(root, record), missingDependency);
});
