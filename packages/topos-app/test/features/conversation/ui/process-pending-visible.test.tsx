/**
 * **收起一张过程卡片，不许把等着人点的东西一起藏掉。**
 *
 * 请求卡片（权限审批、向用户提问）是挂在工具行下面的 `children`。它们此前和详情
 * 一起放在折叠区里——卡片一收起，**用户就点不到那个按钮了**，而界面上只剩一个
 * 收起的标题，没有任何东西说得出"这里有件事等着你"。
 *
 * 「有未决请求时工具行必然未 frozen 因而展开」挡不住这条：用户**手动收起**之后，
 * 折叠状态就归他管了（`picked` 一旦有值就不再跟随运行状态），后来的请求照样被藏。
 *
 * 详情该藏就藏——那是给人看的记录；等人操作的东西不是。
 */
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { ProcessCard } from '@/features/conversation/ui/transcript/ProcessCard.js';

afterEach(() => {
  cleanup();
});

const TOOL: GuiRow = {
  id: 'call-1',
  kind: 'tool',
  callId: 'call-1',
  name: 'Bash',
  frozen: false,
  seq: 1,
  preview: '跑一条命令',
  status: 'running',
};

describe('收起过程卡片', () => {
  it('详情藏起来了——那是记录，收起来正是收起的意思', async () => {
    const user = userEvent.setup();
    render(<ProcessCard row={TOOL} />);

    await user.click(screen.getByRole('button', { expanded: true }));

    expect(document.querySelector('[data-process-content]')).toBeNull();
  });

  it('**等人操作的请求还在**——藏掉它等于让用户点不到那个按钮', async () => {
    const user = userEvent.setup();
    render(
      <ProcessCard row={TOOL}>
        <div data-request="req-1" />
      </ProcessCard>,
    );

    await user.click(screen.getByRole('button', { expanded: true }));

    expect(document.querySelector('[data-request="req-1"]')).not.toBeNull();
  });

  it('展开时请求也在，且只有一份——不能两处各画一次', () => {
    render(
      <ProcessCard row={TOOL}>
        <div data-request="req-1" />
      </ProcessCard>,
    );

    expect(document.querySelectorAll('[data-request="req-1"]')).toHaveLength(1);
  });
});
