/**
 * D3 的可机检契约：**投影不得凭空拼接**（`topos-pluggable-core`），在内联判定下的形态。
 *
 * 硬切之后本包不再登记在线投影器：摘要事件写入那一刻就封存了一条 `replace` 模型判定，
 * 平台派生历史只搬运它。于是「模型看到的每个字都已记录」变成了一条可直接比对的事实——
 * 派生出来的文本与事件里封存的文本逐字相同，而说明性前缀只可能来自事件本身。
 *
 * 另外两条（开始 / 结束标记）是锁，**记账事实**：封存的模型判定是 `none`，模型永远读不到
 * 自己的锁。
 */
import { describe, expect, it } from 'vitest';

import {
  COMPACTION_SUMMARY_EVENT,
  compactionFinishedEvent,
  compactionStartedEvent,
  compactionSummaryEvent,
  compactionSummaryOf,
} from '@/events';
import { COMPACTION_SUMMARY_PREFIX } from '@/compact';
import { deriveMessages, maskBoundaryOf } from '@core/session/derive';
import { modelVisibleProjectorOf } from '@core/session/model-visible';
import type { SessionEvent } from '@core/session/types';
import { pluginEventType, parsePluginEventType } from '@topos/plugin-node-api';

/** 一条**真实形状**的样本：正文含说明性前缀，与 `compactSession` 落盘的那条一样。 */
const SAMPLE = compactionSummaryEvent({
  text: `${COMPACTION_SUMMARY_PREFIX}前面聊了构建与超时。`,
  replacesThroughSeq: 2,
  audience: { runId: 'run-a' },
});

function textsOf(events: readonly SessionEvent[], audience?: Readonly<Record<string, string>>) {
  const records = events.map((value, offset) => ({ seq: offset + 1, value }));
  return deriveMessages('sess-1', records, audience === undefined ? {} : { audience })
    .messages.flatMap((message) => message.content)
    .flatMap((block) => (block.kind === 'text' ? [block.text] : []));
}

describe('压缩摘要的内联模型判定', () => {
  it('事件类型由插件命名空间生成，owner 能从类型反解', () => {
    expect(COMPACTION_SUMMARY_EVENT).toBe(
      pluginEventType('@topos/plugin-context', 'compaction-summary'),
    );
    expect(parsePluginEventType(COMPACTION_SUMMARY_EVENT)?.pluginId).toBe('@topos/plugin-context');
  });

  it('不登记在线投影器：模型可见性只来自事件里封存的判定', () => {
    expect(modelVisibleProjectorOf(COMPACTION_SUMMARY_EVENT)).toBeUndefined();
  });

  it('派生出的文本与封存的文本逐字相同（D3）', () => {
    const texts = textsOf(
      [{ type: 'user.message', text: '一' }, { type: 'user.message', text: '二' }, SAMPLE],
      { runId: 'run-a' },
    );

    expect(texts).toEqual([compactionSummaryOf(SAMPLE)?.text]);
  });

  it('说明性前缀来自事件正文而不是投影：事件里没有它，派生就拿不出它', () => {
    const bare = compactionSummaryEvent({ text: '只有摘要本身', replacesThroughSeq: 1 });
    const texts = textsOf([{ type: 'user.message', text: '一' }, bare]);

    expect(texts).toEqual(['只有摘要本身']);
    expect(texts[0]).not.toContain(COMPACTION_SUMMARY_PREFIX);
  });

  it('它是 `replace` 而不是追加：平台据此算遮蔽边界，受众限制原样生效', () => {
    const records = [
      { type: 'user.message', text: '一' },
      { type: 'user.message', text: '二' },
      SAMPLE,
    ].map((value, offset) => ({ seq: offset + 1, value: value as SessionEvent }));

    expect(maskBoundaryOf(records, { runId: 'run-a' })).toBe(2);
    expect(maskBoundaryOf(records, { runId: 'run-b' })).toBe(0);
  });

  it('载荷里不再抄一份边界：派生会话只重绑通用 replace，不会留下指向父会话的序号', () => {
    expect(SAMPLE.type === 'extension' ? SAMPLE.payload : undefined).toEqual({});
  });

  it('两条锁事件封存 `none`——它们是记账事实，模型不该看到自己的锁', () => {
    const started = compactionStartedEvent({
      compactionId: 'cmp-1',
      lifecycleId: 'life-1',
      candidateSeq: 1,
      throughSeq: 1,
      instruction: '整理历史',
    });
    const finished = compactionFinishedEvent({ compactionId: 'cmp-1', outcome: 'completed' });

    expect(textsOf([started, finished])).toEqual([]);
    for (const event of [started, finished]) {
      expect(event.type === 'extension' ? event.modelProjection : undefined).toEqual({
        version: 1,
        kind: 'none',
      });
    }
  });

  it('三条都不在转录里出卡片：展示判定封存为 `none`', () => {
    expect(SAMPLE.type === 'extension' ? SAMPLE.uiPresentation : undefined).toEqual({
      version: 1,
      kind: 'none',
    });
  });
});
