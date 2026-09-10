/**
 * **@ 一位外部 Agent 之后，输入框上方那条授权行。**
 *
 * 它从前是两行四样东西：工作区那一枚芯片、一句"发送即授权本次任务"、一句"发送给 X"、
 * 一枚同名的目录标签，外加一枚没有标签的图标钮。同一个目录在一坞里出现两次，而
 * "授权的是什么权限、能不能改、管多久"一个字都没说。
 *
 * 现在是一行一句话（发给谁 · 什么范围 · 什么时候生效、管多久），展开之后才是可改的
 * 那几格。**这份用例断的是结构与授权事实，不是文案与颜色**：
 *
 *  - 默认档位与额外目录数（安全边界，重做不许动它）；
 *  - 收起 / 展开这件事本身，以及收起时详情不可交互；
 *  - 收起行里**不出现路径**（同一个目录名不许在一坞里出现第二遍）；
 *  - 路径在展开态**恰好出现一次**；
 *  - 那枚配置入口**带文字标签**，不是一枚裸图标。
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ExternalGrantRow } from '@/features/conversation/ui/composer/ExternalGrantRow.js';
import type { ComposerRecipients } from '@/shared/lib/recipient.js';

afterEach(() => {
  cleanup();
  delete window.__TOPOS_PICK_FOLDER;
});

const PROJECT = '/Users/topos/projects/custw';

function portOf(overrides: Partial<ComposerRecipients> = {}): ComposerRecipients {
  return {
    status: 'ready',
    options: [],
    project: PROJECT,
    onProjectChange: vi.fn(),
    onOpen: vi.fn(),
    onConfigure: vi.fn(),
    ...overrides,
  };
}

function row(): HTMLElement {
  return document.querySelector('[data-external-grant]') as HTMLElement;
}

function open(): Promise<void> {
  return userEvent.click(document.querySelector('[data-external-grant-toggle]') as HTMLElement);
}

describe('授权行的默认边界', () => {
  it('通过 @ 直接指派时是最宽的那一档，且不额外放开任何目录', () => {
    render(<ExternalGrantRow recipients={portOf()} label="Claude Code" />);

    expect(row().getAttribute('data-external-grant-level')).toBe('full');
    expect(row().getAttribute('data-external-grant-extra-dirs')).toBe('0');
  });

  /** 团队成员那条路径把档位交下来，这一行必须照说，不许一律画成最宽。 */
  it('给了更窄的档位就照说，不把它画成完全放开', () => {
    render(
      <ExternalGrantRow
        recipients={portOf()}
        label="Codex"
        grant={{ level: 'read-only', extraDirs: [] }}
      />,
    );

    expect(row().getAttribute('data-external-grant-level')).toBe('read-only');
  });

  it('额外目录有几个就报几个', () => {
    render(
      <ExternalGrantRow
        recipients={portOf()}
        label="Codex"
        grant={{ level: 'workspace-write', extraDirs: ['/a', '/b'] }}
      />,
    );

    expect(row().getAttribute('data-external-grant-extra-dirs')).toBe('2');
  });
});

describe('收起与展开', () => {
  it('默认收起，展开之后才摆得出可改的那几格', async () => {
    render(<ExternalGrantRow recipients={portOf()} label="Claude Code" />);
    expect(row().getAttribute('data-external-grant-open')).toBe('false');

    await open();

    expect(row().getAttribute('data-external-grant-open')).toBe('true');
    expect(screen.getByRole('button', { name: /执行目录/u })).not.toBeNull();
  });

  /**
   * 收起时详情仍在 DOM 里（高度过渡要它在），但**不许还能 Tab 进去**——一个看不见
   * 却收得到焦点的目录选择器，是键盘用户按下 Tab 之后消失的那一次。
   */
  it('收起时详情不可交互', () => {
    render(<ExternalGrantRow recipients={portOf()} label="Claude Code" />);
    const body = document.querySelector('[data-external-grant-body]') as HTMLElement;

    expect(body.hasAttribute('inert')).toBe(true);
  });

  it('再按一次收回去', async () => {
    render(<ExternalGrantRow recipients={portOf()} label="Claude Code" />);

    await open();
    await open();

    expect(row().getAttribute('data-external-grant-open')).toBe('false');
  });
});

describe('目录只说一次', () => {
  /**
   * 收起行说的是范围，不是路径。路径一旦进了这一行，它就与输入框上方那一格的工作区名
   * 撞成同一个词——用户读到的是"这里有两个目录"。
   */
  it('收起行里不出现路径，也不出现它的末端', () => {
    render(<ExternalGrantRow recipients={portOf()} label="Claude Code" />);
    const summary = document.querySelector('[data-external-grant-summary]') as HTMLElement;

    expect(summary.textContent).not.toContain(PROJECT);
    expect(summary.textContent).not.toContain('custw');
  });

  it('展开之后这条路径恰好摆一次', async () => {
    render(<ExternalGrantRow recipients={portOf()} label="Claude Code" />);

    await open();

    const carrying = [...row().querySelectorAll<HTMLElement>('*')].filter(
      (node) => node.getAttribute('title') === PROJECT,
    );
    expect(carrying).toHaveLength(1);
  });

  it('没有指定起始目录时，路径那一格不编一条路径出来', async () => {
    render(<ExternalGrantRow recipients={portOf({ project: '' })} label="Claude Code" />);

    await open();

    expect(row().getAttribute('data-external-grant-directory')).toBe('');
  });
});

describe('配置入口', () => {
  it('带文字标签，不是一枚认不出的裸图标', async () => {
    const onConfigure = vi.fn();
    render(<ExternalGrantRow recipients={portOf({ onConfigure })} label="Claude Code" />);

    await open();
    const configure = document.querySelector('[data-external-grant-configure]') as HTMLElement;
    expect(configure.textContent?.trim()).not.toBe('');

    await userEvent.click(configure);
    expect(onConfigure).toHaveBeenCalled();
  });
});

describe('读不到外部 Agent 配置时', () => {
  it('这一行改说问题，不再声称发送后就会授权', () => {
    render(<ExternalGrantRow recipients={portOf({ status: 'failed' })} label="Claude Code" />);

    expect(row().getAttribute('data-external-grant-state')).toBe('problem');
    expect(document.querySelector('[data-external-grant-toggle]')).toBeNull();
  });

  it('仍然摆得出下一步：那枚配置入口还在', async () => {
    const onConfigure = vi.fn();
    render(
      <ExternalGrantRow recipients={portOf({ status: 'failed', onConfigure })} label="Codex" />,
    );

    await userEvent.click(document.querySelector('[data-external-grant-configure]') as HTMLElement);

    expect(onConfigure).toHaveBeenCalled();
  });
});

describe('正在改排队指令时', () => {
  /** 那一句已经带着自己的目录排在队里了：目录不许动，而这条事实要说得出来。 */
  it('目录锁着，不给选也不给改', async () => {
    render(<ExternalGrantRow recipients={portOf({ projectLocked: true })} label="Claude Code" />);

    await open();

    expect(screen.queryByRole('button', { name: /执行目录/u })).toBeNull();
    expect(within(row()).getByTitle(PROJECT).getAttribute('data-directory-locked')).toBe(PROJECT);
  });
});
