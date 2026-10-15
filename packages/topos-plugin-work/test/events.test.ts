/**
 * 注入事件的可机检契约（硬切 C4）：它是一条**插件命名空间下的扩展事件**，进模型靠写入时
 * 内联封存的投影，不靠在线投影器。
 *
 * 本文件钉住四件事：
 *
 *  - **投影不得凭空拼接**（D3）：封存的投影只搬运载荷里那段正文，一个字都不拼——判据用
 *    core 转出的 `fabricatedStrings`，不自己写一份；
 *  - **owner 不在也进模型**：全程不登记任何投影器，`deriveMessages` 照样把它放进模型历史，
 *    且与封存当时逐字相同（「模型可见即已记录」由事件自己的字节回答）；
 *  - **转录里不出卡**：展示封存为 `none`，回放转录不多出任何一帧；
 *  - **观察面是通用的 `presented`**：诊断页与轨迹页取同一份描述。
 */
import { describe, expect, it } from 'vitest';

import { fabricatedStrings, modelVisibleProjectorOf } from '@core/session/model-visible';
import { deriveMessages } from '@core/session/derive';
import { replayEvents } from '@core/session/replay';
import type { SessionEvent } from '@core/session/types';
import type { StoredRecord } from '@core/store/types';
import { isPluginEventType } from '@core/protocol/plugin-event';

import {
  WORK_INJECTED_EVENT,
  workInjectedEvent,
  workInjectedReplayEntry,
  workInjectedTextOf,
} from '@/events';
import { buildWorkView } from '@/view';
import type { WorkItem } from '@/types';

const ITEM: WorkItem = {
  id: 'w1',
  title: '把校验器修好',
  status: 'in_progress',
  scope: 'session',
  assignee: { kind: 'self' },
  origin: { kind: 'model' },
};

/** 一条**真实形状**的样本：正文由 `buildWorkView` 产出，与产线上跑出来的一模一样。 */
const SAMPLE = workInjectedEvent({ text: buildWorkView([ITEM]).text, workIds: ['w1'] });

function recordsOf(events: readonly SessionEvent[]): readonly StoredRecord<SessionEvent>[] {
  return events.map((value, index) => ({ seq: index + 1, value }));
}

function textsOf(events: readonly SessionEvent[]): readonly string[] {
  return deriveMessages('s1', recordsOf(events)).messages.flatMap((message) =>
    message.content.flatMap((block) => (block.kind === 'text' ? [block.text] : [])),
  );
}

describe('工作项注入事件', () => {
  it('类型落在本插件的命名空间里，内核没有为它登记任何投影器', () => {
    expect(SAMPLE.type).toBe('extension');
    expect(SAMPLE.extType).toBe(WORK_INJECTED_EVENT);
    expect(isPluginEventType(SAMPLE.extType)).toBe(true);
    expect(modelVisibleProjectorOf(WORK_INJECTED_EVENT)).toBeUndefined();
  });

  it('owner 不在场，注入照样按封存的那一份进模型，且逐字等于载荷正文', () => {
    expect(textsOf([SAMPLE])).toEqual([SAMPLE.payload.text]);
  });

  it('封存的投影一个字符串都不是凭空造出来的（D3）', () => {
    if (SAMPLE.modelProjection?.kind !== 'operation') {
      throw new Error('注入事件必须内联封存模型投影');
    }
    expect(fabricatedStrings(SAMPLE, SAMPLE.modelProjection.operation as never)).toEqual([]);
  });

  /** **包裹说明（「当前工作项（已裁剪：…）」那一段）来自事件正文，不是投影时拼的。** */
  it('把正文换掉，模型就只看得到换掉之后那一段', () => {
    const stripped = workInjectedEvent({ text: '只有清单本身' });

    expect(textsOf([stripped])).toEqual(['只有清单本身']);
  });

  it('转录回放不为注入出任何一帧——它是给模型看的上下文，不是对话里发生的事', () => {
    const events = replayEvents(recordsOf([SAMPLE]));

    expect(
      events.filter(
        (event) => event.type === '$unknown' && event.unknownType === WORK_INJECTED_EVENT,
      ),
    ).toEqual([]);
  });

  it('读得回自己写下的正文；别的扩展事件与原生事件一律读不出', () => {
    expect(workInjectedTextOf(SAMPLE)).toBe(SAMPLE.payload.text);
    expect(
      workInjectedTextOf({
        type: 'extension',
        extType: 'plugin.p_eA.injected',
        payload: { text: '别人的' },
      } as never),
    ).toBeUndefined();
    expect(workInjectedTextOf({ type: 'user.message', text: 'x' } as never)).toBeUndefined();
  });

  it('观察回放是通用的 presented：标签「任务清单」、说明为正文首行与项数、正文完整', () => {
    expect(workInjectedReplayEntry(SAMPLE)).toEqual({
      kind: 'presented',
      eventType: 'extension',
      extType: WORK_INJECTED_EVENT,
      owner: '',
      display: {
        title: SAMPLE.payload.text.split('\n')[0],
        tag: '任务清单',
        state: '1 项',
        blocks: [{ kind: 'text', text: SAMPLE.payload.text, format: 'plain' }],
      },
    });
  });
});
