/**
 * D3 的可机检契约：**投影不得凭空拼接**（`topos-pluggable-core`）。
 *
 * core 不解释外置能力块的投影规则，也就机检不了它们——这条纪律只能由本包自己守。
 * 判据不自己写一份，用 core 转出的 `fabricatedStrings`（`@topos/core/extension`）。
 *
 * 这一条在唤醒事件上尤其要紧：正文里那句「结论不在这条通知里——用 blackboard_read
 * 按 topic=… 去黑板取」是**模型看得见的内容**，它必须写在事件里。在投影时拼上去的话，
 * 它就是一段模型可见却未被记录的内容，重放时一个字都还原不出来。
 */
import { beforeEach, afterEach, describe, expect, it } from 'vitest';
import { activateKernelPluginDefinition, createKernelPluginRegistry } from '@topos/core';
import { TEAM_BUILTIN_PLUGIN } from '@/node/builtin-plugin';

import {
  fabricatedStrings,
  modelVisibleProjectorOf,
  projectionKeyOf,
} from '@core/session/model-visible';
import { isModelVisible } from '@core/session/types';
import type { MemberWakeupEvent } from '@core/session/types';

let registry = createKernelPluginRegistry();
beforeEach(async () => {
  registry = createKernelPluginRegistry();
  await activateKernelPluginDefinition(registry, TEAM_BUILTIN_PLUGIN, { provenance: 'builtin' });
});
afterEach(() => registry.dispose());
import { MEMBER_WAKEUP_EVENT, projectMemberWakeup } from '@/events';
import { memberWakeupEvent } from '@/member-claim';

/** 一条**真实形状**的样本：正文由 `memberWakeupEvent` 产出，与产线一模一样。 */
const SAMPLE: MemberWakeupEvent = memberWakeupEvent({
  workId: 'w1',
  member: '撰稿',
  status: 'completed',
});

describe('成员唤醒的投影规则', () => {
  it('显式激活后投影键上取得到规则', () => {
    expect(projectionKeyOf(SAMPLE)).toBe(MEMBER_WAKEUP_EVENT);
    expect(modelVisibleProjectorOf(MEMBER_WAKEUP_EVENT)).toBeTypeOf('function');
    expect(isModelVisible(SAMPLE)).toBe(true);
  });

  it('投影产物里一个字符串都不是投影时造出来的（D3）', () => {
    expect(fabricatedStrings(SAMPLE, projectMemberWakeup(SAMPLE))).toEqual([]);
  });

  it('「去黑板取」那句包裹说明写在事件里：换掉正文，投影就再也拿不出它', () => {
    const stripped: MemberWakeupEvent = { ...SAMPLE, text: '只有一句通知' };
    const texts = projectMemberWakeup(stripped).content.flatMap((block) =>
      block.kind === 'text' ? [block.text] : [],
    );

    expect(SAMPLE.text).toContain('blackboard_read');
    expect(texts).toEqual(['只有一句通知']);
  });

  it('纯函数：同一个事件投两次逐字相同', () => {
    expect(projectMemberWakeup(SAMPLE)).toEqual(projectMemberWakeup(SAMPLE));
  });
});
