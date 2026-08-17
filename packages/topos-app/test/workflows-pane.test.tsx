/**
 * **工作流也是工作区资料的一部分，界面上要看得见。**
 *
 * 宿主一直有 `workflow.list`/`workflow.read`，而界面**一次都没调过**：用户在工作区里
 * 放了流程模板，在 app 里遍寻不着，只能去命令行或文件管理器确认它还在。
 *
 * 技能与专家同理——它们此前只显示名字。一排名字看不出每个是干什么的，用户得靠猜
 * 或者去翻文件。
 */
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ConnectorsPane } from '@/AppPanes.js';
import { loadWorkspaceAssets } from '@/host-commands.js';
import type { HostBridge } from '@/host-bridge.js';

afterEach(() => {
  cleanup();
});

function fakeBridge(rows: Readonly<Record<string, unknown>>): HostBridge & {
  readonly calls: string[];
} {
  const calls: string[] = [];
  return {
    calls,
    call: vi.fn(async (method: string) => {
      calls.push(method);
      return rows[method] ?? [];
    }),
    attach: vi.fn(),
    detach: vi.fn(),
  } as never;
}

describe('工作流的取数', () => {
  it('拉工作区资料时把工作流一起拉回来', async () => {
    const bridge = fakeBridge({ 'workflow.list': ['look-first'] });

    const assets = await loadWorkspaceAssets(bridge, 'w1');

    expect(bridge.calls).toContain('workflow.list');
    expect(assets.workflows).toEqual(['look-first']);
  });

  it('宿主不认这个方法时给空表，不让整页崩掉', async () => {
    const bridge = {
      call: vi.fn(async (method: string) => {
        if (method === 'workflow.list') {
          throw new Error('未知方法');
        }
        return [];
      }),
      attach: vi.fn(),
      detach: vi.fn(),
    } as never as HostBridge;

    await expect(loadWorkspaceAssets(bridge, 'w1')).resolves.toMatchObject({ workflows: [] });
  });
});

describe('工作流的展示', () => {
  it('连接器页有工作流这一档', async () => {
    const user = userEvent.setup();
    render(<ConnectorsPane workflows={['look-first', 'review-loop']} />);

    await user.click(screen.getByRole('tab', { name: '流程' }));

    /*
     * **按类型限定**：antd 的 Tabs 会把每个页签的内容都渲染出来，不限定的话
     * 这条断言会连专家、技能那几栏一起数进来。
     */
    const ids = [...document.querySelectorAll('[data-connector-kind="workflow"]')].map(
      (one) => (one as HTMLElement).dataset.assetId,
    );
    expect(ids).toEqual(['look-first', 'review-loop']);
  });

  it('一个都没有时说得出口，而不是一片空白', async () => {
    const user = userEvent.setup();
    render(<ConnectorsPane workflows={[]} />);

    await user.click(screen.getByRole('tab', { name: '流程' }));

    // 空态要说清**是哪一类**空了——一个泛化的"暂无数据"在四个页签之间没有区别。
    expect(document.querySelectorAll('[data-asset-empty="workflow"]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-connector-kind="workflow"]')).toHaveLength(0);
  });
});
