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
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { ComposerPermission } from '@/ComposerPermission.js';
import { initialState } from '@/app-state.js';
import { SANDBOX_CHOICES, buildPayload } from '@/slash.js';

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

  it('它不是缺省：新开的客户端仍落在工作区可写这一档', () => {
    expect([initialState().sandboxMode, SANDBOX_CHOICES.includes('danger-full-access')]).toEqual([
      'workspace-write',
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
    expect([picked, document.querySelector('[data-permission-menu]')]).toEqual([
      ['danger-full-access'],
      null,
    ]);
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
