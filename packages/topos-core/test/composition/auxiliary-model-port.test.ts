import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

import {
  createEmbeddingProvider,
  createPromptCompletion,
  embeddingProviderFor,
  promptCompletionFor,
  type AuxiliaryModelTransportFactory,
} from '@/composition/auxiliary-model-port';
import {
  EMPTY_MODEL_DOC,
  selectModelBinding,
  upsertModelChannel,
  upsertModelProfile,
} from '@/composition/model-profiles';
import type { ModelTransport, TransportContext } from '@/model/types';

const PROFILE = {
  id: 'auxiliary-model',
  channelId: 'channel-1',
  displayName: 'Auxiliary model',
  remoteModelId: 'auxiliary-model',
  purpose: 'chat' as const,
  inputModalities: ['text'] as const,
  outputModalities: ['text'] as const,
  defaults: { purpose: 'chat' as const },
  fillUsage: [],
};

function configured() {
  const channel = upsertModelChannel(
    EMPTY_MODEL_DOC,
    {
      id: 'channel-1',
      displayName: '辅助模型渠道',
      protocol: 'openai-compatible',
      baseUrl: 'http://127.0.0.1:8080/v1',
      auth: 'bearer',
    },
    'secret',
  );
  return selectModelBinding(
    selectModelBinding(upsertModelProfile(channel, PROFILE), 'embedding', PROFILE.id)!,
    'organizer',
    PROFILE.id,
  )!;
}

describe('辅助模型外发', () => {
  it('组合适配器不直接实现网络、端点或鉴权，外发只能经过注入的模型传输层', async () => {
    const source = await readFile(
      new URL('../../src/composition/auxiliary-model-port.ts', import.meta.url),
      'utf8',
    );

    expect(source).not.toMatch(/\bfetch\b|Authorization|\/chat\/completions|\/embeddings/u);
  });

  it('没有绑定或传输不支持对应能力时不装端口', () => {
    const supported: AuxiliaryModelTransportFactory = () => ({
      id: 'transport',
      embed: async () => [],
      completePrompt: async () => '[]',
    });
    const unsupported: AuxiliaryModelTransportFactory = () => ({ id: 'transport' });

    expect(embeddingProviderFor(EMPTY_MODEL_DOC, 'embedding', supported)).toBeUndefined();
    expect(promptCompletionFor(EMPTY_MODEL_DOC, 'organizer', supported)).toBeUndefined();
    expect(embeddingProviderFor(configured(), 'embedding', unsupported)).toBeUndefined();
    expect(promptCompletionFor(configured(), 'organizer', unsupported)).toBeUndefined();
  });

  it('绑定档案与凭据只交给组合根提供的传输工厂', async () => {
    const received: unknown[] = [];
    const factory: AuxiliaryModelTransportFactory = (profile, apiKey) => {
      received.push({ profile, apiKey });
      return {
        id: 'transport',
        embed: async ({ input }) => input.map(() => [0.1]),
        completePrompt: async ({ prompt }) => `完成：${prompt}`,
      };
    };

    await expect(
      embeddingProviderFor(configured(), 'embedding', factory)?.embed(['甲']),
    ).resolves.toEqual([[0.1]]);
    await expect(promptCompletionFor(configured(), 'organizer', factory)?.('整理')).resolves.toBe(
      '完成：整理',
    );
    expect(received).toEqual([
      {
        profile: { ...PROFILE, baseUrl: 'http://127.0.0.1:8080/v1', auth: 'bearer' },
        apiKey: 'secret',
      },
      {
        profile: { ...PROFILE, baseUrl: 'http://127.0.0.1:8080/v1', auth: 'bearer' },
        apiKey: 'secret',
      },
    ]);
  });

  it('向量调用校验数量，并把模型名和单次中止信号交给传输层', async () => {
    const invocation = new AbortController();
    const calls: unknown[] = [];
    const transport = {
      id: 'transport',
      embed: async (request: unknown, context: TransportContext) => {
        calls.push({ request, context });
        return [[0.1, 0.2]];
      },
    } satisfies ModelTransport;
    const provider = createEmbeddingProvider(PROFILE, transport);

    await expect(provider.embed(['甲'], invocation.signal)).resolves.toEqual([[0.1, 0.2]]);
    expect(calls).toMatchObject([
      {
        request: { model: 'auxiliary-model', input: ['甲'] },
        context: { attempt: 1, signal: invocation.signal },
      },
    ]);
    await expect(provider.embed(['甲', '乙'])).rejects.toThrow(/1.*2/u);
  });

  it('向量维度从模型预设进入请求', async () => {
    const calls: unknown[] = [];
    const provider = createEmbeddingProvider(
      {
        ...PROFILE,
        purpose: 'embedding',
        defaults: { purpose: 'embedding', dimensions: 1024 },
      },
      {
        id: 'transport',
        embed: async (request) => {
          calls.push(request);
          return request.input.map(() => [0.1]);
        },
      },
    );

    await provider.embed(['甲']);

    expect(calls).toEqual([{ model: 'auxiliary-model', input: ['甲'], dimensions: 1024 }]);
  });

  it('文本补全固定采样参数，并合并宿主与单次调用的中止信号', async () => {
    const host = new AbortController();
    const invocation = new AbortController();
    const calls: unknown[] = [];
    const transport = {
      id: 'transport',
      completePrompt: async (request: unknown, context: TransportContext) => {
        calls.push({ request, context });
        return '[]';
      },
    } satisfies ModelTransport;
    const complete = createPromptCompletion(PROFILE, transport, { signal: host.signal });

    await expect(complete('整理', invocation.signal)).resolves.toBe('[]');
    invocation.abort();
    expect(calls).toMatchObject([
      {
        request: { model: 'auxiliary-model', prompt: '整理', temperature: 0 },
        context: { attempt: 1 },
      },
    ]);
    const signal = (calls[0] as { context: { signal: AbortSignal } }).context.signal;
    expect(signal).not.toBe(host.signal);
    expect(signal.aborted).toBe(true);
  });

  it('空文本补全明确失败，端口身份包含传输与模型', async () => {
    const first = createEmbeddingProvider(PROFILE, {
      id: 'transport-a',
      embed: async ({ input }) => input.map(() => [0.1]),
    });
    const second = createEmbeddingProvider(PROFILE, {
      id: 'transport-b',
      embed: async ({ input }) => input.map(() => [0.1]),
    });

    expect(first.id).not.toBe(second.id);
    await expect(
      createPromptCompletion(PROFILE, { id: 'transport', completePrompt: async () => '   ' })(
        '整理',
      ),
    ).rejects.toThrow(/没有返回正文/u);
  });

  it('向量端口身份包含维度，修改配置后不会复用旧维度缓存', () => {
    const transport = {
      id: 'transport',
      embed: async ({ input }: { input: readonly string[] }) => input.map(() => [0.1]),
    };
    const dimensions = (value: number) =>
      createEmbeddingProvider(
        {
          ...PROFILE,
          purpose: 'embedding' as const,
          defaults: { purpose: 'embedding' as const, dimensions: value },
        },
        transport,
      );

    expect(dimensions(768).id).not.toBe(dimensions(1024).id);
    expect(dimensions(768).id).toBe(dimensions(768).id);
  });
});
