// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentAvatarProvider } from '@topos/ui/agent.js';

import { CollaborationPane } from '@/surface/CollaborationPane.js';
import { agentIdentitiesOf } from '@/surface/entry.js';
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
  it('顶栏不展示没有行为实现的搜索操作', () => {
    render(<CollaborationPane service={service} workspaceId="w1" experts={[]} teams={[]} />);

    expect(screen.queryByRole('button', { name: '搜索协作内容' })).toBeNull();
  });

  it('导航数量与 Agent 目录使用同一可展示集合', async () => {
    const catalogService: CollaborationService = {
      ...service,
      listAgents: vi.fn(async () => [
        {
          id: 'local-codex',
          expert: 'codex-reviewer',
          displayName: '代码评审',
          description: '审查代码变更',
          instructions: '检查代码质量',
          tools: [],
          runtime: { kind: 'local-cli' as const, provider: 'codex' as const, command: 'codex' },
        },
      ]),
    };
    render(
      <CollaborationPane
        service={catalogService}
        workspaceId="w1"
        experts={[]}
        agentIdentities={[
          { id: 'member-a', displayName: '成员甲' },
          { id: 'member-b', displayName: '成员乙' },
        ]}
        teams={[]}
      />,
    );

    const agentNav = screen.getByRole('button', { name: 'Agent' });
    await waitFor(() => expect(agentNav.getAttribute('data-count')).toBe('2'));
  });

  it('协作设置进入真实的插件管理流程', async () => {
    const user = userEvent.setup();
    const onSettings = vi.fn();
    render(
      <CollaborationPane
        service={service}
        workspaceId="w1"
        experts={[]}
        teams={[]}
        onSettings={onSettings}
      />,
    );

    await user.click(screen.getByRole('button', { name: '协作设置' }));
    expect(onSettings).toHaveBeenCalledOnce();
  });

  it('用协作中心二级导航承载六个独立流程，而不是压成页签与弹窗', async () => {
    const user = userEvent.setup();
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
    await user.hover(screen.getByRole('button', { name: '项目群聊' }));
    expect(await screen.findByRole('tooltip', { name: '项目群聊' })).toBeTruthy();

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
      picker.querySelector(
        '[data-reference-kind="agent"][data-reference-id="developer"] [data-agent-avatar="icon"]',
      ),
    ).not.toBeNull();
    expect(
      picker.querySelector('[data-reference-kind="file"][data-reference-id="uploads/plan.md"]'),
    ).not.toBeNull();
    expect(
      picker.querySelector('[data-reference-kind="file"][data-reference-id="artifact-1"]'),
    ).not.toBeNull();
  });

  it('小队目录展示已有头像，长名称入口悬停时提供完整名称', async () => {
    const user = userEvent.setup();
    const longName = '腾讯自选股股票投研专家团';
    render(
      <AgentAvatarProvider
        source={{ read: vi.fn(async () => ({ mediaType: 'image/png', bytes: 'AQ==' })) }}
      >
        <CollaborationPane
          service={service}
          workspaceId="w1"
          experts={[]}
          teams={[
            {
              id: 'stock-research',
              displayName: longName,
              members: ['developer'],
              avatar: { id: 'stock-research', path: 'avatars/team.png' },
            },
          ]}
        />
      </AgentAvatarProvider>,
    );

    const row = screen.getByRole('button', { name: longName });
    await waitFor(() => expect(row.querySelector('[data-agent-avatar="image"]')).not.toBeNull());
    await user.hover(row);
    expect(await screen.findByRole('tooltip', { name: longName })).toBeTruthy();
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

  it('沿用 Chat 的头像与中文名，但提交时仍使用稳定 Agent 标识', async () => {
    const user = userEvent.setup();
    const onSummonTask = vi.fn();
    render(
      <AgentAvatarProvider
        avatars={new Map([['developer', { id: 'team-package', path: 'avatars/developer.png' }]])}
        source={{ read: vi.fn(async () => ({ mediaType: 'image/png', bytes: 'AQ==' })) }}
      >
        <CollaborationPane
          service={service}
          workspaceId="w1"
          experts={[]}
          agentIdentities={[{ id: 'developer', displayName: '开发工程师' }]}
          teams={[{ id: 'delivery', displayName: '交付小队', members: ['developer'] }]}
          onSummonTask={onSummonTask}
        />
      </AgentAvatarProvider>,
    );

    const editor = screen.getByRole('textbox', { name: '协作任务' });
    await user.click(editor);
    await user.keyboard('@');
    const option = document.querySelector(
      '[data-reference-kind="agent"][data-reference-id="developer"]',
    ) as HTMLElement;
    expect(option.querySelector('[data-agent-display-name="开发工程师"]')).not.toBeNull();
    await waitFor(() => expect(option.querySelector('[data-agent-avatar="image"]')).not.toBeNull());
    await user.click(option);
    await user.click(screen.getByRole('button', { name: '发起协作' }));

    expect(onSummonTask).toHaveBeenCalledWith(
      { kind: 'team', id: 'delivery' },
      '@expert{developer}',
    );
  });

  it('沿用任务 Chat 的发送快捷键，并在输入法合成与换行时不误发', async () => {
    const user = userEvent.setup();
    const onSummonTask = vi.fn();
    render(
      <CollaborationPane
        service={service}
        workspaceId="w1"
        experts={[]}
        teams={[{ id: 'delivery', displayName: '交付小队', members: ['developer'] }]}
        composerSendShortcut="enter"
        onSummonTask={onSummonTask}
      />,
    );

    const editor = screen.getByRole('textbox', { name: '协作任务' });
    await user.click(editor);
    await user.keyboard('检查交付结果');
    fireEvent.keyDown(editor, { key: 'Enter', keyCode: 229, isComposing: true });
    fireEvent.keyDown(editor, { key: 'Enter', shiftKey: true });
    expect(onSummonTask).not.toHaveBeenCalled();

    fireEvent.keyDown(editor, { key: 'Enter' });
    expect(onSummonTask).toHaveBeenCalledWith({ kind: 'team', id: 'delivery' }, '检查交付结果');
    expect(document.querySelector('[data-composer-send="send"]')).not.toBeNull();
  });

  it('Agent 目录优先展示资产头像，并为 Claude Code 与 Codex 提供产品图标兜底', async () => {
    const user = userEvent.setup();
    const catalogService: CollaborationService = {
      ...service,
      listAgents: vi.fn(async () => [
        {
          id: 'claude-developer',
          displayName: 'Claude Code',
          description: '功能开发',
          instructions: '实现功能',
          expert: 'claude-developer',
          tools: [],
          runtime: {
            kind: 'local-cli' as const,
            provider: 'claude-code' as const,
            command: 'claude',
          },
        },
        {
          id: 'codex-reviewer',
          displayName: 'Codex',
          description: '代码评审',
          instructions: '评审代码',
          expert: 'codex-reviewer',
          tools: [],
          runtime: { kind: 'local-cli' as const, provider: 'codex' as const, command: 'codex' },
        },
      ]),
    };
    render(
      <AgentAvatarProvider
        avatars={new Map([['asset-expert', { id: 'experts', path: 'avatars/expert.png' }]])}
        source={{ read: vi.fn(async () => ({ mediaType: 'image/png', bytes: 'AQ==' })) }}
      >
        <CollaborationPane
          service={catalogService}
          workspaceId="w1"
          experts={[{ id: 'asset-expert', displayName: '资产专家' }]}
          teams={[
            {
              id: 'delivery',
              displayName: '交付小队',
              members: ['claude-developer', 'codex-reviewer'],
            },
          ]}
        />
      </AgentAvatarProvider>,
    );

    await waitFor(() => expect(catalogService.listAgents).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'Agent' }));
    await waitFor(() =>
      expect(document.querySelector('[data-agent-product-icon="claude-code"]')).not.toBeNull(),
    );
    expect(document.querySelector('[data-agent-product-icon="codex"]')).not.toBeNull();
    await waitFor(() =>
      expect(
        document.querySelector(
          '[data-agent-catalog-id="asset-expert"] [data-agent-avatar="image"]',
        ),
      ).not.toBeNull(),
    );

    fireEvent.click(screen.getByRole('button', { name: '项目群聊' }));
    await user.click(screen.getByRole('textbox', { name: '协作任务' }));
    await user.keyboard('@');
    expect(
      document.querySelector(
        '[data-reference-id="claude-developer"] [data-agent-product-icon="claude-code"]',
      ),
    ).not.toBeNull();
  });

  it('Agent 更多菜单进入回填编辑，并以稳定标识保存', async () => {
    const user = userEvent.setup();
    const saveAgent = vi.fn<CollaborationService['saveAgent']>(async () => undefined);
    const catalogService: CollaborationService = {
      ...service,
      saveAgent,
      listAgents: vi.fn(async () => [
        {
          id: 'local-claude-code',
          displayName: 'Claude Code',
          description: '功能开发与重构',
          instructions: '实现后报告验证结果',
          expert: 'local-claude-code',
          tools: ['Read', 'Write', 'Bash'],
          runtime: {
            kind: 'local-cli' as const,
            provider: 'claude-code' as const,
            command: 'claude',
          },
        },
      ]),
    };
    render(
      <CollaborationPane
        service={catalogService}
        workspaceId="w1"
        experts={[{ id: 'builtin-reviewer', displayName: '内置评审' }]}
        teams={[]}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Agent' }));
    expect(screen.queryByRole('button', { name: '内置评审 更多操作' })).toBeNull();
    await user.click(await screen.findByRole('button', { name: 'Claude Code 更多操作' }));
    await user.click(await screen.findByRole('menuitem', { name: '编辑 Agent' }));

    const name = screen.getByRole('textbox', { name: '显示名称' });
    expect((name as HTMLInputElement).value).toBe('Claude Code');
    expect((screen.getByRole('textbox', { name: '主要职责' }) as HTMLInputElement).value).toBe(
      '功能开发与重构',
    );
    await user.clear(name);
    await user.type(name, 'Claude Code 开发');
    await user.click(screen.getByRole('button', { name: '保存 Agent' }));

    await waitFor(() =>
      expect(saveAgent).toHaveBeenCalledWith(
        'w1',
        expect.objectContaining({
          id: 'local-claude-code',
          expert: 'local-claude-code',
          displayName: 'Claude Code 开发',
        }),
      ),
    );
  });

  it('从团队目录的人物信息解析成员中文名', () => {
    expect(
      agentIdentitiesOf([
        {
          kind: 'team',
          id: 'delivery',
          lead: 'coordinator',
          members: ['developer'],
          skills: [],
          source: 'package',
          people: { developer: { displayName: '开发工程师' } },
        },
      ]),
    ).toEqual([{ id: 'developer', displayName: '开发工程师' }]);
  });

  it('本机没有可接入 CLI 时结束加载并给出空态', async () => {
    render(<CollaborationPane service={service} workspaceId="w1" experts={[]} teams={[]} />);

    fireEvent.click(screen.getByRole('button', { name: '本机发现' }));

    await waitFor(() => expect(screen.getByText('未发现 Claude Code 或 Codex CLI')).toBeTruthy());
  });

  it('新接入的本机开发 Agent 默认允许修改工作区', async () => {
    const user = userEvent.setup();
    const saveAgent = vi.fn<CollaborationService['saveAgent']>(async () => undefined);
    const localService: CollaborationService = {
      ...service,
      saveAgent,
      discoverLocal: vi.fn(async () => [
        {
          provider: 'claude-code' as const,
          command: 'claude',
          displayName: 'Claude Code',
          version: '2.1.266',
        },
      ]),
    };
    render(<CollaborationPane service={localService} workspaceId="w1" experts={[]} teams={[]} />);

    await user.click(screen.getByRole('button', { name: '本机发现' }));
    await user.click(await screen.findByRole('button', { name: '创建 Agent' }));

    await waitFor(() =>
      expect(saveAgent).toHaveBeenCalledWith(
        'w1',
        expect.objectContaining({
          id: 'local-claude-code',
          tools: expect.arrayContaining(['Read', 'Write', 'Edit', 'Bash']),
        }),
      ),
    );
    expect(saveAgent.mock.calls[0]?.[1].tools).not.toContain('apply_patch');
  });

  it('小队组建页仅让候选 Agent 行进入独立滚动区', async () => {
    const user = userEvent.setup();
    render(
      <CollaborationPane
        service={service}
        workspaceId="w1"
        experts={[
          { id: 'developer', displayName: '开发工程师' },
          { id: 'reviewer', displayName: '评审工程师' },
        ]}
        teams={[]}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Agent 小队' }));
    await user.click(screen.getByRole('button', { name: '组建 Agent 小队' }));

    const list = screen.getByRole('region', { name: '可添加的 Agent 列表' });
    expect(list.querySelector('[aria-label="添加 开发工程师"]')).not.toBeNull();
    expect(list.querySelector('[aria-label="添加 评审工程师"]')).not.toBeNull();
    expect(list.contains(screen.getByRole('heading', { name: '可添加的 Agent' }))).toBe(false);
    expect(list.contains(screen.getByRole('button', { name: '创建小队' }))).toBe(false);
  });
});

describe('协作任务目录', () => {
  const tasks = [
    {
      sessionId: 'running-task',
      workspaceId: 'w1',
      phase: 'running' as const,
      title: 'PPTX 训练可行性分析',
      createdAt: 300,
      summon: { kind: 'team' as const, id: 'delivery' },
    },
    {
      sessionId: 'review-task',
      workspaceId: 'w1',
      phase: 'needs-input' as const,
      title: '登录模块开发与评审',
      preview: '等待确认评审结果',
      createdAt: 200,
      summon: { kind: 'team' as const, id: 'delivery' },
    },
    {
      sessionId: 'other-team-task',
      workspaceId: 'w1',
      phase: 'running' as const,
      title: '另一支小队的任务',
      createdAt: 100,
      summon: { kind: 'team' as const, id: 'other' },
    },
  ];

  it('只列出当前小队的原任务，并按真实会话阶段筛选', async () => {
    const user = userEvent.setup();
    render(
      <CollaborationPane
        service={service}
        workspaceId="w1"
        experts={[]}
        teams={[{ id: 'delivery', displayName: '交付小队', members: ['developer'] }]}
        sessions={tasks}
      />,
    );

    expect(document.querySelector('[data-collaboration-task="running-task"]')).not.toBeNull();
    expect(document.querySelector('[data-collaboration-task="review-task"]')).not.toBeNull();
    expect(document.querySelector('[data-collaboration-task="other-team-task"]')).toBeNull();

    await user.click(screen.getByRole('button', { name: '只看执行中的任务' }));
    expect(document.querySelector('[data-collaboration-task="running-task"]')).not.toBeNull();
    expect(document.querySelector('[data-collaboration-task="review-task"]')).toBeNull();
  });

  it('重新进入时选中当前任务实际召集的小队', () => {
    render(
      <CollaborationPane
        service={service}
        workspaceId="w1"
        experts={[]}
        teams={[
          { id: 'first', displayName: '第一小队', members: ['developer'] },
          { id: 'delivery', displayName: '交付小队', members: ['reviewer'] },
        ]}
        sessions={tasks}
        currentSessionId="running-task"
      />,
    );

    expect(screen.getByRole('button', { name: '交付小队' }).getAttribute('data-active')).toBe(
      'true',
    );
    expect(document.querySelector('[data-collaboration-task="running-task"]')).not.toBeNull();
  });

  it('搜索标题与摘要，不把未匹配任务留在目录中', async () => {
    const user = userEvent.setup();
    render(
      <CollaborationPane
        service={service}
        workspaceId="w1"
        experts={[]}
        teams={[{ id: 'delivery', displayName: '交付小队', members: ['developer'] }]}
        sessions={tasks}
      />,
    );

    await user.type(screen.getByRole('searchbox', { name: '搜索协作任务' }), '评审结果');
    expect(document.querySelector('[data-collaboration-task="running-task"]')).toBeNull();
    expect(document.querySelector('[data-collaboration-task="review-task"]')).not.toBeNull();
  });

  it('点击目录条目打开原任务会话', async () => {
    const user = userEvent.setup();
    const onOpenSession = vi.fn();
    render(
      <CollaborationPane
        service={service}
        workspaceId="w1"
        experts={[]}
        teams={[{ id: 'delivery', displayName: '交付小队', members: ['developer'] }]}
        sessions={tasks}
        onOpenSession={onOpenSession}
      />,
    );

    await user.click(document.querySelector('[data-collaboration-task="running-task"]')!);
    expect(onOpenSession).toHaveBeenCalledWith('running-task');
  });

  it('窄窗口任务目录保留可访问的打开与关闭状态', async () => {
    const user = userEvent.setup();
    render(
      <CollaborationPane
        service={service}
        workspaceId="w1"
        experts={[]}
        teams={[{ id: 'delivery', displayName: '交付小队', members: ['developer'] }]}
        sessions={tasks}
      />,
    );

    const trigger = screen.getByRole('button', { name: '打开任务目录' });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    await user.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    await user.click(screen.getByRole('button', { name: '关闭任务目录' }));
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });
});
