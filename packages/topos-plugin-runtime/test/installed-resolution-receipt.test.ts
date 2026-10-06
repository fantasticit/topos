import { describe, expect, it } from 'vitest';

import {
  encodeInstalledResolutionReceipt,
  installedResolutionReceiptDigest,
  parseInstalledResolutionReceipt,
} from '@/installed-resolution-receipt.js';

const digest = `sha256:${'a'.repeat(64)}`;

function receipt(): Record<string, unknown> {
  return {
    version: 1,
    algorithm: 'topos.installed-resolution.v1',
    rootNodeId: 'root',
    target: {
      platform: 'darwin',
      arch: 'arm64',
      nodeVersion: '22.15.0',
      modulesAbi: '127',
    },
    conditionSets: [
      { id: 'import-default', mode: 'import', conditions: ['default', 'import', 'node'] },
    ],
    files: [
      {
        path: 'package/dist/plugin.js',
        digest,
        size: 18,
        executable: false,
        format: 'module',
      },
      {
        path: 'package/package.json',
        digest,
        size: 42,
        executable: false,
        format: 'json',
      },
    ],
    packages: [
      {
        nodeId: 'root',
        name: '@fixture/plugin',
        version: '1.0.0',
        root: 'package',
        manifestDigest: digest,
      },
    ],
    dependencyEdges: [],
    resolutions: [
      {
        importer: 'package/dist/plugin.js',
        specifier: '../package.json',
        mode: 'import',
        conditionSetId: 'import-default',
        target: 'package/package.json',
        targetDigest: digest,
        format: 'json',
      },
    ],
    builtins: ['node:fs'],
    nativeAddons: [],
  };
}

describe('installed resolution receipt', () => {
  it('编码为唯一 canonical bytes，解析后递归冻结并计算 bytes digest', () => {
    const source = encodeInstalledResolutionReceipt(receipt());
    const parsed = parseInstalledResolutionReceipt(source);

    expect(parsed).toMatchObject({ version: 1, rootNodeId: 'root' });
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(Object.isFrozen(parsed.files)).toBe(true);
    expect(Object.isFrozen(parsed.files[0])).toBe(true);
    expect(installedResolutionReceiptDigest(source)).toMatch(/^sha256:[0-9a-f]{64}$/u);
  });

  it.each([
    [
      'non-canonical whitespace',
      () => parseInstalledResolutionReceipt(`${encodeInstalledResolutionReceipt(receipt())}\n`),
    ],
    [
      'unknown root key',
      () => encodeInstalledResolutionReceipt({ ...receipt(), sourceRoot: '/tmp/source' }),
    ],
    [
      'escaping path',
      () =>
        encodeInstalledResolutionReceipt({
          ...receipt(),
          files: [
            {
              path: '../outside.js',
              digest,
              size: 1,
              executable: false,
              format: 'module',
            },
          ],
        }),
    ],
    [
      'duplicate resolution key',
      () => {
        const value = receipt();
        const resolutions = value.resolutions as readonly unknown[];
        return encodeInstalledResolutionReceipt({
          ...value,
          resolutions: [...resolutions, ...resolutions],
        });
      },
    ],
    [
      'dangling resolution target',
      () => {
        const value = receipt();
        const [resolution] = value.resolutions as readonly Record<string, unknown>[];
        return encodeInstalledResolutionReceipt({
          ...value,
          resolutions: [{ ...resolution, target: 'package/missing.js' }],
        });
      },
    ],
    [
      'unsorted inventory',
      () => {
        const value = receipt();
        return encodeInstalledResolutionReceipt({
          ...value,
          files: [...(value.files as readonly unknown[])].reverse(),
        });
      },
    ],
  ])('拒绝 %s', (_case, sourceOf) => {
    expect(sourceOf).toThrow(TypeError);
  });
});
