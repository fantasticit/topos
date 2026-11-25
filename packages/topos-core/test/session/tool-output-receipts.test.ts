import { afterEach, describe, expect, it } from 'vitest';

import { makeLoopFixture, type LoopFixture } from '@/testing/loop-fixture';
import { forkSession, openSessionLog } from '@/session/log';
import { createModelRequestAssembler } from '@/session/request';
import { replaceHistoricalToolOutputs } from '@/session/replace-tool-outputs';
import { estimateTokens } from '@/loop/history';
import type { ToolOutputReceiptsEvent } from '@/session/tool-output-receipts';

import { deriveMessages } from '@/session/derive';
import { canonicalSessionEventDigest } from '@/session/projection-materialization';
import type { SessionEvent } from '@/session/types';

const source: SessionEvent[] = [
  { type: 'user.message', text: '保留要求' },
  { type: 'assistant.message', toolCalls: [{ callId: 'c1', name: 'read' }] },
  { type: 'tool.result', callId: 'c1', name: 'read', output: '原始长结果', isError: true },
  { type: 'user.message', text: '继续' },
];

function commit(): ToolOutputReceiptsEvent {
  return {
    type: 'session.tool-output-receipts',
    version: 1,
    sourceSessionId: 's',
    baseThroughSeq: 4,
    receipts: [
      {
        targetSeq: 3,
        targetDigest: canonicalSessionEventDigest(source[2]!),
        path: 'output',
        output: '已保存的收据',
        locator: 'body-1',
        bytes: new TextEncoder().encode('原始长结果').byteLength,
        sourceKind: 'recorded-body',
      },
    ],
  };
}

function history(events: readonly SessionEvent[], sessionId = 's') {
  return deriveMessages(
    sessionId,
    events.map((value, index) => ({ seq: index + 1, value })),
  );
}

describe('历史工具正文收据', () => {
  it('仅提交后替换正文，保留调用身份、错误状态和用户原文', () => {
    expect(history(source).messages[2]?.content).toEqual([
      { kind: 'tool_result', callId: 'c1', output: '原始长结果', isError: true },
    ]);
    expect(history([...source, commit()]).messages[2]?.content).toEqual([
      { kind: 'tool_result', callId: 'c1', output: '已保存的收据', isError: true },
    ]);
    expect(source[2]).toMatchObject({ output: '原始长结果' });
    expect(history([...source, commit()]).messages[0]?.content).toEqual([
      { kind: 'text', text: '保留要求' },
    ]);
  });

  it('旧版本派生时未重绑的收据不作用于子会话', () => {
    expect(history([...source, commit()], 'child').messages[2]?.content).toEqual([
      { kind: 'tool_result', callId: 'c1', output: '原始长结果', isError: true },
    ]);
  });
});

let fixture: LoopFixture | undefined;
afterEach(async () => fixture?.cleanup());

async function seeded() {
  fixture = await makeLoopFixture([], { sessionId: 's' });
  await fixture.log.append(source);
  return fixture;
}

function summary(boundary: number): SessionEvent {
  return {
    type: 'extension',
    extType: 'fixture.summary',
    payload: {},
    modelProjection: {
      version: 1,
      kind: 'operation',
      operation: {
        kind: 'replace',
        role: 'user',
        replacesThroughSeq: boundary,
        content: [{ kind: 'text', text: '已有旧摘要' }],
      },
    },
  };
}

describe('收据提交与恢复', () => {
  it.each([
    {
      label: '用户正文',
      change: { targetSeq: 1, targetDigest: canonicalSessionEventDigest(source[0]!) },
    },
    { label: '来源版本', change: { targetDigest: 'wrong-digest' } },
    { label: '注入或槽位路径', change: { path: 'slot' } },
    { label: '虚假原件', change: { sourceKind: 'full-output' } },
  ])('拒绝编辑$label，原日志没有新增记录', async ({ change }) => {
    const f = await seeded();
    const event = commit();
    const invalid = {
      ...event,
      receipts: [{ ...event.receipts[0], ...change }],
    } as unknown as SessionEvent;
    await expect(f.log.append([invalid])).rejects.toThrow();
    expect(await f.log.lastSeq()).toBe(4);
  });

  it('基准后有新输入时拒绝整个草案，不覆盖尾部', async () => {
    const f = await seeded();
    await f.log.append([{ type: 'user.message', text: '新要求' }]);
    await expect(f.log.append([commit()])).rejects.toThrow();
    expect(await f.log.lastSeq()).toBe(5);
  });

  it('并行工具尚未全部返回时不允许编辑已返回的一条', async () => {
    const f = await seeded();
    const unclosed: SessionEvent[] = [
      {
        type: 'assistant.message',
        toolCalls: [
          { callId: 'a', name: 'read' },
          { callId: 'b', name: 'read' },
        ],
      },
      { type: 'tool.result', callId: 'a', name: 'read', output: 'a' },
    ];
    await f.log.append(unclosed);
    const event = commit();
    await expect(
      f.log.append([
        {
          ...event,
          baseThroughSeq: 6,
          receipts: [
            {
              ...event.receipts[0]!,
              targetSeq: 6,
              targetDigest: canonicalSessionEventDigest(unclosed[1]!),
              bytes: 1,
            },
          ],
        },
      ]),
    ).rejects.toThrow();
  });

  it('重复调用身份不能被收据优化掩盖', async () => {
    const f = await seeded();
    await f.log.append([{ type: 'tool.result', callId: 'c1', name: 'read', output: '重复' }]);
    await expect(f.log.append([{ ...commit(), baseThroughSeq: 5 }])).rejects.toThrow();
  });

  it('重启后严格请求重建同一收据；新派生重绑引用且不依赖父日志', async () => {
    const f = await seeded();
    await f.log.append([commit()]);
    const reopened = openSessionLog({ store: f.log.store, sessionId: 's' });
    const request = await createModelRequestAssembler({ log: reopened }).assemble();
    expect(request.messages[2]?.content).toMatchObject([
      { output: commit().receipts[0]?.output, isError: true },
    ]);
    const child = await forkSession({ source: reopened, sessionId: 'child' });
    const childCommit = (await child.records()).find(
      ({ value }) => value.type === 'session.tool-output-receipts',
    );
    expect(childCommit?.value).toMatchObject({
      sourceSessionId: 'child',
      baseThroughSeq: 5,
      receipts: [{ targetSeq: 4 }],
    });
    await f.log.store.drop?.(f.log.streamId);
    const derived = await createModelRequestAssembler({ log: child }).assemble();
    expect(derived.messages.map(({ role, content }) => ({ role, content }))).toEqual(
      request.messages.map(({ role, content }) => ({ role, content })),
    );
  });

  it('旧摘要一落盘即清空此前收据，未覆盖的结果也恢复旧规则正文', () => {
    const events = [...source, commit(), summary(1)];
    expect(history(events).messages.find(({ role }) => role === 'tool')?.content).toMatchObject([
      { output: source[2]!.type === 'tool.result' ? source[2]!.output : '' },
    ]);
    expect(
      history([...events, { type: 'session.notice', level: 'info', message: 'abandoned' }])
        .messages,
    ).toEqual(history(events).messages);
  });

  it('受众收据仅影响匹配请求，无受众和其他运行保持原文', () => {
    const event = { ...commit(), audience: { runId: 'run-a' } };
    const records = [...source, event].map((value, index) => ({ seq: index + 1, value }));
    expect(
      deriveMessages('s', records, { audience: { runId: 'run-a' } }).messages[2]?.content,
    ).toMatchObject([{ output: event.receipts[0]?.output }]);
    expect(deriveMessages('s', records).messages[2]?.content).toEqual(
      history(source).messages[2]?.content,
    );
    expect(
      deriveMessages('s', records, { audience: { runId: 'run-b' } }).messages[2]?.content,
    ).toEqual(history(source).messages[2]?.content);
  });

  it('保存旧日志正文，预算不足才替换；已有收据不重复保存', async () => {
    const f = await seeded();
    const output = '事实'.repeat(6000);
    await f.log.append([
      { type: 'assistant.message', toolCalls: [{ callId: 'large', name: 'read' }] },
      { type: 'tool.result', callId: 'large', name: 'read', output },
      ...Array.from({ length: 12 }, (_, index): SessionEvent => ({
        type: 'user.message',
        text: String(index),
      })),
    ]);
    const opts = { log: f.log, blobs: f.toolContext.blobs, budget: 2000, estimate: estimateTokens };
    expect((await replaceHistoricalToolOutputs({ ...opts, budget: 100000 })).committed).toBe(0);
    const result = await replaceHistoricalToolOutputs(opts);
    expect(result.committed).toBe(1);
    expect(result.tokensAfter).toBeLessThan(result.tokensBefore);
    const event = (await f.records()).find(
      (value) => value.type === 'session.tool-output-receipts',
    );
    expect(event?.receipts[0]?.sourceKind).toBe('recorded-body');
    expect(
      new TextDecoder().decode(await f.toolContext.blobs.get(event!.receipts[0]!.locator)),
    ).toBe(output);
    expect((await replaceHistoricalToolOutputs(opts)).committed).toBe(0);
  });

  it('对象保存期间取消不激活收据；原结果仍能严格组装', async () => {
    const f = await seeded();
    const controller = new AbortController();
    const result = await replaceHistoricalToolOutputs({
      log: f.log,
      budget: 1,
      keepRecent: 0,
      estimate: estimateTokens,
      signal: controller.signal,
      blobs: {
        ...f.toolContext.blobs,
        put: async (content) => {
          const saved = await f.toolContext.blobs.put(content);
          controller.abort();
          return saved;
        },
      },
    });
    expect(result.committed).toBe(0);
    expect(await f.log.lastSeq()).toBe(4);
    await expect(createModelRequestAssembler({ log: f.log }).assemble()).resolves.toBeDefined();
  });
});

describe('收据保护范围和失败边界', () => {
  it.each(['message', 'slot'] as const)(
    '拒绝将收据目标改为%s注入，原表示和顺序仍在',
    async (kind) => {
      const f = await seeded();
      const injection: SessionEvent = {
        type: 'extension',
        extType: 'fixture.injection',
        payload: {},
        modelProjection: {
          version: 1,
          kind: 'operation',
          operation: {
            ...(kind === 'slot'
              ? { kind: 'slot' as const, slot: 'fixture.snapshot' }
              : { kind: 'message' as const }),
            role: 'user',
            content: [{ kind: 'text', text: '有效注入' }],
          },
        },
      };
      await f.log.append([injection]);
      const original = await createModelRequestAssembler({ log: f.log }).assemble();
      const event = commit();
      await expect(
        f.log.append([
          {
            ...event,
            baseThroughSeq: 5,
            receipts: [
              {
                ...event.receipts[0]!,
                targetSeq: 5,
                targetDigest: canonicalSessionEventDigest(injection),
              },
            ],
          },
        ]),
      ).rejects.toThrow();
      expect((await createModelRequestAssembler({ log: f.log }).assemble()).messages).toEqual(
        original.messages,
      );
    },
  );

  it('当前最后一批工具结果即使闭合也不属于可替换历史', async () => {
    const f = await seeded();
    const event = commit();
    const records = (await f.log.records()).slice(0, 3);
    expect(() =>
      deriveMessages('s', [...records, { seq: 4, value: { ...event, baseThroughSeq: 3 } }]),
    ).toThrow();
  });

  it('等待流发布租约期间取消，最终写入点仍拒绝收据', async () => {
    const f = await seeded();
    let entered = (): void => undefined;
    let release = (): void => undefined;
    const acquired = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const lease = f.log.store.withStreamPublicationLease!(f.log.streamId, async () => {
      entered();
      await gate;
    });
    await acquired;
    const controller = new AbortController();
    const pending = f.log.append([commit()], { signal: controller.signal });
    controller.abort();
    release();
    await lease;
    await expect(pending).rejects.toThrow();
    expect(await f.log.lastSeq()).toBe(4);
  });

  it('完整原件不存在时保留旧预览，不提交无法恢复的替换', async () => {
    const f = await seeded();
    await f.log.append([
      { type: 'assistant.message', toolCalls: [{ callId: 'missing', name: 'read' }] },
      {
        type: 'tool.result',
        callId: 'missing',
        name: 'read',
        output: '预览'.repeat(5000),
        locator: 'missing',
        bytes: 100000,
      },
      { type: 'user.message', text: '继续' },
    ]);
    const result = await replaceHistoricalToolOutputs({
      log: f.log,
      blobs: f.toolContext.blobs,
      budget: 2000,
      keepRecent: 0,
      estimate: estimateTokens,
    });
    expect(result.committed).toBe(0);
    expect(result.unavailable).toContain(6);
    expect(await f.log.lastSeq()).toBe(7);
  });

  it('旧原件引用没有记 bytes 时按实际对象大小保留执行原件', async () => {
    const f = await seeded();
    const saved = await f.toolContext.blobs.put(new TextEncoder().encode('完整执行原件'));
    await f.log.append([
      { type: 'assistant.message', toolCalls: [{ callId: 'full', name: 'read' }] },
      {
        type: 'tool.result',
        callId: 'full',
        name: 'read',
        output: '预览'.repeat(5000),
        locator: saved.locator,
      },
      { type: 'user.message', text: '继续' },
    ]);
    const result = await replaceHistoricalToolOutputs({
      log: f.log,
      blobs: f.toolContext.blobs,
      budget: 2000,
      keepRecent: 0,
      estimate: estimateTokens,
    });
    expect(result.committed).toBe(1);
    const event = (await f.records()).find(
      (value) => value.type === 'session.tool-output-receipts',
    );
    expect(event?.receipts[0]).toMatchObject({ sourceKind: 'full-output', ...saved });
  });
});

describe('收据视图不改写其他内容', () => {
  it('工具结果的图像、调用与错误状态逐块保留', () => {
    const original = source.map((event) =>
      event.type === 'tool.result'
        ? {
            ...event,
            attachments: [
              { locator: 'image-1', mediaType: 'image/png', bytes: 100, modelVisible: true },
            ],
          }
        : event,
    );
    const event = commit();
    const withImage = {
      ...event,
      receipts: [
        { ...event.receipts[0]!, targetDigest: canonicalSessionEventDigest(original[2]!) },
      ],
    };
    const prior = history(original).messages[2]!;
    const next = history([...original, withImage]).messages[2]!;
    expect(next.content.slice(1)).toEqual(prior.content.slice(1));
    expect(next.content[0]).toEqual({ ...prior.content[0], output: withImage.receipts[0]?.output });
  });

  it('后续收据协议版本无法解释时继续使用原始事实', () => {
    const future = { ...commit(), version: 2, receipts: undefined } as unknown as SessionEvent;
    expect(history([...source, future]).messages).toEqual(history(source).messages);
  });
});

describe('工具批次与交互边界', () => {
  it('新输入夹在并行结果中间时整批仍受保护，不能只按目标序号判定历史', async () => {
    fixture = await makeLoopFixture([], { sessionId: 's' });
    const events: SessionEvent[] = [
      {
        type: 'assistant.message',
        toolCalls: [
          { callId: 'a', name: 'read' },
          { callId: 'b', name: 'read' },
        ],
      },
      { type: 'tool.result', callId: 'a', name: 'read', output: 'a' },
      { type: 'user.message', text: '工具尚在运行时追加的要求' },
      { type: 'tool.result', callId: 'b', name: 'read', output: 'b' },
    ];
    await fixture.log.append(events);
    const event = commit();
    await expect(
      fixture.log.append([
        {
          ...event,
          receipts: [
            {
              ...event.receipts[0]!,
              targetSeq: 2,
              targetDigest: canonicalSessionEventDigest(events[1]!),
              bytes: 1,
            },
          ],
        },
      ]),
    ).rejects.toThrow();
  });
});

describe('旧派生的相同会话标识', () => {
  it('自定义流复用会话标识时，旧端未重绑的收据仍安全回退', () => {
    const seed = [...source, commit()];
    const copied: SessionEvent[] = [
      { type: 'session.forked', parentSessionId: 's', parentSeq: 5, seedCount: 5 },
      ...seed,
    ];
    const projected = history(copied);
    expect(projected.messages.find(({ role }) => role === 'tool')?.content).toEqual(
      history(source).messages[2]?.content,
    );
  });
});

describe('旧派生收据的再派生', () => {
  it('复用标识的旧派生重开、续写和再次派生均保持原始事实可用', async () => {
    fixture = await makeLoopFixture([], { sessionId: 's' });
    await fixture.log.append([
      { type: 'session.forked', parentSessionId: 's', parentSeq: 5, seedCount: 5 },
      ...source,
      commit(),
    ]);
    await fixture.log.append([{ type: 'user.message', text: '旧派生后继续' }]);
    const child = await forkSession({ source: fixture.log, sessionId: 'grandchild' });
    const request = await createModelRequestAssembler({ log: child }).assemble();
    expect(request.messages.find(({ role }) => role === 'tool')?.content).toEqual(
      history(source).messages[2]?.content,
    );
  });
});
