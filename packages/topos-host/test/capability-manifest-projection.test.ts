import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import type { ToposPluginManifest } from '@topos/plugin-contract';

import { capabilityBlocksFromManifests } from '@/host-capabilities.js';

function manifest(id: string, capability: Readonly<Record<string, unknown>>): ToposPluginManifest {
  return {
    id,
    version: '1.0.0',
    protocol: { major: 1, minor: 0 },
    runtime: { entry: 'dist/plugin.js' },
    capability: capability as unknown as ToposPluginManifest['capability'],
    declares: {
      tools: [],
      prompts: [],
      controls: [],
      surfaces: [],
      appActions: [],
      events: [],
      interceptors: [],
      backgroundServices: [],
      providedSlots: [],
      consumedSlots: [],
    },
  };
}

describe('manifest → 能力块', () => {
  it('宿主只投影插件声明，并按运行依赖排序', () => {
    const base = manifest('@fixture/base', {
      key: 'base',
      title: '基础',
      description: '基础能力',
      defaultEnabled: true,
      dependencies: [],
      requires: [],
      modelSlots: [],
      pinnedReason: '基础能力不可停用。',
    });
    const image = manifest('@fixture/image', {
      key: 'image',
      title: '图像',
      description: '图像能力',
      icon: { kind: 'symbol', name: 'image-square' },
      activation: 'immediate',
      activationDescription: '更改立即生效。',
      defaultEnabled: true,
      dependencies: [],
      requires: ['@fixture/base'],
      environmentKey: 'TOPOS_FIXTURE_IMAGE',
      modelSlots: [
        {
          key: 'fixture.image',
          title: '图像模型',
          hint: '图片会发送到该模型。',
          requirements: {
            anyOf: [{ purpose: 'chat', inputModalities: ['image'], outputModalities: ['text'] }],
          },
        },
      ],
    });

    const blocks = capabilityBlocksFromManifests([image, base]);

    expect(blocks.map((one) => one.id)).toEqual(['base', 'image']);
    expect(blocks[1]).toMatchObject({
      packageName: '@fixture/image',
      title: '图像',
      description: '图像能力',
      icon: { kind: 'symbol', name: 'image-square' },
      activation: 'immediate',
      activationDescription: '更改立即生效。',
      envKey: 'TOPOS_FIXTURE_IMAGE',
      requires: ['base'],
      models: [{ key: 'fixture.image', label: '图像模型', hint: '图片会发送到该模型。' }],
    });
    expect(blocks[0]?.pinned).toBe('基础能力不可停用。');
  });

  it('宿主能力投影源码不静态引入任何具体插件包', async () => {
    const source = await readFile(path.join(process.cwd(), 'src/host-capabilities.ts'), 'utf8');

    expect(source.match(/from '@topos\/plugin-(?!contract|runtime|node-api)[^']+'/g)).toEqual(null);
  });
});
