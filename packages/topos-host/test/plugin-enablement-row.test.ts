import { readFile } from 'node:fs/promises';
import path from 'node:path';

import type { ToposPluginManifest } from '@topos/plugin-contract';
import { resolvePluginEnablement } from '@topos/plugin-runtime';
import { describe, expect, it } from 'vitest';

import { pluginEnablementRowOf } from '@/plugin-enablement-rpc.js';

import { syntheticPluginManifest } from './synthetic-plugin.js';

const READER_SLOT = {
  key: 'fixture.reader-model',
  title: '读取模型',
  hint: '用于读取。',
  requirements: {
    anyOf: [{ purpose: 'chat', inputModalities: ['text'], outputModalities: ['text'] }],
  },
};
const WRITER_SLOT = { ...READER_SLOT, key: 'fixture.writer-model', title: '写入模型' };
const OPTIONAL_SLOT = { ...READER_SLOT, key: 'fixture.optional-model', optional: true };
const MANIFESTS = [
  syntheticPluginManifest({
    id: '@fixture/model-reader',
    key: 'model-reader',
    modelSlots: [READER_SLOT],
  }),
  syntheticPluginManifest({
    id: '@fixture/model-writer',
    key: 'model-writer',
    modelSlots: [WRITER_SLOT],
  }),
  syntheticPluginManifest({
    id: '@fixture/optional-models',
    key: 'optional-models',
    modelSlots: [OPTIONAL_SLOT, { ...OPTIONAL_SLOT, key: 'fixture.optional-second' }],
  }),
  syntheticPluginManifest({
    id: '@fixture/immediate',
    key: 'immediate',
    activation: 'immediate',
    activationDescription: '更改立即生效。',
  }),
  syntheticPluginManifest({ id: '@fixture/plain', key: 'plain' }),
];

function rowOf(
  id: string,
  options: {
    readonly disabled?: readonly string[];
    readonly bindings?: Readonly<Record<string, string>>;
    readonly readiness?: string;
  } = {},
) {
  const disabled = new Set(options.disabled ?? []);
  const enablement = resolvePluginEnablement({
    manifests: MANIFESTS,
    environment: {},
    preferences: new Map(
      MANIFESTS.map((one) => [one.capability.key, !disabled.has(one.capability.key)]),
    ),
  });
  const manifest = MANIFESTS.find((one) => one.id === id) as ToposPluginManifest;
  const state = enablement.states.find((one) => one.pluginId === id);
  if (state === undefined) {
    throw new Error(`合成插件 ${id} 不在判定结果里`);
  }
  return pluginEnablementRowOf(manifest, state, options.bindings ?? {}, options.readiness);
}

describe('插件启用栏', () => {
  it('每个插件只投影自己声明的模型槽', () => {
    expect(rowOf('@fixture/model-reader').models?.map((one) => one.key)).toEqual([READER_SLOT.key]);
    expect(rowOf('@fixture/model-writer').models?.map((one) => one.key)).toEqual([WRITER_SLOT.key]);
  });

  it('停用只影响被点的插件，且停用时不提示缺少配置', () => {
    const reader = rowOf('@fixture/model-reader', { disabled: ['model-reader'] });

    expect(reader.enabled).toBe(false);
    expect(reader.needsConfig).toBeUndefined();
    expect(reader.models).toHaveLength(1);
    expect(rowOf('@fixture/model-writer', { disabled: ['model-reader'] }).enabled).toBe(true);
  });

  it('只绑定一格不会让另一格误判为已配置', () => {
    const bindings = { [READER_SLOT.key]: 'reader-profile' };

    expect(rowOf('@fixture/model-reader', { bindings }).needsConfig).toBeUndefined();
    expect(rowOf('@fixture/model-reader', { bindings }).models?.[0]?.profileId).toBe(
      'reader-profile',
    );
    expect(rowOf('@fixture/model-writer', { bindings }).needsConfig).toBeDefined();
  });

  it('可选槽未配置时照常启用、不提示缺少配置；配置后回显所选档案', () => {
    const bare = rowOf('@fixture/optional-models');
    expect(bare.enabled).toBe(true);
    expect(bare.needsConfig).toBeUndefined();
    expect(bare.models?.map((model) => model.profileId)).toEqual([null, null]);
    const bound = rowOf('@fixture/optional-models', {
      bindings: { [OPTIONAL_SLOT.key]: 'primary-profile' },
    });
    expect(bound.models?.[0]?.profileId).toBe('primary-profile');
  });

  it('插件自报的缺口并在模型缺口之后；停用时两者都不提', () => {
    const readiness = '尚未找到所需的外部程序。';
    const writer = rowOf('@fixture/model-writer', { readiness });
    const model = rowOf('@fixture/model-writer').needsConfig ?? '';

    expect(rowOf('@fixture/plain', { readiness }).needsConfig).toBe(readiness);
    expect(writer.needsConfig).toBe(`${model}${readiness}`);
    expect(rowOf('@fixture/plain', { readiness, disabled: ['plain'] }).needsConfig).toBeUndefined();
  });

  it('生效时机取清单声明，缺省为下次运行；没有模型槽即不出现模型栏', () => {
    expect(rowOf('@fixture/immediate')).toMatchObject({
      activation: 'immediate',
      activationDescription: '更改立即生效。',
    });
    const plain = rowOf('@fixture/plain');
    expect(plain.activation).toBe('next-run');
    expect(plain.models).toBeUndefined();
    expect(plain.needsConfig).toBeUndefined();
  });

  it('宿主的插件启用相关源码不静态引入任何具体插件包', async () => {
    for (const file of [
      'plugin-enablement-rpc.ts',
      'enabled-plugin-set.ts',
      'plugin-model-slots.ts',
      'plugin-readiness.ts',
    ]) {
      const source = await readFile(path.join(process.cwd(), 'src', file), 'utf8');
      expect(source.match(/from '@topos\/plugin-(?!contract|runtime|node-api)[^']+'/g)).toEqual(
        null,
      );
    }
  });
});
