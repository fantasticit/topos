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
 *  - **投影器是纯函数**：同一个事件投两次逐字相同。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  fabricatedStrings,
  modelVisibleProjectorOf,
  projectionKeyOf,
  registerModelVisibleEvent,
} from '@core/session/model-visible';
import type { WorkInjectedEvent } from '@core/session/types';

import { WORK_INJECTED_EVENT, projectWorkInjected, workInjectedReplayEntry } from '@/events';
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
const SAMPLE: WorkInjectedEvent = {
  type: 'work.injected',
  text: buildWorkView([ITEM]).text,
  workIds: ['w1'],
};

let unregister: (() => void) | undefined;

beforeAll(() => {
  unregister = registerModelVisibleEvent(WORK_INJECTED_EVENT, projectWorkInjected);
});

afterAll(() => unregister?.());

describe('工作项注入的投影规则', () => {
  it('观察回放由 Work owner 搬运完整正文与工作项标识', () => {
    expect(workInjectedReplayEntry(SAMPLE)).toEqual({
      kind: 'work',
      text: SAMPLE.text,
      workIds: ['w1'],
    });
  });

  it('标准激活所登记的投影键上取得到规则', () => {
    expect(projectionKeyOf(SAMPLE)).toBe(WORK_INJECTED_EVENT);
    expect(modelVisibleProjectorOf(WORK_INJECTED_EVENT)).toBeTypeOf('function');
  });

  it('投影产物里一个字符串都不是投影时造出来的（D3）', () => {
    expect(fabricatedStrings(SAMPLE, projectWorkInjected(SAMPLE))).toEqual([]);
  });

  /**
   * **包裹说明（「当前工作项（已裁剪：…）」那一段）来自事件正文，不是投影时拼的。**
   *
   * 它是模型看得见的内容，因此必须写在事件里——在投影时拼上去的那一段就是
   * 「模型可见却未被记录」，重放时一个字都还原不出来。
   */
  it('把正文换掉，投影就只搬得出换掉之后那一段', () => {
    const stripped: WorkInjectedEvent = { type: 'work.injected', text: '只有清单本身' };
    const texts = projectWorkInjected(stripped).content.flatMap((block) =>
      block.kind === 'text' ? [block.text] : [],
    );

    expect(texts).toEqual(['只有清单本身']);
    expect(texts[0]).not.toContain('当前工作项');
  });

  it('纯函数：同一个事件投两次逐字相同', () => {
    expect(projectWorkInjected(SAMPLE)).toEqual(projectWorkInjected(SAMPLE));
  });
});
