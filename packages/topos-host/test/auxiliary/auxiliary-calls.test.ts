import { expect, it } from 'vitest';
import { q1Fixture } from '@test/q1-fixture.js';
import type { ModelTransport, ModelCallResponse } from '@topos/core';

it.each(['prompt-recommendation', 'title-generation'] as const)(
  '%s 为推理后的可见正文保留预算，完成后不向主任务追加输入',
  async (purpose) => {
    const text = '比较两种方案的实施成本';
    const transport: ModelTransport = {
      id: 'reasoning-budget',
      complete: async (request) => {
        // 兼容端点将推理和可见正文合计在输出预算内。
        const outputTokens = Math.min(request.maxOutputTokens ?? 0, 416);
        return {
          text: outputTokens < 416 ? '' : text,
          reasoning: '先判断对话中尚未回答的问题',
          stopReason: outputTokens < 416 ? 'max_output_tokens' : 'end_turn',
          usage: { inputTokens: 64, outputTokens, cacheReadTokens: 0, cacheWriteTokens: 0 },
        };
      },
    };
    const f = await q1Fixture({ transport });
    try {
      const before = await f.log.records();
      await f.host.upsertModel(
        {
          id: 'reasoning-model',
          displayName: '推理文本模型',
          baseUrl: 'http://127.0.0.1:8080',
          model: 'reasoning-model',
          fillUsage: [],
        },
        'private-key',
      );
      await f.rpc('auxiliary.route.set', {
        purpose,
        expectedRevision: 0,
        value: { profileIds: ['reasoning-model'], enabled: true },
      });
      const result = await f.rpc('auxiliary.generate', {
        ...f.ref,
        purpose,
        requestId: `reasoning-${purpose}`,
      });
      expect(result).toMatchObject({
        status: 'completed',
        result: text,
        usage: { outputTokens: 416 },
      });
      expect(await f.rpc('auxiliary.status', { requestId: result.requestId })).toEqual(result);
      expect(await f.log.records()).toEqual(before);
    } finally {
      await f.dispose();
    }
  },
);

it('真实辅助调用先记录输入并独立记用量，迟到标题不能覆盖手动名称', async () => {
  let release!: (value: ModelCallResponse) => void;
  const pending = new Promise<ModelCallResponse>((resolve) => {
    release = resolve;
  });
  let started!: () => void;
  const begun = new Promise<void>((resolve) => {
    started = resolve;
  });
  const transport: ModelTransport = {
    id: 'fixture',
    complete: async (request) => {
      expect(request.messages.length).toBeGreaterThan(0);
      started();
      return await pending;
    },
  };
  const f = await q1Fixture({ transport });
  try {
    await f.host.upsertModel(
      {
        id: 'm',
        displayName: '文本模型',
        baseUrl: 'http://127.0.0.1:8080',
        model: 'm',
        fillUsage: [],
      },
      'private-key',
    );
    await f.rpc('auxiliary.route.set', {
      purpose: 'title-generation',
      expectedRevision: 0,
      value: { profileIds: ['m'], enabled: true },
    });
    const request = f.rpc('auxiliary.generate', {
      ...f.ref,
      purpose: 'title-generation',
      requestId: 'title-1',
    });
    await begun;
    await f.rpc('session.rename', { ...f.ref, title: '用户指定的名称', expectedRevision: 0 });
    release({
      text: '模型建议名称',
      usage: { inputTokens: 8, outputTokens: 3, cacheReadTokens: 0, cacheWriteTokens: 0 },
      stopReason: 'end_turn',
    });
    const result = await request;
    expect(result.status).toBe('completed');
    expect(result.usage!.inputTokens).toBe(8);
    expect((await f.host.listSessions('one'))[0]?.title).toBe('用户指定的名称');
    expect(
      await f.rpc('auxiliary.generate', {
        ...f.ref,
        purpose: 'title-generation',
        requestId: 'title-1',
      }),
    ).toEqual(result);
  } finally {
    await f.dispose();
  }
});
it('没有来源不能生成假标题；推荐结果只返回建议、不提交主任务输入', async () => {
  const f = await q1Fixture();
  try {
    await expect(
      f.rpc('auxiliary.generate', {
        ...f.ref,
        purpose: 'prompt-recommendation',
        requestId: 'missing',
      }),
    ).rejects.toBeDefined();
    expect((await f.log.records()).map((r) => r.value.type)).toEqual([
      'user.message',
      'assistant.message',
      'user.message',
      'assistant.message',
    ]);
  } finally {
    await f.dispose();
  }
});

it('取消先于迟到结果结算，保留真实用量但不能发布结果或自动标题', async () => {
  let release!: (value: ModelCallResponse) => void;
  let started!: () => void;
  const begun = new Promise<void>((resolve) => {
    started = resolve;
  });
  const pending = new Promise<ModelCallResponse>((resolve) => {
    release = resolve;
  });
  const transport: ModelTransport = {
    id: 'fixture',
    complete: async () => {
      started();
      return pending;
    },
  };
  const f = await q1Fixture({ transport });
  try {
    await f.host.upsertModel(
      {
        id: 'm',
        displayName: '文本模型',
        baseUrl: 'http://127.0.0.1:8080',
        model: 'm',
        fillUsage: [],
      },
      'private-key',
    );
    await f.rpc('auxiliary.route.set', {
      purpose: 'title-generation',
      expectedRevision: 0,
      value: { profileIds: ['m'], enabled: true },
    });
    const result = f.rpc('auxiliary.generate', {
      ...f.ref,
      purpose: 'title-generation',
      requestId: 'cancel-1',
    });
    await begun;
    expect((await f.rpc('auxiliary.cancel', { requestId: 'cancel-1' }))?.status).toBe('cancelled');
    release({
      text: '迟到结果',
      usage: { inputTokens: 3, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0 },
      stopReason: 'end_turn',
    });
    const settled = await result;
    expect(settled.status).toBe('cancelled');
    expect(settled.result).toBeUndefined();
    expect(settled.usage?.inputTokens).toBe(3);
    expect((await f.rpc('auxiliary.status', { requestId: 'cancel-1' }))?.status).toBe('cancelled');
  } finally {
    await f.dispose();
  }
});
