/**
 * 投影机器本身：`message` 追加、`system` 顶替、`replace` 站位、出身戳。
 *
 * ## 为什么这里的样本换成了扩展事件
 *
 * `replace` 这一支在 core 里**一个生产者都没有**——唯一发它的是压缩摘要，而那条
 * 投影规则随 `@topos/plugin-context` 搬走了。旧 `memory.injected` 已不再模型可见；可 `replace`
 * 的**语义**（摘要站在被它顶掉的那段前缀的位置上，而不是按序号追加到末尾）是
 * `derive.ts` 自己的东西，不是任何能力块的，因此必须在 core 里被测到。
 *
 * 于是这里就地注册两条**测试自己的**投影规则，走的是扩展事件的信封
 * （`{ type: 'extension', extType, payload }`）。这比"假装某个插件的事件"诚实：
 * core 测的是自己的机器，而不是对某个插件的投影规则做二手复述——后者一旦与插件
 * 那边分叉，这里照样绿。顺带还多守住一件事：**扩展事件在黄金用例这条主路上是
 * 一等公民**，与 core 自带的事件混在一起投影不出任何差别。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { deriveMessages, maskBoundaryOf, type ModelHistory } from '@/session/derive';
import { openSessionLog } from '@/session/log';
import { registerModelVisibleEvent } from '@/session/model-visible';
import type { ExtensionEvent, ModelMessage, SessionEvent } from '@/session/types';
import { createLocalEventStore } from '@/store/local/event-store';
import type { Disposer } from '@/registry/disposer';
import type { StoredRecord } from '@/store/types';

/** 一条"某个能力块塞进来的正文"。形态与 `work.injected` 一样：user 角色的一段文本。 */
const NOTE = 'topos-test.note';
/** 一条"顶掉前缀"的摘要。形态与压缩摘要一样：`replace` + 一个遮蔽边界。 */
const DIGEST = 'topos-test.digest';
/** 一条可替换的上下文快照。 */
const SLOT = 'topos-test.slot';

function note(text: string): ExtensionEvent {
  return { type: 'extension', extType: NOTE, payload: { text } };
}

function digest(text: string, replacesThroughSeq: number, runId?: string): ExtensionEvent {
  return {
    type: 'extension',
    extType: DIGEST,
    payload: { text, replacesThroughSeq, ...(runId === undefined ? {} : { runId }) },
  };
}

function slot(text: string, slotName = 'test.context', runId?: string): ExtensionEvent {
  return {
    type: 'extension',
    extType: SLOT,
    payload: { slot: slotName, text, ...(runId === undefined ? {} : { runId }) },
  };
}

let registered: Disposer[] = [];

beforeAll(() => {
  registered = [
    registerModelVisibleEvent<ExtensionEvent>(NOTE, (event) => ({
      kind: 'message',
      role: 'user',
      content: [{ kind: 'text', text: String(event.payload.text) }],
    })),
    registerModelVisibleEvent<ExtensionEvent>(DIGEST, (event) => ({
      kind: 'replace',
      role: 'user',
      replacesThroughSeq: Number(event.payload.replacesThroughSeq),
      ...(typeof event.payload.runId === 'string'
        ? { audience: { runId: event.payload.runId } }
        : {}),
      content: [{ kind: 'text', text: String(event.payload.text) }],
    })),
    registerModelVisibleEvent<ExtensionEvent>(SLOT, (event) => {
      const text = String(event.payload.text);
      return {
        kind: 'slot',
        slot: String(event.payload.slot),
        role: 'user',
        ...(typeof event.payload.runId === 'string'
          ? { audience: { runId: event.payload.runId } }
          : {}),
        content: text.length === 0 ? [] : [{ kind: 'text', text }],
      };
    }),
  ];
});

afterAll(() => {
  // 注册表是**进程级**的：不摘掉，同一次 vitest 里别的用例文件会看见这两条。
  for (const off of registered.splice(0)) {
    off();
  }
});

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
 * **某个能力块的注入**（走扩展事件信封）、工作项注入，
 * 以及一条**不该进入模型**的记账事件。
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
  note('该项目的超时单位是毫秒。'),
  /*
   * **第二条能力块注入**（形态与 `work.injected` 一模一样：user 角色的一段文本）。
   *
   * 此前这里写的就是 `work.injected` 本身；工作项外置之后它的投影规则住在
   * `@topos/plugin-work`，core 这个进程里取不到，留着会让它被当成记账事实静默跳过。
   * 换成同形态的扩展事件之后，这条黄金用例测的东西一个字没变——它守的是**投影链**
   * （顺序、角色、出身戳），不是"工作项这块能力"。
   */
  note('待办：1. 改超时 2. 跑测试'),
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
    /*
     * 扩展事件的出身戳是它的 `extType`（`projectionKeyOf`），不是信封那个
     * `'extension'`——否则一份日志里所有能力块的注入在归因上就分不开了。
     */
    expect(sourceTypes(history)).toEqual([
      'system.prompt',
      'user.message',
      'assistant.message',
      'tool.result',
      NOTE,
      NOTE,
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

  it('replace 形态顶掉它覆盖的那段历史，系统提示词不受影响', () => {
    const history = deriveMessages(
      'sess-1',
      recorded([
        { type: 'system.prompt', text: '系统' },
        { type: 'user.message', text: '第一问' },
        { type: 'assistant.message', text: '第一答' },
        { type: 'user.message', text: '第二问' },
        digest('用户问了两件事，均已回答。', 4),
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
        digest('此前聊过一轮。', 3),
      ]),
    );

    expect(plain(history.messages)).toEqual([
      { role: 'system', content: [{ kind: 'text', text: '系统' }] },
      { role: 'user', content: [{ kind: 'text', text: '此前聊过一轮。' }] },
      { role: 'user', content: [{ kind: 'text', text: '新问题' }] },
    ]);
  });

  it('同一命名槽的新投影替换旧投影，不影响真实对话与其他消息', () => {
    const history = deriveMessages(
      'sess-1',
      recorded([
        { type: 'user.message', text: '第一问' },
        slot('旧快照'),
        { type: 'assistant.message', text: '第一答' },
        { type: 'user.message', text: '第二问' },
        slot('新快照'),
      ]),
    );

    expect(plain(history.messages)).toEqual([
      { role: 'user', content: [{ kind: 'text', text: '第一问' }] },
      { role: 'assistant', content: [{ kind: 'text', text: '第一答' }] },
      { role: 'user', content: [{ kind: 'text', text: '第二问' }] },
      { role: 'user', content: [{ kind: 'text', text: '新快照' }] },
    ]);
  });

  it('有请求受众时只使用本运行的同名快照，无受众消费者看不到任何受限槽', () => {
    const events = recorded([
      slot('运行一快照', 'test.context', 'run-1'),
      slot('运行二快照', 'test.context', 'run-2'),
    ]);

    expect(
      plain(deriveMessages('sess-1', events, { audience: { runId: 'run-1' } }).messages),
    ).toEqual([{ role: 'user', content: [{ kind: 'text', text: '运行一快照' }] }]);
    expect(
      plain(deriveMessages('sess-1', events, { audience: { runId: 'run-2' } }).messages),
    ).toEqual([{ role: 'user', content: [{ kind: 'text', text: '运行二快照' }] }]);
    expect(plain(deriveMessages('sess-1', events).messages)).toEqual([]);
  });

  it('受限替换只遮蔽匹配受众的历史与槽位，遮蔽边界也按同一受众计算', () => {
    const events = recorded([
      { type: 'user.message', text: '共享旧问题' },
      slot('运行一私有快照', 'test.context', 'run-1'),
      { type: 'assistant.message', text: '共享旧回答' },
      digest('运行一摘要', 3, 'run-1'),
    ]);

    expect(
      plain(deriveMessages('sess-1', events, { audience: { runId: 'run-1' } }).messages),
    ).toEqual([{ role: 'user', content: [{ kind: 'text', text: '运行一摘要' }] }]);
    expect(
      plain(deriveMessages('sess-1', events, { audience: { runId: 'run-2' } }).messages),
    ).toEqual([
      { role: 'user', content: [{ kind: 'text', text: '共享旧问题' }] },
      { role: 'assistant', content: [{ kind: 'text', text: '共享旧回答' }] },
    ]);
    expect(maskBoundaryOf(events, { runId: 'run-1' })).toBe(3);
    expect(maskBoundaryOf(events, { runId: 'run-2' })).toBe(0);
    expect(maskBoundaryOf(events)).toBe(0);
  });

  it('空内容清除自己的命名槽，不留下空消息，也不清除其他槽', () => {
    const history = deriveMessages(
      'sess-1',
      recorded([
        slot('待清除', 'test.first'),
        slot('应保留', 'test.second'),
        slot('', 'test.first'),
      ]),
    );

    expect(plain(history.messages)).toEqual([
      { role: 'user', content: [{ kind: 'text', text: '应保留' }] },
    ]);
  });

  it('压缩遮蔽旧槽后，同内容的新快照可以再次落入并保持确定性重放', () => {
    const events = recorded([
      { type: 'user.message', text: '旧问题' },
      slot('记忆快照'),
      { type: 'user.message', text: '新问题' },
      digest('此前已有上下文。', 2),
      slot('记忆快照'),
    ]);

    const first = deriveMessages('sess-1', events);
    const replayed = deriveMessages('sess-1', events);

    expect(plain(first.messages)).toEqual([
      { role: 'user', content: [{ kind: 'text', text: '此前已有上下文。' }] },
      { role: 'user', content: [{ kind: 'text', text: '新问题' }] },
      { role: 'user', content: [{ kind: 'text', text: '记忆快照' }] },
    ]);
    expect(plain(replayed.messages)).toEqual(plain(first.messages));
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

  it('工具事务中途记录的用户输入延后到全部工具结果之后', () => {
    const history = deriveMessages(
      'sess-1',
      recorded([
        {
          type: 'assistant.message',
          toolCalls: [
            { callId: 'c1', name: 'first' },
            { callId: 'c2', name: 'second' },
          ],
        },
        { type: 'user.message', text: '执行中补充的指令' },
        { type: 'tool.result', callId: 'c1', name: 'first', output: 'one' },
        { type: 'tool.result', callId: 'c2', name: 'second', output: 'two' },
      ]),
    );

    expect(plain(history.messages)).toEqual([
      {
        role: 'assistant',
        content: [
          { kind: 'tool_use', callId: 'c1', name: 'first' },
          { kind: 'tool_use', callId: 'c2', name: 'second' },
        ],
      },
      { role: 'tool', content: [{ kind: 'tool_result', callId: 'c1', output: 'one' }] },
      { role: 'tool', content: [{ kind: 'tool_result', callId: 'c2', output: 'two' }] },
      { role: 'user', content: [{ kind: 'text', text: '执行中补充的指令' }] },
    ]);
  });

  it.each([
    ['slot', slot('槽位补充')],
    ['replace', digest('摘要补充', 0)],
  ])('工具事务中途的 %s 用户投影同样延后', (_kind, injected) => {
    const history = deriveMessages(
      'sess-1',
      recorded([
        { type: 'assistant.message', toolCalls: [{ callId: 'c1', name: 'first' }] },
        injected,
        { type: 'tool.result', callId: 'c1', name: 'first', output: 'done' },
      ]),
    );

    const roles = history.messages.map((message) => message.role);
    const assistant = roles.indexOf('assistant');
    expect(roles[assistant + 1]).toBe('tool');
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
