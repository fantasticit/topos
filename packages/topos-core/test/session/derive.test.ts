import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { deriveMessages, type ModelHistory } from '@/session/derive';
import { openSessionLog } from '@/session/log';
import type { ModelMessage, SessionEvent } from '@/session/types';
import { createLocalEventStore } from '@/store/local/event-store';
import type { StoredRecord } from '@/store/types';

/** 把事件数组当成"已落盘的一段流"，seq 从 1 开始连续——与 EventStore 的发号一致。 */
function recorded(events: readonly SessionEvent[]): readonly StoredRecord<SessionEvent>[] {
  return events.map((value, offset) => ({ seq: offset + 1, value }));
}

/** 剥掉出身戳，只比对模型真正看到的东西。 */
function plain(messages: readonly ModelMessage[]): unknown[] {
  return messages.map((message) => ({ role: message.role, content: message.content }));
}

function sourceTypes(history: ModelHistory): string[] {
  return history.messages.map((message) => message.origin.sourceType);
}

/**
 * 黄金用例：一段"当时确实发给模型"的会话。
 * 含系统提示词装配结果、用户输入、带工具调用的助手回复、工具结果、
 * 记忆注入、工作项注入，以及一条**不该进入模型**的记账事件。
 */
const GOLDEN: readonly SessionEvent[] = [
  { type: 'session.started', sessionId: 'sess-1', cwd: '/w' },
  { type: 'system.prompt', text: '你是 Topos。\n遵守安全边界。', promptHash: 'h1' },
  { type: 'user.message', text: '把 config 里的超时改成 30s' },
  {
    type: 'assistant.message',
    text: '我先看一下文件。',
    toolCalls: [{ callId: 'c1', name: 'read_file', input: { path: 'config.json' } }],
  },
  { type: 'tool.result', callId: 'c1', name: 'read_file', output: '{"timeoutMs":5000}' },
  { type: 'session.notice', level: 'info', message: '沙箱后端 = seatbelt' },
  { type: 'memory.injected', scope: 'workspace', text: '该项目的超时单位是毫秒。' },
  { type: 'work.injected', text: '待办：1. 改超时 2. 跑测试', workIds: ['w1', 'w2'] },
  { type: 'assistant.message', text: '已改为 30000 毫秒。' },
];

describe('session/derive 模型历史投影', () => {
  it('黄金用例：投影出的消息序列与当时实际发给模型的历史一致', () => {
    const history = deriveMessages('sess-1', recorded(GOLDEN));

    expect(plain(history.messages)).toEqual([
      { role: 'system', content: [{ kind: 'text', text: '你是 Topos。\n遵守安全边界。' }] },
      { role: 'user', content: [{ kind: 'text', text: '把 config 里的超时改成 30s' }] },
      {
        role: 'assistant',
        content: [
          { kind: 'text', text: '我先看一下文件。' },
          { kind: 'tool_use', callId: 'c1', name: 'read_file', input: { path: 'config.json' } },
        ],
      },
      {
        role: 'tool',
        content: [{ kind: 'tool_result', callId: 'c1', output: '{"timeoutMs":5000}' }],
      },
      { role: 'user', content: [{ kind: 'text', text: '该项目的超时单位是毫秒。' }] },
      { role: 'user', content: [{ kind: 'text', text: '待办：1. 改超时 2. 跑测试' }] },
      { role: 'assistant', content: [{ kind: 'text', text: '已改为 30000 毫秒。' }] },
    ]);
    expect(history.throughSeq).toBe(GOLDEN.length);
  });

  it('每条消息都带出身戳，指回产生它的那条日志记录', () => {
    const history = deriveMessages('sess-1', recorded(GOLDEN));

    expect(history.messages.map((message) => message.origin.seq)).toEqual([2, 3, 4, 5, 7, 8, 9]);
    expect(sourceTypes(history)).toEqual([
      'system.prompt',
      'user.message',
      'assistant.message',
      'tool.result',
      'memory.injected',
      'work.injected',
      'assistant.message',
    ]);
    expect(new Set(history.messages.map((message) => message.origin.sessionId))).toEqual(
      new Set(['sess-1']),
    );
  });

  it('记账事件不进入模型历史（日志里有、模型看不到是允许的；反过来不行）', () => {
    const history = deriveMessages('sess-1', recorded(GOLDEN));

    expect(sourceTypes(history)).not.toContain('session.notice');
    expect(sourceTypes(history)).not.toContain('session.started');
  });

  it('空流投影出空历史，throughSeq 为 0', () => {
    const history = deriveMessages('sess-1', []);

    expect(history.messages).toEqual([]);
    expect(history.throughSeq).toBe(0);
  });

  it('系统提示词重新装配后取最新一份，且始终排在历史最前', () => {
    const history = deriveMessages(
      'sess-1',
      recorded([
        { type: 'system.prompt', text: '旧提示词' },
        { type: 'user.message', text: '第一问' },
        { type: 'system.prompt', text: '新提示词' },
        { type: 'user.message', text: '第二问' },
      ]),
    );

    expect(plain(history.messages)).toEqual([
      { role: 'system', content: [{ kind: 'text', text: '新提示词' }] },
      { role: 'user', content: [{ kind: 'text', text: '第一问' }] },
      { role: 'user', content: [{ kind: 'text', text: '第二问' }] },
    ]);
  });

  it('没有系统提示词事件时历史里就没有 system 消息，不凭空造一条', () => {
    const history = deriveMessages('sess-1', recorded([{ type: 'user.message', text: '你好' }]));

    expect(history.messages.map((message) => message.role)).toEqual(['user']);
  });

  it('upToSeq 截断投影，重放出该位置当时的历史', () => {
    const history = deriveMessages('sess-1', recorded(GOLDEN), { upToSeq: 4 });

    expect(plain(history.messages)).toEqual([
      { role: 'system', content: [{ kind: 'text', text: '你是 Topos。\n遵守安全边界。' }] },
      { role: 'user', content: [{ kind: 'text', text: '把 config 里的超时改成 30s' }] },
      {
        role: 'assistant',
        content: [
          { kind: 'text', text: '我先看一下文件。' },
          { kind: 'tool_use', callId: 'c1', name: 'read_file', input: { path: 'config.json' } },
        ],
      },
    ]);
    expect(history.throughSeq).toBe(4);
  });

  it('压缩摘要顶掉它覆盖的那段历史，系统提示词不受影响', () => {
    const history = deriveMessages(
      'sess-1',
      recorded([
        { type: 'system.prompt', text: '系统' },
        { type: 'user.message', text: '第一问' },
        { type: 'assistant.message', text: '第一答' },
        { type: 'user.message', text: '第二问' },
        {
          type: 'compaction.summary',
          summary: '用户问了两件事，均已回答。',
          replacesThroughSeq: 4,
        },
        { type: 'user.message', text: '第三问' },
      ]),
    );

    expect(plain(history.messages)).toEqual([
      { role: 'system', content: [{ kind: 'text', text: '系统' }] },
      { role: 'user', content: [{ kind: 'text', text: '用户问了两件事，均已回答。' }] },
      { role: 'user', content: [{ kind: 'text', text: '第三问' }] },
    ]);
  });

  it('遮蔽的是严格前缀时，摘要站在被它顶掉的那段位置上，而不是被追加到末尾', () => {
    // 上一条用例遮蔽到了当时的最后一条，摘要落在哪儿都一样，因此掩盖了这个问题：
    // 摘要事件的**序号**必然大于幸存者，但它代表的是**被它顶掉的那段时间**。
    // 按序号追加会让模型先读到最近一轮、再读到「以下是此前对话的摘要」——时序倒置。
    const history = deriveMessages(
      'sess-1',
      recorded([
        { type: 'system.prompt', text: '系统' },
        { type: 'user.message', text: '老问题' },
        { type: 'assistant.message', text: '老回答' },
        { type: 'user.message', text: '新问题' },
        { type: 'compaction.summary', summary: '此前聊过一轮。', replacesThroughSeq: 3 },
      ]),
    );

    expect(plain(history.messages)).toEqual([
      { role: 'system', content: [{ kind: 'text', text: '系统' }] },
      { role: 'user', content: [{ kind: 'text', text: '此前聊过一轮。' }] },
      { role: 'user', content: [{ kind: 'text', text: '新问题' }] },
    ]);
  });

  it('用户输入的附件作为不透明定位符进入历史，不落文件路径', () => {
    const history = deriveMessages(
      'sess-1',
      recorded([
        { type: 'user.message', text: '看这张图', attachments: [{ locator: 'blob-abc' }] },
      ]),
    );

    expect(plain(history.messages)).toEqual([
      {
        role: 'user',
        content: [
          { kind: 'text', text: '看这张图' },
          { kind: 'blob', locator: 'blob-abc' },
        ],
      },
    ]);
  });

  it('助手只调用工具而不说话时，历史里只有 tool_use 块', () => {
    const history = deriveMessages(
      'sess-1',
      recorded([
        { type: 'assistant.message', toolCalls: [{ callId: 'c9', name: 'bash' }] },
        { type: 'tool.result', callId: 'c9', name: 'bash', output: 'boom', isError: true },
      ]),
    );

    expect(plain(history.messages)).toEqual([
      { role: 'assistant', content: [{ kind: 'tool_use', callId: 'c9', name: 'bash' }] },
      {
        role: 'tool',
        content: [{ kind: 'tool_result', callId: 'c9', output: 'boom', isError: true }],
      },
    ]);
  });
});

describe('session/derive 进程重启后历史不丢失', () => {
  let root = '';

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'topos-session-derive-'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('换一个进程内实例重新打开同一份日志，投影出的历史逐条相同', async () => {
    const first = openSessionLog({
      store: createLocalEventStore<SessionEvent>({ root }),
      sessionId: 'sess-1',
    });
    await first.append(GOLDEN);
    const before = deriveMessages('sess-1', await first.records());

    // 模拟进程重启：全新的 store 与 log 实例，任何进程内缓存都不复存在。
    const reopened = openSessionLog({
      store: createLocalEventStore<SessionEvent>({ root }),
      sessionId: 'sess-1',
    });
    const after = deriveMessages('sess-1', await reopened.records());

    expect(plain(after.messages)).toEqual(plain(before.messages));
    expect(after.throughSeq).toBe(before.throughSeq);
  });
});
