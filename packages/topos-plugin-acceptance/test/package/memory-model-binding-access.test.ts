import { readFileSync } from 'node:fs';
import path from 'node:path';

import {
  EMPTY_MODEL_DOC,
  selectModelBinding,
  upsertModelChannel,
  upsertModelProfile,
} from '@topos/core';
import {
  createAuxiliaryModelBindingAccess,
  createPluginModelBindingStatus,
} from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

const repositoryRoot = path.resolve(import.meta.dirname, '../../../..');

function sourceOf(...segments: readonly string[]): string {
  return readFileSync(path.join(repositoryRoot, ...segments), 'utf8');
}

function boundModelDoc() {
  const channel = upsertModelChannel(
    EMPTY_MODEL_DOC,
    {
      id: 'channel-1',
      displayName: '本地模型',
      protocol: 'openai-compatible',
      baseUrl: 'http://127.0.0.1:4010/v1',
      auth: 'bearer',
    },
    'secret',
  );
  const profile = upsertModelProfile(channel, {
    id: 'model-1',
    channelId: 'channel-1',
    displayName: '辅助模型',
    remoteModelId: 'model-1',
    purpose: 'chat',
    inputModalities: ['text'],
    outputModalities: ['text'],
    defaults: { purpose: 'chat' },
    fillUsage: [],
  });
  return selectModelBinding(profile, 'fixture.allowed', 'model-1')!;
}

describe('Memory 辅助模型经通用绑定访问面装配', () => {
  it('Host 只把通用 auxiliary access 交给 owner，不再识别 Memory 槽键', () => {
    const wiring = sourceOf('packages', 'topos-host', 'src', 'run-wiring.ts');

    expect(wiring).not.toContain('embeddingProviderFor');
    expect(wiring).not.toContain('promptCompletionFor');
    expect(wiring).not.toContain('MEMORY_EMBEDDING_MODEL_SLOT');
    expect(wiring).not.toContain('MEMORY_ORGANIZER_MODEL_SLOT');
    expect(wiring).not.toContain('MEMORY_CONFIG_KEY');
    expect(wiring).toContain('facts.auxiliaryBindings');
  });

  it('CLI 只把通用 auxiliary access 交给 owner，不写 Memory 配置口袋', () => {
    const capabilities = sourceOf(
      'packages',
      'topos-cli',
      'src',
      'commands',
      'runtime-capabilities.ts',
    );

    expect(capabilities).not.toContain('embeddingProviderFor');
    expect(capabilities).not.toContain('promptCompletionFor');
    expect(capabilities).not.toContain('MEMORY_EMBEDDING_MODEL_SLOT');
    expect(capabilities).not.toContain('MEMORY_CONFIG_KEY');
    expect(capabilities).toContain('modelPorts.auxiliaryBindings');
  });

  it('共享 AgentConfig 只注入布尔状态面，没有 resolve；未授权 auxiliary key 不会构造 transport', () => {
    const doc = boundModelDoc();
    const transportFor = vi.fn(() => ({ id: 'unused' }));
    const status = createPluginModelBindingStatus(doc, new Set(['fixture.allowed']));
    const auxiliary = createAuxiliaryModelBindingAccess(doc, transportFor, new Set());

    expect(Object.keys(status)).toEqual(['isBound']);
    expect(status.isBound('fixture.allowed')).toBe(true);
    expect(JSON.stringify(status)).not.toContain('secret');
    expect('resolve' in auxiliary).toBe(false);
    expect(auxiliary.embedding('fixture.allowed')).toBeUndefined();
    expect(auxiliary.completePrompt('fixture.allowed')).toBeUndefined();
    expect(transportFor).not.toHaveBeenCalled();
  });
});
