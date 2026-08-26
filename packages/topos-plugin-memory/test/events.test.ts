/**
 * D3 的可机检契约：**投影不得凭空拼接**（`topos-pluggable-core`）。
 *
 * core 不解释外置能力块的投影规则，也就机检不了它们——这条纪律只能由本包自己守。
 * 判据不自己写一份，用 core 转出的 `fabricatedStrings`（`@topos/core/extension`）：
 * 各抄一遍的下场是慢慢分叉，而分叉之后"大家守的是同一条纪律"就不再成立。
 *
 * 另外两条同样只有本包守得住：
 *
 *  - **规则真的被注册了**。签名那道闸挡的是"注册了却没有投影器"，挡不住"压根没注册"
 *    ——后者的现象是这种事件安静地不进模型历史，一条断言都不会红。
 *  - **投影器是纯函数**：同一个事件投两次逐字相同。掺进外部状态之后重放不再可复现。
 */
import { describe, expect, it } from 'vitest';

import '@/index';
import {
  MEMORY_CONTEXT_EVENT,
  MEMORY_CONTEXT_SLOT,
  MEMORY_INJECTED_EVENT,
  memoryContextEvent,
  memoryInjectedEvent,
  projectMemoryContext,
  projectMemoryInjected,
} from '@/events';
import { memoryInjectionHeader, memoryLineOf } from '@/inject';
import type { MemoryInjectedEvent } from '@core/session/types';
import {
  fabricatedStrings,
  modelVisibleProjectorOf,
  projectionKeyOf,
  registerModelVisibleEvent,
} from '@core/session/model-visible';
import type { ExtensionEvent } from '@core/session/types';

/** 一条**真实形状**的样本：正文含包裹说明与记忆行，与产线上跑出来的一模一样。 */
const SAMPLE: MemoryInjectedEvent = memoryInjectedEvent({
  scope: 'workspace',
  text: [
    memoryInjectionHeader('workspace'),
    memoryLineOf({ id: 'mem-1', scope: 'workspace', text: '数据库禁止外键' }),
  ].join('\n'),
  source: 'memory/facts.jsonl',
});

describe('记忆注入的投影规则', () => {
  it('引本包就等于装上了：投影键上取得到规则', () => {
    expect(projectionKeyOf(SAMPLE)).toBe(MEMORY_INJECTED_EVENT);
    expect(modelVisibleProjectorOf(MEMORY_INJECTED_EVENT)).toBeTypeOf('function');
  });

  it('投影产物里一个字符串都不是投影时造出来的（D3）', () => {
    expect(fabricatedStrings(SAMPLE, projectMemoryInjected(SAMPLE))).toEqual([]);
  });

  it('包裹说明来自事件正文而不是投影：把它从事件里拿掉，投影就再也拿不出它', () => {
    const stripped = memoryInjectedEvent({ scope: 'workspace', text: '只有记忆本身' });
    const projected = projectMemoryInjected(stripped);
    const texts = projected.content.flatMap((block) => (block.kind === 'text' ? [block.text] : []));

    expect(texts).toEqual(['只有记忆本身']);
    expect(texts[0]).not.toContain(memoryInjectionHeader('workspace'));
  });

  it('纯函数：同一个事件投两次逐字相同', () => {
    expect(projectMemoryInjected(SAMPLE)).toEqual(projectMemoryInjected(SAMPLE));
  });

  it('这条契约真的咬得住：一个在投影时拼包裹文本的规则当场被逮到', () => {
    const key = 'topos-test.memory-fabricator';
    const off = registerModelVisibleEvent<ExtensionEvent>(key, (event) => ({
      kind: 'message',
      role: 'user',
      content: [{ kind: 'text', text: `你此前记下的事实：${String(event.payload.text)}` }],
    }));
    try {
      const event: ExtensionEvent = { type: 'extension', extType: key, payload: { text: '原文' } };
      const projector = modelVisibleProjectorOf(key);

      expect(projector === undefined ? [] : fabricatedStrings(event, projector(event))).toEqual([
        '你此前记下的事实：原文',
      ]);
    } finally {
      off();
    }
  });
});

describe('记忆上下文快照的投影规则', () => {
  const context = memoryContextEvent({
    text: '本轮记忆快照',
    query: '本轮意图',
    runId: 'run-1',
    turnId: 'turn-1',
    records: [
      {
        id: 'memory-1',
        revision: 2,
        scope: 'workspace',
        recall: 'relevant',
        source: 'model',
        reasons: ['lexical'],
      },
    ],
    budget: { limitTokens: 1024, usedTokens: 12, truncated: false },
    fallback: [],
  });

  it('使用扩展事件信封记录精确正文与检索证据', () => {
    expect(context.extType).toBe(MEMORY_CONTEXT_EVENT);
    expect(context.payload.text).toBe('本轮记忆快照');
    expect(context.payload.records[0]?.revision).toBe(2);
  });

  it('投影到固定命名槽且只搬运事件正文', () => {
    expect(projectMemoryContext(context)).toEqual({
      kind: 'slot',
      slot: MEMORY_CONTEXT_SLOT,
      role: 'user',
      audience: { runId: 'run-1' },
      content: [{ kind: 'text', text: '本轮记忆快照' }],
    });
    expect(fabricatedStrings(context, projectMemoryContext(context))).toEqual([]);
  });

  it('空快照清除命名槽，不制造空消息', () => {
    const empty = memoryContextEvent({ ...context.payload, text: '', records: [] });

    expect(projectMemoryContext(empty)).toEqual({
      kind: 'slot',
      slot: MEMORY_CONTEXT_SLOT,
      role: 'user',
      audience: { runId: 'run-1' },
      content: [],
    });
  });

  it('引本包即登记新旧两种投影，旧日志仍走原追加语义', () => {
    expect(modelVisibleProjectorOf(MEMORY_CONTEXT_EVENT)).toBeTypeOf('function');
    expect(projectMemoryInjected(SAMPLE).kind).toBe('message');
  });
});
