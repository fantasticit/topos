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
  createPluginModelBindingAccess,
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
  it('Host 不绕过通用 access，并保持两个临时槽键各自对应正确能力', () => {
    const wiring = sourceOf('packages', 'topos-host', 'src', 'run-wiring.ts');

    expect(wiring).not.toContain('embeddingProviderFor');
    expect(wiring).not.toContain('promptCompletionFor');
    expect(wiring).toContain('auxiliaryBindings.completePrompt(MEMORY_ORGANIZER_MODEL_SLOT.key)');
    expect(wiring).toContain(
      'auxiliaryBindings.embedding(MEMORY_EMBEDDING_MODEL_SLOT.key, transport)',
    );
  });

  it('CLI 不绕过通用 access，并只从 Memory 的向量槽取得向量端口', () => {
    const capabilities = sourceOf(
      'packages',
      'topos-cli',
      'src',
      'commands',
      'runtime-capabilities.ts',
    );

    expect(capabilities).not.toContain('embeddingProviderFor');
    expect(capabilities).not.toContain('promptCompletionFor');
    expect(capabilities).toContain(
      'auxiliaryBindings.embedding(MEMORY_EMBEDDING_MODEL_SLOT.key, {',
    );
  });

  it('共享 AgentConfig 只能注入 legacy facade，未授权 auxiliary key 不会构造 transport', () => {
    const doc = boundModelDoc();
    const transportFor = vi.fn(() => ({ id: 'unused' }));
    const legacy = createPluginModelBindingAccess(doc, new Set(['fixture.allowed']));
    const auxiliary = createAuxiliaryModelBindingAccess(doc, transportFor, new Set());

    expect(Object.keys(legacy)).toEqual(['resolve']);
    expect(legacy.resolve('fixture.allowed')?.apiKey).toBe('secret');
    expect(auxiliary.embedding('fixture.allowed')).toBeUndefined();
    expect(auxiliary.completePrompt('fixture.allowed')).toBeUndefined();
    expect(transportFor).not.toHaveBeenCalled();
  });
});
