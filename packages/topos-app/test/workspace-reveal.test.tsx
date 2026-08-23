/**
 * **从工作区那一行到得了它在盘上的文件夹。**
 *
 * 界面上到处都是工作区的名字，却没有任何入口能到达那个目录——而那正是用户放材料、
 * 取产物的地方。两处入口（侧栏的工作区列表、输入框上方的工作区菜单）各摆一枚。
 *
 * 三条判据，每一条都对应一种真实的写错法：
 *
 *  1. **点它打开的是那一行的工作区**，不是"当前那个"——用户多半正是想去看另一个。
 *  2. **点它不许顺带切过去。** 用户想看一眼目录、结果换了工作区，是最难查的一类
 *     "我没点那个"。
 *     实现上这里是**两道保险**：按钮是那一行的兄弟而不是子元素（按钮套按钮在 HTML
 *     里本来就非法），加上那句 `stopPropagation`。变异检验记录如实：单独拆掉任何
 *     一道这条都不会红——兄弟结构本身就不冒泡，而嵌套之后那句 `stopPropagation`
 *     又挡住了。**两道同时拆掉才红**（实测：`onSelectWorkspace` 收到了 `other`）。
 *     两道都留着，是因为它们防的是两种不同的改法。
 *  3. **不给回调就不画这枚按钮**：摆一个点了没反应的图标，比没有更糟。
 */
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { AppSidebar } from '@/AppSidebar.js';
import { ComposerWorkspace } from '@/ComposerWorkspace.js';
import { initialState, type AppAction } from '@/app-state.js';

afterEach(cleanup);

const SPACES = [
  { id: 'w', name: 'w' },
  { id: 'other', name: '另一个' },
];

function revealButton(workspaceId: string): HTMLElement | null {
  return document.querySelector(`[data-reveal-workspace="${workspaceId}"]`);
}

describe('侧栏的工作区行', () => {
  it('点它打开的是这一行的工作区文件夹', async () => {
    const user = userEvent.setup();
    const opened: string[] = [];
    render(
      <AppSidebar
        state={{ ...initialState(), workspaceId: 'w' }}
        dispatch={() => undefined}
        workspaces={SPACES}
        onRevealWorkspace={(workspaceId) => opened.push(workspaceId)}
      />,
    );

    await user.click(revealButton('other') as Element);

    expect(opened).toEqual(['other']);
  });

  it('点它不顺带切到那个工作区去', async () => {
    const user = userEvent.setup();
    const selected: string[] = [];
    const actions: AppAction[] = [];
    render(
      <AppSidebar
        state={{ ...initialState(), workspaceId: 'w' }}
        dispatch={(action) => actions.push(action)}
        workspaces={SPACES}
        onSelectWorkspace={(workspaceId) => selected.push(workspaceId)}
        onRevealWorkspace={() => undefined}
      />,
    );

    await user.click(revealButton('other') as Element);

    expect([selected, actions]).toEqual([[], []]);
  });

  it('没接这个能力时不画按钮——摆一个点了没反应的图标比没有更糟', () => {
    render(
      <AppSidebar
        state={{ ...initialState(), workspaceId: 'w' }}
        dispatch={() => undefined}
        workspaces={SPACES}
      />,
    );

    expect(document.querySelector('[data-reveal-workspace]')).toBeNull();
  });

  /** 主动作没被挤掉：那一行本来的意思仍然是"切到它上面去"。 */
  it('行本身照旧是切换工作区', async () => {
    const user = userEvent.setup();
    const selected: string[] = [];
    render(
      <AppSidebar
        state={{ ...initialState(), workspaceId: 'w' }}
        dispatch={() => undefined}
        workspaces={SPACES}
        onSelectWorkspace={(workspaceId) => selected.push(workspaceId)}
        onRevealWorkspace={() => undefined}
      />,
    );

    await user.click(document.querySelector('[data-space="other"]') as Element);

    expect(selected).toEqual(['other']);
  });
});

describe('输入框上方的工作区菜单', () => {
  async function openMenu(user: ReturnType<typeof userEvent.setup>): Promise<void> {
    await user.click(document.querySelector('[data-workspace-pick]') as Element);
  }

  it('每一行都摆得出「打开文件夹」，点的是那一行', async () => {
    const user = userEvent.setup();
    const opened: string[] = [];
    render(
      <ComposerWorkspace
        workspaceId="w"
        workspaces={SPACES}
        onSelect={() => undefined}
        onReveal={(workspaceId) => opened.push(workspaceId)}
      />,
    );

    await openMenu(user);
    await user.click(revealButton('other') as Element);

    expect(opened).toEqual(['other']);
  });

  it('点它不顺带切过去', async () => {
    const user = userEvent.setup();
    const selected: string[] = [];
    render(
      <ComposerWorkspace
        workspaceId="w"
        workspaces={SPACES}
        onSelect={(workspaceId) => selected.push(workspaceId)}
        onReveal={() => undefined}
      />,
    );

    await openMenu(user);
    await user.click(revealButton('other') as Element);

    expect(selected).toEqual([]);
  });

  it('没接这个能力时不画按钮', async () => {
    const user = userEvent.setup();
    render(<ComposerWorkspace workspaceId="w" workspaces={SPACES} onSelect={() => undefined} />);

    await openMenu(user);

    expect(document.querySelector('[data-reveal-workspace]')).toBeNull();
  });
});
