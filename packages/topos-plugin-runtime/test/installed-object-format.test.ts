import { describe, expect, it } from 'vitest';

import { parseInstalledObjectSeal } from '@/installed-object-format.js';

const digest = `sha256:${'a'.repeat(64)}`;

describe('installed object seal format', () => {
  it('解析并冻结 closed-schema v1 seal', () => {
    const seal = parseInstalledObjectSeal(JSON.stringify({ version: 1, digest }));

    expect(seal).toEqual({ version: 1, digest });
    expect(Object.isFrozen(seal)).toBe(true);
  });

  it('解析并递归冻结 closed-schema v2 seal', () => {
    const seal = parseInstalledObjectSeal(
      JSON.stringify({
        version: 2,
        algorithm: 'topos.installed-object.v2',
        objectDigest: digest,
        rootPackageDigest: digest,
        closureDigest: digest,
        resolutionReceiptDigest: digest,
        target: {
          platform: 'darwin',
          arch: 'arm64',
          nodeVersion: '22.15.0',
          modulesAbi: '127',
        },
      }),
    );

    expect(seal).toMatchObject({ version: 2, target: { platform: 'darwin' } });
    expect(seal.version).toBe(2);
    if (seal.version !== 2) {
      throw new Error('expected v2 seal');
    }
    expect(Object.isFrozen(seal)).toBe(true);
    expect(Object.isFrozen(seal.target)).toBe(true);
  });

  it.each([
    ['invalid json', '{'],
    ['array root', '[]'],
    ['unknown version', JSON.stringify({ version: 3, digest })],
    ['v1 unknown key', JSON.stringify({ version: 1, digest, entry: 'dist/plugin.js' })],
    ['v1 invalid digest', JSON.stringify({ version: 1, digest: 'sha256:ABC' })],
    [
      'v2 unknown target key',
      JSON.stringify({
        version: 2,
        algorithm: 'topos.installed-object.v2',
        objectDigest: digest,
        rootPackageDigest: digest,
        closureDigest: digest,
        resolutionReceiptDigest: digest,
        target: {
          platform: 'darwin',
          arch: 'arm64',
          nodeVersion: '22.15.0',
          modulesAbi: '127',
          sourceRoot: '/tmp/source',
        },
      }),
    ],
    [
      'v2 invalid modules ABI',
      JSON.stringify({
        version: 2,
        algorithm: 'topos.installed-object.v2',
        objectDigest: digest,
        rootPackageDigest: digest,
        closureDigest: digest,
        resolutionReceiptDigest: digest,
        target: {
          platform: 'darwin',
          arch: 'arm64',
          nodeVersion: '22.15.0',
          modulesAbi: '../127',
        },
      }),
    ],
  ])('拒绝 %s', (_case, source) => {
    expect(() => parseInstalledObjectSeal(source)).toThrow(TypeError);
  });
});
