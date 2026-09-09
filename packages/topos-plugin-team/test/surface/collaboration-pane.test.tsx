// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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

  it('把群聊输入连同选中的小队交给新任务', () => {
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

    fireEvent.change(screen.getByRole('textbox', { name: '协作任务' }), {
      target: { value: '@developer 实现登录模块' },
    });
    fireEvent.click(screen.getByRole('button', { name: '发起协作' }));

    expect(onSummonTask).toHaveBeenCalledWith(
      { kind: 'team', id: 'delivery' },
      '@developer 实现登录模块',
    );
  });

  it('本机没有可接入 CLI 时结束加载并给出空态', async () => {
    render(<CollaborationPane service={service} workspaceId="w1" experts={[]} teams={[]} />);

    fireEvent.click(screen.getByRole('button', { name: '本机发现' }));

    await waitFor(() => expect(screen.getByText('未发现 Claude Code 或 Codex CLI')).toBeTruthy());
  });
});
