/**
 * **「开发插件」这个入口。**
 *
 * 它不是一个跳转到文档的链接：点下去要把 `create-topos-plugin` 那份技能**选进
 * 对话框**，然后由 AI 照着它把插件写出来。走的是已有的技能选择那条路
 * （`placeMention` → 编辑器插一个 `skill` 芯片），不另造一条。
 *
 * 三条判据：
 *
 *  1. 点它交出去的是**那一份技能的标识**，不是一句提示语——提示语会被用户改掉，
 *     而技能是靠标识装载的。
 *  2. 点完之后**离开插件页**，落到有输入框的那一屏。停在插件页上的话，用户看不见
 *     自己刚刚选中了什么，只会再点一次。
 *  3. 芯片真的进了编辑器，且**只进一次**——重复插入会让同一份技能被装载两遍。
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App.js';
import { ConnectorsPane } from '@/app/composition/AppPanes.js';
import { initialState, reduceApp } from '@/app/composition/app-state.js';
import { PLUGIN_DEV_SKILL } from '@/features/capabilities/data/plugin-dev.js';
import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';

afterEach(() => {
  cleanup();
});

describe('插件页上的「开发插件」', () => {
  it('点它交出去的是那份技能的标识', async () => {
    const user = userEvent.setup();
    const develop = vi.fn();
    render(<ConnectorsPane defaultTab="plugins" onDevelopPlugin={develop} />);

    await user.click(document.querySelector('[data-plugin-develop="true"]')!);

    expect(develop.mock.calls).toEqual([[PLUGIN_DEV_SKILL]]);
  });

  /**
   * **摆在页签那一行的右侧，与技能页的「安装技能」同一处。**
   *
   * 它此前落在内容区顶部、分割线**下面**，自成一条只有一个按钮的横杠——那条横杠
   * 白吃掉一屏高度，而且同一页上出现了两条工具带（页签行一条、内容区一条）。
   * 每一页的动作都归页签行那一条，位置才是可预期的。
   *
   * 判据落在**它挂在哪个容器里**，不是它长什么样：`tabBarExtraContent` 渲染出的
   * 那一格就是「安装技能」所在的那一格。
   */
  it('挂在页签行的工具位里，和「安装技能」同一处', () => {
    render(<ConnectorsPane defaultTab="plugins" onDevelopPlugin={vi.fn()} />);
    const tools = document.querySelector('[data-catalog-tools]');

    expect(tools).not.toBeNull();
    expect(tools?.querySelector('[data-plugin-develop="true"]')).not.toBeNull();
  });

  /** 只在插件页出现——它是那一页的动作，不该跟着页签乱跑。 */
  it('技能页上没有这个按钮', async () => {
    const user = userEvent.setup();
    render(<ConnectorsPane defaultTab="plugins" onDevelopPlugin={vi.fn()} />);

    await user.click(screen.getByRole('tab', { name: '技能' }));

    expect(document.querySelector('[data-plugin-develop="true"]')).toBeNull();
  });

  it('不给回调即不摆按钮——摆了就是邀请一次不会发生的交互', () => {
    render(<ConnectorsPane defaultTab="plugins" />);

    expect(document.querySelector('[data-plugin-develop="true"]')).toBeNull();
  });
});

describe('选中一份技能到对话框', () => {
  it('还没有会话时落到起始页——那一屏有输入框，插件页没有', () => {
    const next = reduceApp(initialState(), { type: 'compose-skill', skill: PLUGIN_DEV_SKILL });

    expect([next.route, next.pendingSkill]).toEqual(['launchpad', PLUGIN_DEV_SKILL]);
  });

  it('已经在一条会话里时落回转录，而不是把人踢回起始页', () => {
    const state = { ...initialState(), currentSessionId: 's1', route: 'connectors' as const };

    expect(reduceApp(state, { type: 'compose-skill', skill: PLUGIN_DEV_SKILL }).route).toBe(
      'transcript',
    );
  });

  it('消费掉之后那一格清空——不清空的话每次重渲染都会再插一枚芯片', () => {
    const state = { ...initialState(), pendingSkill: PLUGIN_DEV_SKILL };

    expect(reduceApp(state, { type: 'compose-skill', skill: '' }).pendingSkill).toBe('');
  });
});

describe('输入框接住那一份技能', () => {
  it('挂着待插技能时编辑器里出现它的芯片，并回报已经消费', async () => {
    const dispatch = vi.fn();
    render(
      <AppComposer
        workspaceId="w1"
        sandboxMode="workspace-write"
        placement="launchpad"
        dispatch={dispatch}
        pendingSkill={PLUGIN_DEV_SKILL}
      />,
    );

    await vi.waitFor(() => {
      expect(document.querySelector(`[data-mention-id="${PLUGIN_DEV_SKILL}"]`)).not.toBeNull();
    });
    expect(dispatch.mock.calls).toEqual([[{ type: 'compose-skill', skill: '' }]]);
  });

  it('没有待插技能时一枚芯片都不插', () => {
    const dispatch = vi.fn();
    render(
      <AppComposer
        workspaceId="w1"
        sandboxMode="workspace-write"
        placement="launchpad"
        dispatch={dispatch}
      />,
    );

    expect(document.querySelectorAll('[data-mention-kind="skill"]').length).toBe(0);
    expect(dispatch.mock.calls).toEqual([]);
  });
});

/**
 * **整条链**：在真的 `App` 上从插件页点到输入框里那枚芯片。
 *
 * 上面那几条各自只证明一段接得上；这一条证明**三段是同一条**。本仓为「有实现、
 * 有用例、零调用者」栽过，而这里的断链方式更隐蔽——三段各自都对，只要中间少传
 * 一个 prop 就全断，且没有任何一处报错。
 */
describe('从插件页点到输入框（整条链）', () => {
  it('点「开发插件」之后，输入框里出现那份技能的芯片', async () => {
    const user = userEvent.setup();
    render(<App initial={{ ...initialState(), route: 'connectors' }} />);

    // 插件档不是缺省档，先切过去——那也是用户真实的路径。
    // 这一页按路由懒加载（`lazy-routes.tsx` / `LazyLibraryPane`），先等它出现。
    await vi.waitFor(() => expect(document.querySelector('[data-tab="plugins"]')).not.toBeNull());
    await user.click(document.querySelector('[data-tab="plugins"]')!);
    await user.click(document.querySelector('[data-plugin-develop="true"]')!);

    await vi.waitFor(() => {
      expect(document.querySelector(`[data-mention-id="${PLUGIN_DEV_SKILL}"]`)).not.toBeNull();
    });
    // 顺带钉住"人被带到有输入框的那一屏"：插件页上没有输入框。
    expect(document.querySelector('[data-composer]')).not.toBeNull();
  });
});

/**
 * **两处字面量必须指同一份东西。**
 *
 * 按钮交出去的是一个标识，而真正被装载的是包自带技能目录里的那个目录名。改了一边
 * 没改另一边的后果是：按钮照常摆着，点下去插进一枚芯片，而那枚芯片装载不到任何
 * 东西——模型只会当它不存在，**没有任何一处报错**。
 */
describe('那份技能真的存在', () => {
  it('包自带技能目录里有它，且 frontmatter 里的 name 与按钮交出去的标识逐字相同', async () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const body = await readFile(
      path.resolve(
        here,
        '..',
        '..',
        '..',
        'topos-plugin-skill',
        'assets',
        'skills',
        PLUGIN_DEV_SKILL,
        'SKILL.md',
      ),
      'utf8',
    );

    expect(body).toContain(`name: ${PLUGIN_DEV_SKILL}`);
    expect(body).toMatch(/\ndescription: \S/);
  });
});
