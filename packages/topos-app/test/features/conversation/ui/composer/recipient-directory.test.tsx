/**
 * **外部任务在哪个目录里执行——这一行要点得动，不是只让人照着敲。**
 *
 * 从前它是「更改目录」按钮 + 一个裸输入框：用户得自己把绝对路径一个字符一个字符敲对，
 * 而这台机器上明明有原生的目录选择器（`pick_path`，工作区那边早就在用）。
 *
 * **原生选择器不是每处都有**：浏览器里的 `showDirectoryPicker` 拿不到绝对路径，
 * 因此那一档不能当降级用（`pick-folder.ts` 写着这条）。没有原生选择器时仍然给输入框，
 * 而不是把这条路整个关掉。
 */
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RecipientDirectory } from '@/features/conversation/ui/composer/RecipientDirectory.js';
import type { ComposerRecipients } from '@/shared/lib/recipient.js';

afterEach(() => {
  cleanup();
  delete window.__TOPOS_PICK_FOLDER;
});

function portOf(overrides: Partial<ComposerRecipients> = {}): ComposerRecipients {
  return {
    status: 'ready',
    options: [],
    project: '/ws/custw',
    onProjectChange: vi.fn(),
    onOpen: vi.fn(),
    onConfigure: vi.fn(),
    ...overrides,
  };
}

describe('外部任务的执行目录', () => {
  it('有原生选择器时点一下就选，选中的路径直接落回去', async () => {
    const onProjectChange = vi.fn();
    window.__TOPOS_PICK_FOLDER = async () => '/picked/dir';
    render(<RecipientDirectory recipients={portOf({ onProjectChange })} label="Claude Code" />);

    await userEvent.click(screen.getByRole('button', { name: /执行目录/u }));

    expect(onProjectChange).toHaveBeenCalledWith('/picked/dir');
  });

  /** 用户在原生面板上按了取消：什么都不该改——把它当成"选了空目录"会把执行目录清掉。 */
  it('取消选择时一个字都不动', async () => {
    const onProjectChange = vi.fn();
    window.__TOPOS_PICK_FOLDER = async () => undefined;
    render(<RecipientDirectory recipients={portOf({ onProjectChange })} label="Claude Code" />);

    await userEvent.click(screen.getByRole('button', { name: /执行目录/u }));

    expect(onProjectChange).not.toHaveBeenCalled();
  });

  it('没有原生选择器时退回手输，而不是把这条路关掉', async () => {
    render(<RecipientDirectory recipients={portOf()} label="Claude Code" />);

    await userEvent.click(screen.getByRole('button', { name: /执行目录/u }));

    expect(screen.getByLabelText('外部任务执行目录')).not.toBeNull();
  });

  /** 正在改排队指令时目录锁着：那一句已经带着自己的目录排在队里了。 */
  it('目录被锁住时不给选，也不给改', () => {
    render(<RecipientDirectory recipients={portOf({ projectLocked: true })} label="Claude Code" />);

    expect(screen.queryByRole('button', { name: /执行目录/u })).toBeNull();
  });
});
