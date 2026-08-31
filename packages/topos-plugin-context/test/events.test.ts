/**
 * D3 的可机检契约：**投影不得凭空拼接**（`topos-pluggable-core`）。
 *
 * 判据用 core 转出的 `fabricatedStrings`，不自己抄一份——各抄一遍的下场是慢慢分叉。
 *
 * 本包只有**一条**模型可见事件（`compaction.summary`）。另外两条（`compaction.started`
 * / `compaction.finished`）是锁，**记账事实，不该有投影规则**：日志里有、模型看不到是
 * 允许的方向。下面第二条用例把这件事钉住——给它们补投影规则，等于让模型读到自己的锁。
 */
import { describe, expect, it } from 'vitest';

import { activateKernelPluginDefinition, createKernelPluginRegistry } from '@topos/core';
import { CONTEXT_BUILTIN_PLUGIN } from '@/builtin-plugin';

await activateKernelPluginDefinition(createKernelPluginRegistry(), CONTEXT_BUILTIN_PLUGIN, {
  provenance: 'builtin',
});
import { COMPACTION_SUMMARY_EVENT, projectCompactionSummary } from '@/events';
import { COMPACTION_SUMMARY_PREFIX } from '@/compact';
import type { CompactionSummaryEvent, ExtensionEvent } from '@core/session/types';
import {
  fabricatedStrings,
  modelVisibleProjectorOf,
  projectionKeyOf,
  registerModelVisibleEvent,
} from '@core/session/model-visible';

/** 一条**真实形状**的样本：正文含说明性前缀，与 `compactSession` 落盘的那条一样。 */
const SAMPLE: CompactionSummaryEvent = {
  type: 'compaction.summary',
  summary: `${COMPACTION_SUMMARY_PREFIX}前面聊了构建与超时。`,
  replacesThroughSeq: 12,
  audience: { runId: 'run-a' },
};

describe('压缩摘要的投影规则', () => {
  it('引本包就等于装上了：投影键上取得到规则', () => {
    expect(projectionKeyOf(SAMPLE)).toBe(COMPACTION_SUMMARY_EVENT);
    expect(modelVisibleProjectorOf(COMPACTION_SUMMARY_EVENT)).toBeTypeOf('function');
  });

  it('两条锁事件没有投影规则——它们是记账事实，模型不该看到自己的锁', () => {
    expect(modelVisibleProjectorOf('compaction.started')).toBeUndefined();
    expect(modelVisibleProjectorOf('compaction.finished')).toBeUndefined();
  });

  it('投影产物里一个字符串都不是投影时造出来的（D3）', () => {
    expect(fabricatedStrings(SAMPLE, projectCompactionSummary(SAMPLE))).toEqual([]);
  });

  it('说明性前缀来自事件正文而不是投影：事件里没有它，投影就拿不出它', () => {
    const bare: CompactionSummaryEvent = {
      type: 'compaction.summary',
      summary: '只有摘要本身',
      replacesThroughSeq: 3,
    };
    const texts = projectCompactionSummary(bare).content.flatMap((block) =>
      block.kind === 'text' ? [block.text] : [],
    );

    expect(texts).toEqual(['只有摘要本身']);
    expect(texts[0]).not.toContain(COMPACTION_SUMMARY_PREFIX);
  });

  it('它是 `replace` 而不是追加，且遮蔽到事件里那个序号——core 据此算遮蔽边界', () => {
    const projection = projectCompactionSummary(SAMPLE);

    expect(projection.kind).toBe('replace');
    expect(projection.kind === 'replace' ? projection.replacesThroughSeq : -1).toBe(12);
    expect(projection.kind === 'replace' ? projection.audience : undefined).toEqual({
      runId: 'run-a',
    });
  });

  it('纯函数：同一个事件投两次逐字相同', () => {
    expect(projectCompactionSummary(SAMPLE)).toEqual(projectCompactionSummary(SAMPLE));
  });

  it('这条契约真的咬得住：一个在投影时拼说明前缀的规则当场被逮到', () => {
    const key = 'topos-test.compaction-fabricator';
    const off = registerModelVisibleEvent<ExtensionEvent>(key, (event) => ({
      kind: 'message',
      role: 'user',
      content: [{ kind: 'text', text: `[以下是此前对话的摘要]${String(event.payload.summary)}` }],
    }));
    try {
      const event: ExtensionEvent = {
        type: 'extension',
        extType: key,
        payload: { summary: '正文' },
      };
      const projector = modelVisibleProjectorOf(key);

      expect(projector === undefined ? [] : fabricatedStrings(event, projector(event))).toEqual([
        '[以下是此前对话的摘要]正文',
      ]);
    } finally {
      off();
    }
  });
});
