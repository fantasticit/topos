/**
 * **外部任务在哪个目录里执行——这一行要点得动，不是只让人照着敲。**
 *
 * 这一格画在本插件的隔离界面里（design §23.15），拿不到桌面端的原生目录选择器：点开即输入框，
 * 留空沿用当前工作区目录。
 */
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RecipientDirectory } from '@/surface/composer/RecipientDirectory.js';
import type { ComposerRecipients } from '@/surface/composer/recipients.js';

afterEach(cleanup);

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
  it('点开即可手输，输入的路径原样交回', async () => {
    const onProjectChange = vi.fn();
    render(<RecipientDirectory recipients={portOf({ onProjectChange })} />);

    await userEvent.click(screen.getByRole('button', { name: /执行目录/u }));

    await userEvent.type(screen.getByLabelText('外部任务执行目录'), 'x');
    expect(onProjectChange).toHaveBeenLastCalledWith('/ws/custwx');
  });

  /** 正在改排队指令时目录锁着：那一句已经带着自己的目录排在队里了。 */
  it('目录被锁住时不给选，也不给改', () => {
    render(<RecipientDirectory recipients={portOf({ projectLocked: true })} />);

    expect(screen.queryByRole('button', { name: /执行目录/u })).toBeNull();
  });
});
