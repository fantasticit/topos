// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CollaborationPane } from '@/surface/CollaborationPane.js';
import type { CollaborationService } from '@/surface/model.js';

afterEach(cleanup);

const service: CollaborationService = {
  listAgents: vi.fn(async () => []),
  saveAgent: vi.fn(async () => undefined),
  discoverLocal: vi.fn(async () => []),
  probeRemote: vi.fn(async () => ({ name: 'Remote', endpoint: 'https://127.0.0.1/a2a' })),
  saveTeam: vi.fn(async () => undefined),
};

describe('Agent 协作页面', () => {
  it('用协作中心二级导航承载六个独立流程，而不是压成页签与弹窗', async () => {
    render(
      <CollaborationPane
        service={service}
        workspaceId="w1"
        experts={[]}
        teams={[{ id: 'delivery', displayName: '交付小队', members: ['developer'] }]}
      />,
    );

    expect(screen.getByRole('heading', { name: '协作中心' })).toBeTruthy();
    expect(screen.getByRole('navigation', { name: '协作中心' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Agent' }));
    expect(screen.getByRole('heading', { name: 'Agent' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '扫描本机' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '添加 Agent' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '本机发现' }));
    expect(screen.getByRole('heading', { name: '发现本机 Agent' })).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(service.discoverLocal).toHaveBeenCalledWith('w1'));

    fireEvent.click(screen.getByRole('button', { name: '远程连接' }));
    expect(screen.getByRole('heading', { name: '接入远程 Agent' })).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Agent 小队' }));
    fireEvent.click(screen.getByRole('button', { name: '组建 Agent 小队' }));
    expect(screen.getByRole('heading', { name: '组建 Agent 小队' })).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('把带稳定 Agent 提及的群聊输入连同选中小队交给新任务', async () => {
    const user = userEvent.setup();
    const onSummonTask = vi.fn();
    render(
      <CollaborationPane
        service={service}
        workspaceId="w1"
        experts={[]}
        teams={[{ id: 'delivery', displayName: '交付小队', members: ['developer'] }]}
        onSummonTask={onSummonTask}
      />,
    );

    const editor = screen.getByRole('textbox', { name: '协作任务' });
    await user.click(editor);
    await user.keyboard('@');
    await user.click(
      document.querySelector(
        '[data-reference-kind="agent"][data-reference-id="developer"]',
      ) as HTMLElement,
    );
    expect(document.activeElement).toBe(editor);
    await user.keyboard('实现登录模块');
    await user.click(screen.getByRole('button', { name: '发起协作' }));

    expect(onSummonTask).toHaveBeenCalledWith(
      { kind: 'team', id: 'delivery' },
      '@expert{developer} 实现登录模块',
    );
  });

  it('同一个 @ 候选面板同时提供小队 Agent 与原有文件引用', async () => {
    const user = userEvent.setup();
    render(
      <CollaborationPane
        service={service}
        workspaceId="w1"
        experts={[]}
        teams={[{ id: 'delivery', displayName: '交付小队', members: ['developer'] }]}
        referenceFiles={[
          { id: 'uploads/plan.md', name: 'plan.md', origin: 'workspace' },
          { id: 'artifact-1', name: 'review.md', origin: 'session' },
        ]}
      />,
    );

    await user.click(screen.getByRole('textbox', { name: '协作任务' }));
    await user.keyboard('@');

    const picker = screen.getByRole('listbox', { name: '引用 Agent 或文件' });
    expect(
      picker.querySelector('[data-reference-kind="agent"][data-reference-id="developer"]'),
    ).not.toBeNull();
    expect(
      picker.querySelector('[data-reference-kind="file"][data-reference-id="uploads/plan.md"]'),
    ).not.toBeNull();
    expect(
      picker.querySelector('[data-reference-kind="file"][data-reference-id="artifact-1"]'),
    ).not.toBeNull();
  });

  it('选择文件后保留稳定文件引用，并在首次打开候选时读取工作区文件', async () => {
    const user = userEvent.setup();
    const onOpenFiles = vi.fn();
    const onSummonTask = vi.fn();
    render(
      <CollaborationPane
        service={service}
        workspaceId="w1"
        experts={[]}
        teams={[{ id: 'delivery', displayName: '交付小队', members: ['developer'] }]}
        referenceFiles={[{ id: 'uploads/plan.md', name: 'plan.md', origin: 'workspace' }]}
        onOpenFiles={onOpenFiles}
        onSummonTask={onSummonTask}
      />,
    );

    const editor = screen.getByRole('textbox', { name: '协作任务' });
    await user.click(editor);
    await user.keyboard('@plan');
    expect(onOpenFiles).toHaveBeenCalledTimes(1);
    await user.click(
      document.querySelector(
        '[data-reference-kind="file"][data-reference-id="uploads/plan.md"]',
      ) as HTMLElement,
    );
    expect(
      editor.querySelector('[data-mention-kind="file"][data-mention-id="uploads/plan.md"]'),
    ).not.toBeNull();
    await user.click(screen.getByRole('button', { name: '发起协作' }));

    expect(onSummonTask).toHaveBeenCalledWith(
      { kind: 'team', id: 'delivery' },
      '@file{uploads/plan.md|plan.md}',
    );
  });

  it('可用键盘在 Agent 与文件之间选择，并显示文件读取状态', async () => {
    const user = userEvent.setup();
    render(
      <CollaborationPane
        service={service}
        workspaceId="w1"
        experts={[]}
        teams={[{ id: 'delivery', displayName: '交付小队', members: ['developer'] }]}
        referenceFiles={[{ id: 'uploads/plan.md', name: 'plan.md', origin: 'workspace' }]}
        referenceFilesHint={{ status: 'loading', truncated: false, unreferenceable: 0 }}
      />,
    );

    const editor = screen.getByRole('textbox', { name: '协作任务' });
    await user.click(editor);
    await user.keyboard('@');
    expect(document.querySelector('[data-reference-notice="loading"]')).not.toBeNull();
    await user.keyboard('{ArrowDown}{Enter}');

    expect(
      editor.querySelector('[data-mention-kind="file"][data-mention-id="uploads/plan.md"]'),
    ).not.toBeNull();
  });

  it('本机没有可接入 CLI 时结束加载并给出空态', async () => {
    render(<CollaborationPane service={service} workspaceId="w1" experts={[]} teams={[]} />);

    fireEvent.click(screen.getByRole('button', { name: '本机发现' }));

    await waitFor(() => expect(screen.getByText('未发现 Claude Code 或 Codex CLI')).toBeTruthy());
  });
});
