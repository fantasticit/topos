// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentAvatarProvider } from '@topos/ui/agent.js';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CollaborationPane } from '@/surface/CollaborationPane.js';
import { agentIdentitiesOf } from '@/surface/entry.js';
import type { CollaborationService } from '@/surface/model.js';

afterEach(cleanup);

const service: CollaborationService = {
  listAgents: vi.fn(async () => []),
  saveAgent: vi.fn(async () => undefined),
  removeAgent: vi.fn(async () => undefined),
  discoverLocal: vi.fn(async () => []),
  probeRemote: vi.fn(async () => ({ name: 'Remote', endpoint: 'https://127.0.0.1/a2a' })),
  saveTeam: vi.fn(async () => undefined),
  readTeam: vi.fn(async (_, name) => ({
    name,
    displayName: name,
    description: '协作目标',
    charter: '协作目标',
    leader: 'topos-coordinator',
    members: [],
  })),
  removeTeam: vi.fn(async () => undefined),
};

describe('智能体页面', () => {
  it('顶栏不展示没有行为实现的搜索操作', () => {
    render(<CollaborationPane service={service} workspaceId="w1" experts={[]} teams={[]} />);

    expect(screen.queryByRole('button', { name: '搜索协作内容' })).toBeNull();
  });

  it('可用状态使用紧凑 Tag，不被行内 span 布局拉伸', async () => {
    render(
      <CollaborationPane
        service={service}
        workspaceId="w1"
        experts={[]}
        agentIdentities={[{ id: 'member-a', displayName: '成员甲' }]}
        teams={[]}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Agent' }));
    await screen.findByText('可用');
    const sheet = readFileSync(
      path.resolve(
        path.dirname(fileURLToPath(import.meta.url)),
        '../../src/surface/collaboration-pane.module.css',
      ),
      'utf8',
    ).replace(/\/\*[\s\S]*?\*\//g, '');
    const statusRule = sheet.match(/\.statusTag\s*\{([^}]*)\}/u)?.[1] ?? '';

    expect(document.querySelector('.ant-tag')).not.toBeNull();
    expect(statusRule).toMatch(/justify-self:\s*start/u);
    expect(statusRule).toMatch(/width:\s*max-content/u);
  });

  it('本机 Agent 行的创建操作在亮色下不使用黑色主按钮', async () => {
    const localService: CollaborationService = {
      ...service,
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
    await userEvent.click(screen.getByRole('button', { name: '本机发现' }));

    expect(
      (await screen.findByRole('button', { name: '创建 Agent' })).classList.contains(
        'ant-btn-primary',
      ),
    ).toBe(false);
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
          writable: true,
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

    /*
     * **专家提及带上名字**：`@expert{id|名字}` 与 `agent` / `file` 同一种写法。
     *
     * 从前 `expert` 这一种在序列化那一刻就把名字丢了（只写 `@expert{id}`），于是下游
     * 任何一处想画成人读的芯片都无米可炊——归档列表、命令面板、资料库树上因此原样
     * 吐出 `@expert{local-claude-code}` 这样的内部记法。名字必须在写进事件时就带上，
     * 投影那一侧变不出它。
     */
    expect(onSummonTask).toHaveBeenCalledWith(
      { kind: 'team', id: 'delivery' },
      '@expert{developer|开发工程师}',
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
          writable: true,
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
          writable: true,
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

  it('小队目录使用成员身份头像并将未展示成员收进数量提示', async () => {
    const user = userEvent.setup();
    const catalogService: CollaborationService = {
      ...service,
      listAgents: vi.fn(async () => [
        {
          id: 'local-claude-code',
          displayName: 'Claude Code',
          description: '功能开发',
          instructions: '实现功能',
          expert: 'claude-developer',
          tools: [],
          writable: true,
          runtime: {
            kind: 'local-cli' as const,
            provider: 'claude-code' as const,
            command: 'claude',
          },
        },
        {
          id: 'local-codex',
          displayName: 'Codex',
          description: '代码评审',
          instructions: '评审代码',
          expert: 'codex-reviewer',
          tools: [],
          writable: true,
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
          { id: 'researcher', displayName: '研究员' },
          { id: 'designer', displayName: '设计师' },
          { id: 'tester', displayName: '测试工程师' },
        ]}
        teams={[
          {
            id: 'delivery',
            displayName: '交付小队',
            members: ['claude-developer', 'codex-reviewer', 'researcher', 'designer', 'tester'],
          },
        ]}
      />,
    );

    await waitFor(() => expect(catalogService.listAgents).toHaveBeenCalled());
    await user.click(screen.getByRole('button', { name: 'Agent 小队' }));

    const team = screen.getByRole('button', { name: '交付小队' });
    const heading = team.querySelector('[data-team-row="heading"]');
    expect(heading).not.toBeNull();
    expect(heading?.querySelector(':scope > strong')).not.toBeNull();
    expect(heading?.querySelector(':scope > [data-team-member-count]')).not.toBeNull();
    expect(heading?.querySelector(':scope > [data-team-avatar-stack]')).not.toBeNull();
    expect(team.querySelector('[data-team-agent-id="claude-developer"]')).not.toBeNull();
    expect(team.querySelector('[data-team-agent-id="codex-reviewer"]')).not.toBeNull();
    expect(team.querySelector('[data-team-agent-id="researcher"]')).not.toBeNull();
    expect(
      team.querySelector('[data-team-agent-id="claude-developer"] [data-agent-product-icon]'),
    ).not.toBeNull();
    expect(team.querySelector('[data-team-member-overflow="2"]')).not.toBeNull();

    await user.hover(team.querySelector('[data-team-agent-id="claude-developer"]') as HTMLElement);
    expect(await screen.findByRole('tooltip', { name: /Claude Code/ })).toBeTruthy();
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
          writable: true,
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

  it('工作区 Agent 的更多操作可以确认删除并刷新目录', async () => {
    const user = userEvent.setup();
    const removeAgent = vi.fn(async () => undefined);
    const listAgents = vi
      .fn<CollaborationService['listAgents']>()
      .mockResolvedValueOnce([
        {
          id: 'local-claude-code',
          expert: 'local-claude-code',
          displayName: 'Claude Code',
          description: '功能开发',
          instructions: '完成开发。',
          tools: [],
          writable: true,
          runtime: { kind: 'local-cli', provider: 'claude-code', command: 'claude' },
        },
      ])
      .mockResolvedValue([]);
    render(
      <CollaborationPane
        service={{ ...service, listAgents, removeAgent }}
        workspaceId="w1"
        experts={[]}
        teams={[]}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Agent' }));
    await user.click(await screen.findByRole('button', { name: 'Claude Code 更多操作' }));
    await user.click(await screen.findByRole('menuitem', { name: '删除 Agent' }));
    await user.click(screen.getByRole('button', { name: '确认删除' }));

    await waitFor(() => expect(removeAgent).toHaveBeenCalledWith('w1', 'local-claude-code'));
    await waitFor(() => expect(screen.queryByText('Claude Code')).toBeNull());
  });

  it('工作区小队可以读取原配置后编辑，并以稳定标识保存', async () => {
    const user = userEvent.setup();
    const saveTeam = vi.fn(async () => undefined);
    const readTeam = vi.fn(async () => ({
      name: 'delivery',
      displayName: '交付小队',
      description: '开发与评审',
      charter: '开发与评审',
      leader: 'topos-coordinator',
      members: [{ name: '开发工程师', expert: 'developer', writable: true }],
    }));
    render(
      <CollaborationPane
        service={{ ...service, readTeam, saveTeam }}
        workspaceId="w1"
        experts={[{ id: 'developer', displayName: '开发工程师' }]}
        teams={[
          {
            id: 'delivery',
            displayName: '交付小队',
            members: ['developer'],
            removable: true,
          },
        ]}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Agent 小队' }));
    await user.click(screen.getByRole('button', { name: '交付小队 更多操作' }));
    await user.click(await screen.findByRole('menuitem', { name: '编辑小队' }));
    expect(await screen.findByRole('heading', { name: '编辑 Agent 小队' })).toBeTruthy();
    const name = screen.getByRole('textbox', { name: '名称' });
    expect((name as HTMLInputElement).value).toBe('交付小队');
    /*
     * **回填是五项，不是一项。** 只断名称的话，目标、协调者、成员、写入权限里任意
     * 一项没填回来都不会红——而用户点开编辑看到的是一张半空的表，保存下去就把原配置
     * 抹了。写入权限尤其：它缺省是关的，回填漏掉等于把一个可写小队悄悄改成只读。
     */
    expect((screen.getByRole('textbox', { name: '协作目标' }) as HTMLTextAreaElement).value).toBe(
      '开发与评审',
    );
    expect(screen.getByRole('switch', { name: '允许执行成员修改文件，已开启' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '移除 开发工程师' })).toBeTruthy();
    await user.clear(name);
    await user.type(name, '新版交付小队');
    await user.click(screen.getByRole('button', { name: '保存更改' }));

    await waitFor(() =>
      expect(saveTeam).toHaveBeenCalledWith(
        'w1',
        expect.objectContaining({
          name: 'delivery',
          displayName: '新版交付小队',
          /*
           * 协调者与成员在表上不是可断言的控件（一位是文字、一位是列表项），
           * **它们回填了没有，判据是保存下去时还在不在**——那正是漏填会造成的伤害：
           * 点开编辑改一个名字，另存回去把协调者和成员一起抹了。
           */
          leader: 'topos-coordinator',
          members: [expect.objectContaining({ expert: 'developer', writable: true })],
        }),
      ),
    );
  });

  /*
   * **随应用提供的小队不摆删除入口。** 那半的闸是 `team.removable === true`，而此前
   * 每一条用例传的都是 `removable: true`——闸整个拆掉也没有一条会红。内置 Agent 那半
   * 有用例钉着，小队这半没有。
   */
  /*
   * **组建表单自己那几道闸。** 三件事此前一条用例都没有：必填缺一样时不发请求、
   * 协调者不许被自己移除、保存失败时把话原样摆出来而不是清空表单。
   * 最后一条是有代价的那一条：保存失败还清空，用户刚填的东西就没了。
   */
  it('名称或目标为空时不发保存请求，就地说清缺什么', async () => {
    const user = userEvent.setup();
    const saveTeam = vi.fn(async () => undefined);
    render(
      <CollaborationPane
        service={{ ...service, saveTeam }}
        workspaceId="w1"
        experts={[]}
        teams={[]}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Agent 小队' }));
    await user.click(screen.getByRole('button', { name: '组建 Agent 小队' }));
    await user.click(screen.getByRole('button', { name: '创建小队' }));

    expect(saveTeam).not.toHaveBeenCalled();
    expect(await screen.findByRole('alert')).toBeTruthy();
  });

  it('保存失败时保留已填内容，并把失败原因原样摆出来', async () => {
    const user = userEvent.setup();
    const saveTeam = vi.fn(async () => {
      throw new Error('工作区暂时不可写');
    });
    render(
      <CollaborationPane
        service={{ ...service, saveTeam }}
        workspaceId="w1"
        experts={[{ id: 'developer', displayName: '开发工程师' }]}
        teams={[]}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Agent 小队' }));
    await user.click(screen.getByRole('button', { name: '组建 Agent 小队' }));
    await user.type(screen.getByRole('textbox', { name: '名称' }), '交付小队');
    await user.type(screen.getByRole('textbox', { name: '协作目标' }), '开发与评审');
    await user.click(screen.getByRole('button', { name: '创建小队' }));

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('工作区暂时不可写');
    });
    // 表单还在，填过的东西一个字没丢——重填一遍是这条路上最恼人的收场。
    expect((screen.getByRole('textbox', { name: '名称' }) as HTMLInputElement).value).toBe(
      '交付小队',
    );
  });

  /**
   * **一个列表装两支来源**（`topos-agent-ia` D3）。
   *
   * 合并之后「Agent 小队」同时列着随应用提供的（`source: 'package'`）与工作区自己
   * 写的（`source: 'team-md'`）。两支的区别**不能只靠有没有那个「⋯」**——一处是
   * 标记、一处是操作入口在不在场（`rules/ux-design-principles.md` §2）。
   *
   * 断言落在 `data-team-origin` 上而不是标记上写的字：`no-presentation-assertion`
   * 不许断言文案，而"这一行被判成哪一支"正是要钉住的那件事。
   */
  it('随应用提供的小队与工作区小队各自标出来源', async () => {
    const user = userEvent.setup();
    render(
      <CollaborationPane
        service={service}
        workspaceId="w1"
        experts={[]}
        teams={[
          {
            id: 'builtin',
            displayName: '随应用提供的小队',
            members: [],
            source: 'package',
            removable: true,
          },
          {
            id: 'delivery',
            displayName: '交付小队',
            members: [],
            source: 'team-md',
            removable: true,
          },
        ]}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Agent 小队' }));

    const origins = [...document.querySelectorAll('[data-team-origin]')].map((node) =>
      node.getAttribute('data-team-origin'),
    );
    expect(origins).toEqual(['package', 'workspace']);
  });

  /**
   * **随应用提供的那一支连「⋯」都不摆，哪怕宿主说它可以被删掉。**
   *
   * `removable` 与「编辑得了吗」是两个问题：包那一支的 `removable` 说的是"卸载提供它
   * 的那个插件"，而它的正文住在包里、没有一份 `TEAM.md`（`team-rpc.ts` 的 `readTeam`
   * 注释记着这件事）。摆一个点下去必然落空的编辑，比不摆更糟。
   */
  it('随应用提供的小队即便可卸载也不摆更多操作', async () => {
    const user = userEvent.setup();
    render(
      <CollaborationPane
        service={service}
        workspaceId="w1"
        experts={[]}
        teams={[
          {
            id: 'builtin',
            displayName: '随应用提供的小队',
            members: [],
            source: 'package',
            removable: true,
          },
          {
            id: 'delivery',
            displayName: '交付小队',
            members: [],
            source: 'team-md',
            removable: true,
          },
        ]}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Agent 小队' }));

    expect(screen.queryByRole('button', { name: '随应用提供的小队 更多操作' })).toBeNull();
    expect(await screen.findByRole('button', { name: '交付小队 更多操作' })).toBeTruthy();
  });

  it('随应用提供的小队一个更多操作都没有', async () => {
    const user = userEvent.setup();
    render(
      <CollaborationPane
        service={service}
        workspaceId="w1"
        experts={[]}
        teams={[
          { id: 'builtin', displayName: '随应用提供的小队', members: [] },
          { id: 'delivery', displayName: '交付小队', members: [], removable: true },
        ]}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Agent 小队' }));

    expect(screen.queryByRole('button', { name: '随应用提供的小队 更多操作' })).toBeNull();
    // 同一屏上可删的那个照旧摆着——否则这条用例在"入口整个没渲染出来"时也会绿。
    expect(await screen.findByRole('button', { name: '交付小队 更多操作' })).toBeTruthy();
  });

  it('工作区小队可以确认删除并立即从目录移除', async () => {
    const user = userEvent.setup();
    const removeTeam = vi.fn(async () => undefined);
    render(
      <CollaborationPane
        service={{ ...service, removeTeam }}
        workspaceId="w1"
        experts={[]}
        teams={[{ id: 'delivery', displayName: '交付小队', members: [], removable: true }]}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Agent 小队' }));
    await user.click(screen.getByRole('button', { name: '交付小队 更多操作' }));
    await user.click(await screen.findByRole('menuitem', { name: '删除小队' }));
    await user.click(screen.getByRole('button', { name: '确认删除' }));

    await waitFor(() => expect(removeTeam).toHaveBeenCalledWith('w1', 'delivery'));
    expect(screen.queryByRole('button', { name: '交付小队' })).toBeNull();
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

  it('小队写入权限开关把开启状态交给自身主题样式', async () => {
    const user = userEvent.setup();
    render(<CollaborationPane service={service} workspaceId="w1" experts={[]} teams={[]} />);

    await user.click(screen.getByRole('button', { name: 'Agent 小队' }));
    await user.click(screen.getByRole('button', { name: '组建 Agent 小队' }));
    const toggle = screen.getByRole('switch', { name: /允许执行成员修改文件/ });
    expect(toggle.getAttribute('data-state')).toBe('off');

    await user.click(toggle);
    expect(toggle.getAttribute('data-state')).toBe('on');
  });

  /*
   * **开关自己要说得出当前是开还是关。**
   *
   * 上面那条用的是正则、只断 `data-state`：把可访问名称里的「，已关闭」整段删掉它照样
   * 绿——而屏幕阅读器读到的就只剩一个开关名，用户听不出它此刻是什么状态。
   * 常驻的那行文字是 `aria-hidden` 的，替不了这一格。
   */
  it('开关的可访问名称带着当前状态，切换后跟着变', async () => {
    const user = userEvent.setup();
    render(<CollaborationPane service={service} workspaceId="w1" experts={[]} teams={[]} />);

    await user.click(screen.getByRole('button', { name: 'Agent 小队' }));
    await user.click(screen.getByRole('button', { name: '组建 Agent 小队' }));
    const off = screen.getByRole('switch', { name: '允许执行成员修改文件，已关闭' });

    await user.click(off);

    expect(screen.getByRole('switch', { name: '允许执行成员修改文件，已开启' })).toBeTruthy();
  });

  it('身份索引不会覆盖小队组建页的协调能力与本机产品身份', async () => {
    const user = userEvent.setup();
    const localService: CollaborationService = {
      ...service,
      listAgents: vi.fn(async () => [
        {
          id: 'local-claude-code',
          displayName: 'Claude Code',
          description: '功能开发',
          instructions: '实现功能',
          expert: 'claude-developer',
          tools: [],
          writable: true,
          runtime: {
            kind: 'local-cli' as const,
            provider: 'claude-code' as const,
            command: 'claude',
          },
        },
        {
          id: 'local-codex',
          displayName: 'Codex',
          description: '代码评审',
          instructions: '评审代码',
          expert: 'codex-reviewer',
          tools: [],
          writable: true,
          runtime: { kind: 'local-cli' as const, provider: 'codex' as const, command: 'codex' },
        },
      ]),
    };
    render(
      <CollaborationPane
        service={localService}
        workspaceId="w1"
        experts={[]}
        agentIdentities={[
          { id: 'topos-coordinator', displayName: '主协调 Agent' },
          { id: 'claude-developer', displayName: 'Claude Code' },
          { id: 'codex-reviewer', displayName: 'Codex' },
        ]}
        teams={[]}
      />,
    );

    await waitFor(() => expect(localService.listAgents).toHaveBeenCalled());
    await user.click(screen.getByRole('button', { name: 'Agent 小队' }));
    await user.click(screen.getByRole('button', { name: '组建 Agent 小队' }));

    expect(screen.getByText('协调者')).toBeTruthy();
    const available = screen.getByRole('region', { name: '可添加的 Agent 列表' });
    expect(
      available.querySelector(
        '[data-agent-product-icon="claude-code"], [data-agent-product-icon="codex"]',
      ),
    ).not.toBeNull();
    expect(available.querySelectorAll('[data-agent-product-icon]')).toHaveLength(2);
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

describe('按运行时创建 Agent（UX-21）', () => {
  const LOCAL = [
    {
      provider: 'claude-code' as const,
      command: '/opt/bin/claude',
      displayName: 'Claude Code',
      version: '2.1.266',
    },
    {
      provider: 'codex' as const,
      command: '/opt/bin/codex',
      displayName: 'Codex',
      version: '0.5.3',
    },
  ];

  /**
   * antd 的 `Select` 把可访问性层与可见内容分成两处：`role="option"` 上是取值，
   * 看得见的那一行是 `.ant-select-item-option-content`。**这个细节只住在这两个函数里**
   * ——散在每条用例里，换一次组件库就得改十处。
   *
   * 判据必须落在**展开的选项**上：收起来的选择框自己也带着当前项的文本，
   * 拿整页去找会把"当前值"误当成"列表里有这一项"。
   */
  async function optionsOf(name: string): Promise<readonly HTMLElement[]> {
    await userEvent.click(screen.getByRole('combobox', { name }));
    await waitFor(() => {
      expect(document.querySelectorAll('.ant-select-item-option-content').length).toBeGreaterThan(
        0,
      );
    });
    return [...document.querySelectorAll<HTMLElement>('.ant-select-item-option-content')];
  }

  async function choose(name: string, option: RegExp) {
    const target = (await optionsOf(name)).find((one) => option.test(one.textContent ?? ''));
    if (target === undefined) {
      throw new Error(`选项不在列表里：${String(option)}`);
    }
    await userEvent.click(target);
  }

  function labelsOf(options: readonly HTMLElement[]): readonly string[] {
    return options.map((one) => one.textContent ?? '');
  }

  async function openEditor(target: CollaborationService) {
    render(<CollaborationPane service={target} workspaceId="w1" experts={[]} teams={[]} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Agent' }));
    await userEvent.click(await screen.findByRole('button', { name: /添加 Agent/ }));
    await screen.findByRole('combobox', { name: '运行时' });
  }

  async function fillIdentity() {
    await userEvent.type(screen.getByRole('textbox', { name: '显示名称' }), '评审');
    await userEvent.type(screen.getByRole('textbox', { name: '主要职责' }), '复核改动');
    await userEvent.type(screen.getByRole('textbox', { name: '行为指令' }), '只报阻断问题');
  }

  const discovered: CollaborationService = {
    ...service,
    listAgents: vi.fn(async () => []),
    discoverLocal: vi.fn(async () => LOCAL),
  };

  /*
   * **现状是：只能从"已有的另一个 Agent 档案"里借运行方式。**
   * 于是「我要一个跑在本机 Codex 上的评审员」这件事，只有在已经存在一个 Codex 档案时
   * 才做得到——而那个档案是本机发现流程的副产品。这条用例钉住"不依赖已有档案"。
   */
  it('本机扫描到的运行时直接可选，工作区一个 Agent 档案都没有也一样', async () => {
    await openEditor(discovered);

    expect(labelsOf(await optionsOf('运行时'))).toEqual([
      'Topos 内置运行时',
      '本机 Claude Code · 2.1.266',
      '本机 Codex · 0.5.3',
    ]);
  });

  it('一个本机命令行都没扫到时，内置运行时仍在列表里', async () => {
    await openEditor({ ...service, discoverLocal: vi.fn(async () => []) });

    expect(labelsOf(await optionsOf('运行时'))).toEqual(['Topos 内置运行时']);
  });

  /*
   * 覆盖项**只对本机命令行开放**：内置运行时与主对话共用同一份模型配置，
   * 在这里写一个模型名没有任何消费者。
   */
  it('内置运行时下模型不可编辑', async () => {
    await openEditor(discovered);

    expect(screen.getByRole('textbox', { name: '模型' })).toHaveProperty('disabled', true);
  });

  it('选中本机运行时后填写的模型与思考等级写进档案', async () => {
    const saveAgent = vi.fn(async () => undefined);
    await openEditor({ ...discovered, saveAgent });

    await choose('运行时', /本机 Codex/);
    await fillIdentity();
    await userEvent.type(screen.getByRole('textbox', { name: '模型' }), 'gpt-5-codex');
    await choose('思考等级', /^high$/);
    await userEvent.click(screen.getByRole('button', { name: '保存 Agent' }));

    await waitFor(() => {
      expect(saveAgent).toHaveBeenCalled();
    });
    expect((saveAgent.mock.calls as unknown as unknown[][])[0]?.[1]).toMatchObject({
      model: 'gpt-5-codex',
      effort: 'high',
      runtime: { kind: 'local-cli', provider: 'codex' },
    });
  });

  /*
   * Codex 没有 xhigh / max 两档。换过去之后必须落回"跟随配置"——
   * 保存一个会被静默忽略的值，用户以为自己设好了。
   */
  it('换到不支持该档位的运行时后，思考等级落回跟随配置', async () => {
    const saveAgent = vi.fn(async () => undefined);
    await openEditor({ ...discovered, saveAgent });

    await choose('运行时', /本机 Claude Code/);
    await choose('思考等级', /^max$/);
    await choose('运行时', /本机 Codex/);
    await fillIdentity();
    await userEvent.click(screen.getByRole('button', { name: '保存 Agent' }));

    await waitFor(() => {
      expect(saveAgent).toHaveBeenCalled();
    });
    expect(
      Object.hasOwn((saveAgent.mock.calls as unknown as unknown[][])[0]?.[1] ?? {}, 'effort'),
    ).toBe(false);
  });
});

describe('Agent 工作目录（UX-22）', () => {
  const LOCAL = [
    {
      provider: 'claude-code' as const,
      command: '/opt/bin/claude',
      displayName: 'Claude Code',
      version: '2.1.266',
    },
  ];
  const discovered: CollaborationService = {
    ...service,
    listAgents: vi.fn(async () => []),
    discoverLocal: vi.fn(async () => LOCAL),
  };

  async function openEditor(target: CollaborationService) {
    render(<CollaborationPane service={target} workspaceId="w1" experts={[]} teams={[]} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Agent' }));
    await userEvent.click(await screen.findByRole('button', { name: /添加 Agent/ }));
    await screen.findByRole('combobox', { name: '运行时' });
  }

  async function pickLocal() {
    await userEvent.click(screen.getByRole('combobox', { name: '运行时' }));
    await waitFor(() => {
      expect(document.querySelectorAll('.ant-select-item-option-content').length).toBeGreaterThan(
        0,
      );
    });
    const option = [
      ...document.querySelectorAll<HTMLElement>('.ant-select-item-option-content'),
    ].find((one) => /本机 Claude Code/.test(one.textContent ?? ''));
    await userEvent.click(option as HTMLElement);
  }

  /*
   * 实测：成员被拦在工作区根之外，一手文件一个都没读到，而那台机器没有审批入口。
   * 这一格就是那次事故的修法——它决定子进程起在哪儿。
   */
  it('选中本机运行时后填的工作目录写进档案', async () => {
    const saveAgent = vi.fn(async () => undefined);
    await openEditor({ ...discovered, saveAgent });
    await pickLocal();

    await userEvent.type(screen.getByRole('textbox', { name: '显示名称' }), '编码');
    await userEvent.type(screen.getByRole('textbox', { name: '主要职责' }), '实现功能');
    await userEvent.type(screen.getByRole('textbox', { name: '行为指令' }), '写完自测');
    await userEvent.type(screen.getByRole('textbox', { name: '工作目录' }), '/srv/code/project');
    /*
     * **一个目录不够**：实测那次任务同时要读代码仓与一个放在别处的 pptx，
     * 成员两个都够不着，四个工作项全部卡在第 1 步。这一格收的是一份清单。
     */
    await userEvent.type(
      screen.getByRole('textbox', { name: '额外可访问目录' }),
      '/srv/assets\n/srv/docs',
    );
    await userEvent.click(screen.getByRole('button', { name: '保存 Agent' }));

    await waitFor(() => {
      expect(saveAgent).toHaveBeenCalled();
    });
    expect((saveAgent.mock.calls as unknown as unknown[][])[0]?.[1]).toMatchObject({
      workdir: '/srv/code/project',
      extraDirs: ['/srv/assets', '/srv/docs'],
    });
  });

  it('内置运行时下这一格不可编辑', async () => {
    await openEditor(discovered);

    expect(screen.getByRole('textbox', { name: '工作目录' })).toHaveProperty('disabled', true);
  });

  /*
   * **文件够得着 ≠ 命令跑得动。** 前面两格解决的是目录范围；容器、包管理器、网络服务
   * 是命令类调用，由命令行自己的权限模型拦——而我们传的是"不弹窗"，一次拦下就是拒绝。
   *
   * 这一档由用户显式选，因此判据必须是**真的从表单里选中它**之后档案里有这一位。
   */
  it('选中放开档之后写进档案', async () => {
    const saveAgent = vi.fn(async () => undefined);
    await openEditor({ ...discovered, saveAgent });
    await pickLocal();

    await userEvent.type(screen.getByRole('textbox', { name: '显示名称' }), '运维');
    await userEvent.type(screen.getByRole('textbox', { name: '主要职责' }), '起服务');
    await userEvent.type(screen.getByRole('textbox', { name: '行为指令' }), '照做');
    await userEvent.click(screen.getByRole('combobox', { name: '本机执行档位' }));
    await waitFor(() => {
      expect(document.querySelectorAll('.ant-select-item-option-content').length).toBeGreaterThan(
        0,
      );
    });
    const loose = [
      ...document.querySelectorAll<HTMLElement>('.ant-select-item-option-content'),
    ].find((one) => /不限制/.test(one.textContent ?? ''));
    await userEvent.click(loose as HTMLElement);
    await userEvent.click(screen.getByRole('button', { name: '保存 Agent' }));

    await waitFor(() => {
      expect(saveAgent).toHaveBeenCalled();
    });
    expect((saveAgent.mock.calls as unknown as unknown[][])[0]?.[1]).toMatchObject({
      access: 'unrestricted',
    });
  });

  /*
   * **不选就不写这个键**：不写与写缺省档行为相同，而不写让"用户显式选过放开档"
   * 在数据上看得出来。
   */
  it('没选放开档时档案里没有这一位', async () => {
    const saveAgent = vi.fn(async () => undefined);
    await openEditor({ ...discovered, saveAgent });
    await pickLocal();

    await userEvent.type(screen.getByRole('textbox', { name: '显示名称' }), '编码');
    await userEvent.type(screen.getByRole('textbox', { name: '主要职责' }), '实现功能');
    await userEvent.type(screen.getByRole('textbox', { name: '行为指令' }), '写完自测');
    await userEvent.click(screen.getByRole('button', { name: '保存 Agent' }));

    await waitFor(() => {
      expect(saveAgent).toHaveBeenCalled();
    });
    expect(
      Object.hasOwn((saveAgent.mock.calls as unknown as unknown[][])[0]?.[1] ?? {}, 'access'),
    ).toBe(false);
  });
});

describe('工作目录用系统选择器选', () => {
  const discovered: CollaborationService = {
    ...service,
    listAgents: vi.fn(async () => []),
    discoverLocal: vi.fn(async () => [
      {
        provider: 'claude-code' as const,
        command: '/opt/bin/claude',
        displayName: 'Claude Code',
        version: '2.1.266',
      },
    ]),
  };

  async function openEditor(pickFolder?: () => Promise<string | undefined>) {
    render(
      <CollaborationPane
        service={discovered}
        workspaceId="w1"
        experts={[]}
        teams={[]}
        {...(pickFolder === undefined ? {} : { onPickFolder: pickFolder })}
      />,
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Agent' }));
    await userEvent.click(await screen.findByRole('button', { name: /添加 Agent/ }));
    await screen.findByRole('combobox', { name: '运行时' });
    await userEvent.click(screen.getByRole('combobox', { name: '运行时' }));
    await waitFor(() => {
      expect(document.querySelectorAll('.ant-select-item-option-content').length).toBeGreaterThan(
        0,
      );
    });
    const option = [
      ...document.querySelectorAll<HTMLElement>('.ant-select-item-option-content'),
    ].find((one) => /本机 Claude Code/.test(one.textContent ?? ''));
    await userEvent.click(option as HTMLElement);
  }

  /*
   * 手打一个绝对路径是这张表上最容易打错、也最难自查的一格——错一个字要到派活那一刻
   * 才知道。系统选择器把它变成一次点击。
   */
  it('选完之后路径回填进工作目录', async () => {
    await openEditor(async () => '/srv/code/project');

    await userEvent.click(screen.getByRole('button', { name: '选择工作目录' }));

    await waitFor(() => {
      expect(screen.getByRole('textbox', { name: '工作目录' })).toHaveProperty(
        'value',
        '/srv/code/project',
      );
    });
  });

  it('用户取消选择时保留原值', async () => {
    await openEditor(async () => undefined);

    await userEvent.type(screen.getByRole('textbox', { name: '工作目录' }), '/srv/old');
    await userEvent.click(screen.getByRole('button', { name: '选择工作目录' }));

    await waitFor(() => {
      expect(screen.getByRole('textbox', { name: '工作目录' })).toHaveProperty('value', '/srv/old');
    });
  });

  /*
   * **宿主给不出选择器时不摆这个按钮**（浏览器里就是这样：`showDirectoryPicker` 拿不到
   * 绝对路径）。摆一个点了没反应的按钮比不摆更糟。
   */
  it('宿主没有目录选择能力时不出现这个按钮', async () => {
    await openEditor();

    expect(screen.queryByRole('button', { name: '选择工作目录' })).toBeNull();
  });
});
