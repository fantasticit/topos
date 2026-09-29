/**
 * **执行 Agent 那张表自己的两条性质。**
 *
 * 键盘高亮（`aria-selected`）与鼠标指针是两套东西，而它们共用同一个 `active` 下标。
 * 鼠标移到列表**之外**的那个入口上时，如果没人把下标撤下来，最后停留过的那一行会一直
 * 亮着——用户看到的是"我明明指着最底下那行，上面却有一条像是被 hover 了"（实测原话）。
 */
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

// `globals: false`，RTL 的自动清理不生效——不挂这一句，两次 render 会同时留在文档里。
afterEach(cleanup);

import { RecipientOptions } from '@/features/conversation/ui/composer/RecipientOptions.js';
import type { ComposerRecipient, ComposerRecipients } from '@/shared/lib/recipient.js';

const options: readonly ComposerRecipient[] = [
  { id: '', label: '小搭' },
  { id: 'claude', label: 'Claude Code', provider: 'claude' },
];

function portOf(overrides: Partial<ComposerRecipients> = {}): ComposerRecipients {
  return {
    status: 'ready',
    options,
    project: '',
    onProjectChange: vi.fn(),
    onOpen: vi.fn(),
    onConfigure: vi.fn(),
    ...overrides,
  };
}

describe('执行 Agent 列表', () => {
  it('内置 Agent 挂载亮暗两份产品头像，外部 Agent 保持自己的品牌图', () => {
    render(
      <RecipientOptions
        options={options}
        active={0}
        onHover={vi.fn()}
        onPick={vi.fn()}
        port={portOf()}
      />,
    );
    const builtIn = screen.getByRole('option', { name: /小搭/u });
    const external = screen.getByRole('option', { name: /Claude Code/u });

    expect(builtIn.querySelectorAll('img[data-product-avatar-theme]')).toHaveLength(2);
    expect(
      builtIn.querySelector('img[data-product-avatar-theme="light"]')?.getAttribute('src'),
    ).toContain('xiaoda-product-avatar.png');
    expect(
      builtIn.querySelector('img[data-product-avatar-theme="dark"]')?.getAttribute('src'),
    ).toContain('xiaoda-product-avatar-dark.png');
    expect(external.querySelector('[data-product-avatar-theme]')).toBeNull();
  });

  it('鼠标移到「配置 Agent 运行时」上时，列表里不再留着一条亮着的行', async () => {
    const onHover = vi.fn();
    render(
      <RecipientOptions
        options={options}
        active={1}
        onHover={onHover}
        onPick={vi.fn()}
        port={portOf()}
      />,
    );
    const user = userEvent.setup();

    expect(screen.getByRole('option', { name: /Claude Code/u }).getAttribute('aria-selected')).toBe(
      'true',
    );
    await user.hover(screen.getByRole('button', { name: '配置 Agent 运行时' }));

    // 撤下的是**下标**，不是某一行的样式：高亮只有一个来源，撤了它列表里就没有亮着的行。
    expect(onHover).toHaveBeenCalledWith(-1);
  });

  it('撤下之后重新渲染，确实一行都不亮', () => {
    render(
      <RecipientOptions
        options={options}
        active={-1}
        onHover={vi.fn()}
        onPick={vi.fn()}
        port={portOf()}
      />,
    );

    for (const row of screen.getAllByRole('option')) {
      expect(row.getAttribute('aria-selected')).toBe('false');
    }
  });
});
