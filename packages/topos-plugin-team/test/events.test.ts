/**
 * 成员唤醒事件：D3 的可机检契约（**投影不得凭空拼接**）与「封存即判定」。
 *
 * 硬切 C6-1 起唤醒事件是本插件命名空间下的扩展事件，模型投影在**写入时内联封存**：进模型上下文
 * 的全文（含那句「结论不在这条通知里——用 blackboard_read 按 topic=… 去黑板取」）写在事件里，
 * 投影只搬运它。判据不自己写一份，用 core 转出的 `fabricatedStrings`。
 */
import { describe, expect, it } from 'vitest';

import { fabricatedStrings } from '@core/session/model-visible';
import { parsePluginEventType } from '@topos/plugin-contract';

import {
  MEMBER_WAKEUP_EVENT,
  memberWakeupEventOf,
  memberWakeupReplayEntry,
  type MemberWakeupEvent,
} from '@/events';
import { memberWakeupEvent } from '@/member-claim';

/** 一条**真实形状**的样本：正文由 `memberWakeupEvent` 产出，与产线一模一样。 */
const SAMPLE: MemberWakeupEvent = memberWakeupEvent({
  workId: 'w1',
  member: '撰稿',
  status: 'completed',
});

function sealedTextsOf(event: MemberWakeupEvent): readonly string[] {
  const projection = event.modelProjection;
  if (projection?.kind !== 'operation' || projection.operation.kind !== 'message') {
    return [];
  }
  return projection.operation.content.flatMap((block) =>
    block.kind === 'text' ? [block.text] : [],
  );
}

describe('成员唤醒 · 命名空间扩展事件', () => {
  it('类型在本插件命名空间里，载荷带成员、工作项与终态', () => {
    expect(SAMPLE.type).toBe('extension');
    expect(SAMPLE.extType).toBe(MEMBER_WAKEUP_EVENT);
    expect(parsePluginEventType(SAMPLE.extType)?.local).toBe('member-wakeup');
    expect(SAMPLE.payload).toMatchObject({ member: '撰稿', workItemId: 'w1', status: 'completed' });
  });

  it('写入时封存模型投影，且投影只搬运 text 一个字段（D3）', () => {
    expect(SAMPLE.modelProjection).toEqual({
      version: 1,
      kind: 'operation',
      operation: {
        kind: 'message',
        role: 'user',
        content: [{ kind: 'text', text: SAMPLE.payload.text }],
      },
    });
    const projection = SAMPLE.modelProjection;
    if (projection?.kind !== 'operation') {
      throw new Error('没有封存投影');
    }
    expect(fabricatedStrings(SAMPLE.payload, projection.operation)).toEqual([]);
  });

  it('「去黑板取」那句包裹说明写在事件里：换掉正文，封存投影就再也拿不出它', () => {
    const stripped = memberWakeupEventOf({ ...SAMPLE.payload, text: '只有一句通知' });

    expect(SAMPLE.payload.text).toContain('blackboard_read');
    expect(sealedTextsOf(stripped)).toEqual(['只有一句通知']);
  });

  it('转录里不出卡：唤醒是给团长的信号', () => {
    expect(SAMPLE.uiPresentation).toEqual({ version: 1, kind: 'none' });
  });

  it('观察面产通用 presented 条目，逐项搬运、不从正文猜成员或工作项', () => {
    const failed = memberWakeupEventOf({
      text: '成员已失败，结论仍在黑板。',
      member: '审阅',
      workItemId: 'work-9',
      status: 'failed',
    });

    expect(memberWakeupReplayEntry(failed)).toEqual({
      kind: 'presented',
      eventType: 'extension',
      extType: MEMBER_WAKEUP_EVENT,
      owner: '',
      display: {
        title: '未完成',
        tag: '协作通知',
        summary: '成员已失败，结论仍在黑板。',
        blocks: [{ kind: 'text', text: '成员已失败，结论仍在黑板。', format: 'plain' }],
      },
    });
  });
});
