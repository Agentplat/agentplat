import assert from 'node:assert/strict';
import test from 'node:test';

import {
  assertPackedInternalDependencyRanges,
  PACKED_RUNTIME_DEPENDENCY_FIELDS,
} from '../scripts/packed-manifest.mjs';

test('packed internal runtime dependencies reject workspace-only ranges', () => {
  for (const field of PACKED_RUNTIME_DEPENDENCY_FIELDS) {
    assert.throws(
      () =>
        assertPackedInternalDependencyRanges({
          name: '@agentplat/consumer',
          version: '0.3.0-alpha.1',
          [field]: { '@agentplat/dependency': 'workspace:^' },
        }),
      /registry-compatible semantic version range/u
    );
  }
});

test('packed dependency validation accepts registry ranges and external packages', () => {
  assert.doesNotThrow(() =>
    assertPackedInternalDependencyRanges({
      name: '@agentplat/consumer',
      version: '0.3.0-alpha.1',
      dependencies: {
        '@agentplat/core': '^0.3.0-alpha.1',
        external: 'file:../external',
      },
      optionalDependencies: { '@agentplat/optional': '~0.3.0-alpha.1' },
      peerDependencies: { '@agentplat/peer': '>=0.3.0-alpha.1 <0.4.0' },
    })
  );
  assert.throws(
    () =>
      assertPackedInternalDependencyRanges({
        name: '@agentplat/consumer',
        version: '0.3.0-alpha.1',
        dependencies: [],
      }),
    /must be an object/u
  );
  assert.throws(
    () =>
      assertPackedInternalDependencyRanges({
        name: '@agentplat/consumer',
        version: '0.3.0-alpha.1',
        dependencies: null,
      }),
    /must be an object/u
  );
});

test('packed internal ranges reject local protocols and incompatible versions', () => {
  for (const range of [
    'file:../../packages/core',
    'link:../../packages/core',
    '^999.0.0',
  ]) {
    assert.throws(
      () =>
        assertPackedInternalDependencyRanges({
          name: '@agentplat/consumer',
          version: '0.3.0-alpha.1',
          dependencies: { '@agentplat/core': range },
        }),
      /semantic version range|must include coordinated version/u
    );
  }
});

test('current framework tarballs must retain the source workspace range for Rooms', () => {
  const source = {
    name: '@agentplat/framework',
    version: '1.11.0',
    dependencies: { '@agentplat/rooms': 'workspace:^' },
  };
  const packed = (range) => ({
    ...source,
    dependencies: { '@agentplat/rooms': range },
  });
  assert.doesNotThrow(() =>
    assertPackedInternalDependencyRanges(packed('^1.11.0'), source)
  );
  for (const range of ['^1.0.0', '*']) {
    assert.throws(
      () => assertPackedInternalDependencyRanges(packed(range), source),
      /@agentplat\/rooms must match its packed source range \^1\.11\.0/u
    );
  }
  assert.throws(
    () =>
      assertPackedInternalDependencyRanges(
        { ...source, dependencies: {} },
        source
      ),
    /@agentplat\/rooms must match its packed source range/u
  );
});

test('source comparison preserves prerelease selectors and declared peer ranges', () => {
  const source = {
    name: '@agentplat/consumer',
    version: '1.12.0-beta.1',
    dependencies: { '@agentplat/core': 'workspace:*' },
    optionalDependencies: { '@agentplat/optional': 'workspace:~' },
    peerDependencies: { '@agentplat/peer': '>=1.11.0 <2.0.0' },
  };
  assert.doesNotThrow(() =>
    assertPackedInternalDependencyRanges(
      {
        ...source,
        dependencies: { '@agentplat/core': '1.12.0-beta.1' },
        optionalDependencies: { '@agentplat/optional': '~1.12.0-beta.1' },
      },
      source
    )
  );
});
