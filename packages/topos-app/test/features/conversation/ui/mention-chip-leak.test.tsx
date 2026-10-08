/**
 * **工作项标题里的引用不许以内部文法示人。**
 *
 * 用户实测截图：活动卡片的标题是一串裸的内部引用语法。工作项的标题来自
 * 用户那句话，而那句话里本来就可能挂着专家、文件等引用——
 * `rules/user-facing-copy.md` 禁令一：内部标识不许当名词抛给用户。
 *
 * ## 判据为什么是"整棵树里找不到那个记号"
 *
 * 逐个组件断言"这里用了 `MentionText`"只钉得住今天这几处；而这类泄漏的成因是
 * **新增一个渲染点时忘了走那两件工具**（全仓 47 处用了它们，活动区那一族一处都没有，
 * 这次要补的正是那一族）。
 *
 * 所以判据落在**结果**上：渲染出来的 DOM 里，任何文本节点与任何属性都不许出现
 * `@expert{` 这种记号。将来谁新加一处渲染点忘了收，这条照样红。
 *
 * **属性也要扫**：`title` 与 `aria-label` 是只吃字符串的口子，画不出芯片；
 * 它们此前正是漏得最多的地方（任务清单卡的可见文本早就走芯片了，那两个口子却抄的原文）。
 */
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import type { TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';
import { ActiveDock } from '@/features/conversation/ui/activity/ActiveDock.js';
import { TeamTaskChip } from '@/features/conversation/ui/activity/TeamTaskChip.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import type { ServerFrame } from '@topos/core/protocol';
import { unknownAgentEvent } from '@topos/core/protocol';
import { WORK_DELTA_EVENT } from '@topos/plugin-work/wire';

afterEach(cleanup);

const IDLE = { sessionId: 's', workspaceId: 'w', phase: 'idle', pendingRequests: [] } as never;
/** 用户引用专家之后派出去的工作项，标题里带着那个记号。 */
const TITLE = '@expert{writer} 做个上海城市历史和旅游的 ppt';

function frame(seq: number, event: object): ServerFrame {
  return { v: 2, runId: 'r1', seq, ts: seq, kind: 'event', event } as never;
}

function dispatched(): TranscriptState {
  return applyFrame(
    emptyTranscript(),
    frame(
      1,
      unknownAgentEvent(WORK_DELTA_EVENT, {
        type: WORK_DELTA_EVENT,
        added: [
          { id: 'w1', title: TITLE, status: 'in_progress', scope: 'session', assignee: 'self' },
        ],
      }),
    ),
  );
}

/**
 * 用户**读得到**的每一处：看得见的字，加上那几个只吃字符串的口子。
 *
 * **`data-*` 不在里面**，那是机检把手：不上屏、读屏也不念，而好几处正指着原文
 * （`data-preview` 存的就是那一份），把它们算进来等于要求把把手也翻译一遍。
 */
const SPOKEN_ATTRIBUTES = ['title', 'aria-label', 'alt', 'placeholder'] as const;

/**
 * **扫的是 `document.body`，不是 render 返回的那棵子树。**
 *
 * antd 的 Tooltip / Modal 一律挂在 body 的 portal 上，`container` 子树里根本没有它们
 * ——而本次改的正好有一个 `Tooltip title=`（独立评审点名：那一处此前零覆盖）。
 */
function everythingIn(root: ParentNode): string {
  const parts: string[] = [root.textContent ?? ''];
  for (const node of root.querySelectorAll('*')) {
    for (const name of SPOKEN_ATTRIBUTES) {
      const value = node.getAttribute(name);
      if (value !== null) {
        parts.push(value);
      }
    }
  }
  return parts.join('\n');
}

describe('工作项标题里的引用', () => {
  it('任务清单卡上不出现内部文法，标题本身还在', () => {
    const { container } = render(<TranscriptPane transcript={dispatched()} session={IDLE} />);

    expect(everythingIn(document.body)).not.toContain('@expert{');
    expect(container.textContent ?? '').toContain('做个上海城市历史和旅游的 ppt');
  });

  /**
   * **正向断言不能少。** 只断"不含内部文法"的话，一个什么都没渲染出来的空 DOM 照样绿
   * ——变异检验实测过：把活动坞那一行退回裸标题，用例一条都不红。
   */
  it('活动卡片上不出现内部文法，而标题确实画出来了', () => {
    const { container } = render(
      <ActiveDock rows={dispatched().rows} board={{ topics: [], entries: [], cursor: {} }} />,
    );
    // 面板缺省收着，只摆一枚计数徽章——**不点开就什么都没渲染**，那正是上一版假绿的成因。
    fireEvent.click(container.querySelector('[data-active-dock-badge]') as Element);

    expect(container.textContent ?? '').toContain('做个上海城市历史和旅游的 ppt');
    expect(everythingIn(document.body)).not.toContain('@expert{');
  });

  /**
   * 工作项芯片单独测一次：它出现在团队那一屏（名册、依赖图、详情），而那一屏要凑齐
   * 一整套团队数据才画得出来——**组件级这一条更直接，也更钉得住**。
   */
  it('工作项芯片上不出现内部文法，短号与标题都在', () => {
    const { container } = render(
      <TeamTaskChip code="t1" title={TITLE} tone="blue" phase="active" layout="block" />,
    );

    expect(container.textContent ?? '').toContain('t1');
    expect(container.textContent ?? '').toContain('做个上海城市历史和旅游的 ppt');
    expect(everythingIn(container)).not.toContain('@expert{');
  });

  /**
   * **对照组：芯片真的画出来了。**
   *
   * 判据查的是芯片节点本身，不是"文本里有没有那个名字"——引用的 `label === id` 时，
   * `mentionPlainText` 的输出同样含那个串。
   * 只断名字的话，**把任意一处 `MentionText` 换成 `mentionPlainText` 用例全绿**
   * （独立评审实测，而那正是本次在 `TeamDag` 上真实犯过的错）。
   */
  it('引用画成了芯片，不是降级成纯文本', () => {
    const { container } = render(<TranscriptPane transcript={dispatched()} session={IDLE} />);
    const chip = container.querySelector('[data-mention-kind="expert"]');

    expect(chip).not.toBeNull();
    expect(chip?.getAttribute('data-mention-id')).toBe('writer');
  });
});
