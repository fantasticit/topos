/**
 * **完全访问这一档在界面上存在，而且要用户再点一次头才选得中。**
 *
 * 此前它在桌面端被夹了三层：类型里没有、菜单里没有、`buildPayload` 还会把它
 * 打回 `read-only`——于是一个运行时认得的档位在界面上根本不存在。
 *
 * 接通它的规矩照仓里既有的同类处置：**不是缺省**、不能被配置文件声明出来
 * （专家 / 插件那两处仍只收受限的两档）、选中要显式确认、每次运行留痕
 * （宿主那侧的 `RUN_UNCONFINED`）。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { initialState } from '@/app/composition/app-state.js';
import { ComposerPermission } from '@/features/conversation/ui/composer/ComposerPermission.js';
import { SANDBOX_CHOICES, buildPayload } from '@/shared/lib/slash.js';

afterEach(cleanup);

describe('完全访问这一档', () => {
  it('选中它就原样发出去，不再被夹回只读', () => {
    expect(
      buildPayload({ workspaceId: 'w', sandboxMode: 'danger-full-access', text: 'x' }).sandboxMode,
    ).toBe('danger-full-access');
  });

  it('认不出来的档位仍夹回只读：夹的是垃圾输入，不是这一档', () => {
    expect(
      buildPayload({
        workspaceId: 'w',
        sandboxMode: 'anything-goes' as never,
        text: 'x',
      }).sandboxMode,
    ).toBe('read-only');
  });

  /**
   * **缺省改成了完全访问**，这是一次显式的产品决定，不是漂移。
   *
   * 原来的规格是「不是缺省」，理由写在本文件抬头：不受限执行该是用户打出来的字。
   * 现在桌面端把它定成开箱即用的那一档——代价是**开箱就没有工作区边界**，
   * 而收益是不必每开一个会话先去拨一次开关。
   *
   * 没有跟着一起放宽的两处，各有各的理由，都还钉在下面：
   *
   *  - **宿主那一格仍是 `workspace-write`**（`control.ts` 的 `sandboxOf`）：
   *    那是"客户端没说"时的兜底，与"用户选了"不是一回事。一个不吭声的客户端
   *    不该自动拿到全盘。
   *  - **运行时关键路径照旧挡**（`guard.ts` 的 `runtimeCriticalOutside`，它排在
   *    不受限那条分支**之前**）：完全访问放开的是工作区之外的读写，不是让 agent
   *    去改自己的会话日志与审计链。
   */
  it('缺省就是完全访问，且这一档在选单里', () => {
    expect([initialState().sandboxMode, SANDBOX_CHOICES.includes('danger-full-access')]).toEqual([
      'danger-full-access',
      true,
    ]);
  });

  it('点一下危险档只是把确认摆出来，还没换档', async () => {
    const user = userEvent.setup();
    const picked: string[] = [];
    render(
      <ComposerPermission sandboxMode="workspace-write" onChange={(mode) => picked.push(mode)} />,
    );
    await user.click(document.querySelector('[data-permission-pick]')!);
    await user.click(document.querySelector('[data-sandbox-option="danger-full-access"]')!);
    expect([picked, document.querySelector('[data-sandbox-confirm]') !== null]).toEqual([[], true]);
  });

  it('确认了才真的换到完全访问', async () => {
    const user = userEvent.setup();
    const picked: string[] = [];
    render(
      <ComposerPermission sandboxMode="workspace-write" onChange={(mode) => picked.push(mode)} />,
    );
    await user.click(document.querySelector('[data-permission-pick]')!);
    await user.click(document.querySelector('[data-sandbox-option="danger-full-access"]')!);
    await user.click(document.querySelector('[data-sandbox-confirm]')!);
    expect(picked).toEqual(['danger-full-access']);
    /*
     * **菜单关掉之后节点不是当场消失的。** 浮层现在有退场动画
     *（`use-overlay-presence.ts`）：确认的那一刻它立刻变成不可交互（`inert` +
     * `aria-hidden`），视觉退场跑完才卸载。`waitFor` 轮询到那个条件，不是睡一段固定
     * 时长；断言本身没放宽，仍然是「这张菜单必须从文档里消失」。
     */
    await waitFor(() => {
      expect(document.querySelector('[data-permission-menu]')).toBeNull();
    });
  });

  it('确认摆出来之后改挑受限档，走的是那一档而不是危险档', async () => {
    const user = userEvent.setup();
    const picked: string[] = [];
    render(
      <ComposerPermission sandboxMode="workspace-write" onChange={(mode) => picked.push(mode)} />,
    );
    await user.click(document.querySelector('[data-permission-pick]')!);
    await user.click(document.querySelector('[data-sandbox-option="danger-full-access"]')!);
    await user.click(document.querySelector('[data-sandbox-option="read-only"]')!);
    expect(picked).toEqual(['read-only']);
  });

  it('受限档位不用确认，点一下就换', async () => {
    const user = userEvent.setup();
    const picked: string[] = [];
    render(
      <ComposerPermission sandboxMode="workspace-write" onChange={(mode) => picked.push(mode)} />,
    );
    await user.click(document.querySelector('[data-permission-pick]')!);
    await user.click(document.querySelector('[data-sandbox-option="read-only"]')!);
    expect([picked, document.querySelector('[data-sandbox-confirm]')]).toEqual([
      ['read-only'],
      null,
    ]);
  });

  it('菜单关掉再开，上一次没确认的危险档不会还举着', async () => {
    const user = userEvent.setup();
    render(<ComposerPermission sandboxMode="workspace-write" onChange={() => undefined} />);
    await user.click(document.querySelector('[data-permission-pick]')!);
    await user.click(document.querySelector('[data-sandbox-option="danger-full-access"]')!);
    await user.click(document.querySelector('[data-permission-pick]')!);
    await user.click(document.querySelector('[data-permission-pick]')!);
    expect(document.querySelector('[data-sandbox-confirm]')).toBeNull();
  });
});
