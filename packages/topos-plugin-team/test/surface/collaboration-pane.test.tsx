// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentAvatarProvider } from '@topos/ui/agent.js';
import type {
  AgentCatalogSlotProps,
  AgentRuntimeOption,
  TeamCatalogSlotProps,
} from '@topos/ui/surface.js';
import { CollaborationPane } from '@/surface/CollaborationPane.js';
import { agentIdentitiesOf } from '@/surface/entry.js';
import type { AgentProfile } from '@/agent-profile.js';
import type { CollaborationService } from '@/surface/model.js';
import { paneActionKey, paneTab } from '../support/pane-tabs';

afterEach(cleanup);

const service: CollaborationService = {
  listAgents: vi.fn(async () => []),
  saveAgent: vi.fn(async () => undefined),
  removeAgent: vi.fn(async () => undefined),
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
  it('仅团队启用时没有运行时页签，也不渲染外部配置', () => {
    render(
      <CollaborationPane
        service={service}
        workspaceId="w1"
        experts={[]}
        teams={[]}
        externalEnabled={false}
        externalAgents={<p data-testid="external-center">外部档案</p>}
      />,
    );
    expect(paneTab('catalog')).not.toBeNull();
    expect(paneTab('teams')).not.toBeNull();
    expect(document.querySelector('[data-tab="external"]')).toBeNull();
    expect(screen.queryByTestId('external-center')).toBeNull();
  });

  it('仅运行时启用时只保留运行时配置，不读取团队目录', () => {
    const listAgents = vi.fn(async () => []);
    render(
      <CollaborationPane
        service={{ ...service, listAgents }}
        workspaceId="w1"
        experts={[]}
        teams={[]}
        teamEnabled={false}
        externalAgents={<p data-testid="external-center">外部档案</p>}
      />,
    );
    expect(document.querySelector('[data-tab="catalog"]')).toBeNull();
    expect(document.querySelector('[data-tab="teams"]')).toBeNull();
    expect(paneTab('external')).not.toBeNull();
    expect(screen.getByTestId('external-center')).not.toBeNull();
    expect(screen.queryByRole('button', { name: '接入远程' })).toBeNull();
    expect(listAgents).not.toHaveBeenCalled();
  });

  it('停用当前页签对应的插件后切到仍可用的页签', () => {
    const view = render(
      <CollaborationPane service={service} workspaceId="w1" experts={[]} teams={[]} />,
    );
    fireEvent.click(paneTab('external'));
    view.rerender(
      <CollaborationPane
        service={service}
        workspaceId="w1"
        experts={[]}
        teams={[]}
        externalEnabled={false}
      />,
    );
    expect(document.querySelector('[data-tab="external"]')).toBeNull();
    expect(document.querySelector('[data-collaboration-view="catalog"]')).not.toBeNull();
  });

  it('停用团队插件后从小队页签切到运行时，创建动作随之消失', () => {
    const view = render(
      <CollaborationPane service={service} workspaceId="w1" experts={[]} teams={[]} />,
    );
    fireEvent.click(paneTab('teams'));
    view.rerender(
      <CollaborationPane
        service={service}
        workspaceId="w1"
        experts={[]}
        teams={[]}
        teamEnabled={false}
        externalAgents={<p data-testid="external-center">外部档案</p>}
      />,
    );
    expect(document.querySelector('[data-tab="teams"]')).toBeNull();
    expect(screen.getByTestId('external-center')).not.toBeNull();
    expect(document.querySelector('[data-pane-action]')).toBeNull();
  });

  it('插件重新启用后保持停用期间切换到的可用页签', () => {
    const view = render(
      <CollaborationPane service={service} workspaceId="w1" experts={[]} teams={[]} />,
    );
    fireEvent.click(paneTab('teams'));
    view.rerender(
      <CollaborationPane
        service={service}
        workspaceId="w1"
        experts={[]}
        teams={[]}
        teamEnabled={false}
      />,
    );
    expect(paneTab('external').closest('[role="tab"]')?.getAttribute('aria-selected')).toBe('true');
    view.rerender(<CollaborationPane service={service} workspaceId="w1" experts={[]} teams={[]} />);
    expect(paneTab('external').closest('[role="tab"]')?.getAttribute('aria-selected')).toBe('true');
  });

  it('团队目录请求在插件停用后失败时不污染运行时页', async () => {
    let rejectRequest: (reason: Error) => void = () => {
      throw new Error('请求尚未开始');
    };
    const listAgents = vi.fn(
      () =>
        new Promise<AgentProfile[]>((_, reject) => {
          rejectRequest = reject;
        }),
    );
    const view = render(
      <CollaborationPane
        service={{ ...service, listAgents }}
        workspaceId="w1"
        experts={[]}
        teams={[]}
      />,
    );
    await waitFor(() => expect(listAgents).toHaveBeenCalledOnce());
    view.rerender(
      <CollaborationPane
        service={{ ...service, listAgents }}
        workspaceId="w1"
        experts={[]}
        teams={[]}
        teamEnabled={false}
      />,
    );
    await act(async () => rejectRequest(new Error('目录暂不可用')));
    expect(screen.queryByText('目录暂不可用')).toBeNull();
    expect(paneTab('external').closest('[role="tab"]')?.getAttribute('aria-selected')).toBe('true');
  });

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

    await waitFor(() => expect(paneTab('catalog').getAttribute('data-count')).toBe('2'));
  });

  /**
   * **「Agent 运行时」那一档的配置面由宿主递进来。**
   *
   * 它住在 `@topos/app`（`external.*` 那套端口在那儿），而这一屏是插件的——插件不许
   * 反向引用宿主。于是走 `preview.seam` 那条样板：留一个位置，提供方由宿主传，
   * **不接的结果是明确的降级而不是错误**：那一档只剩「远程连接」，仍然做得成事。
   */
  it('宿主给的Agent 运行时配置面摆在那一档里，不给即那一档只剩接入远程', () => {
    const view = render(
      <CollaborationPane
        service={service}
        workspaceId="w1"
        experts={[]}
        teams={[]}
        externalAgents={<p data-testid="external-center">外部档案</p>}
      />,
    );

    fireEvent.click(paneTab('external'));
    expect(screen.getByTestId('external-center')).not.toBeNull();
    expect(screen.getByRole('button', { name: '接入远程' })).not.toBeNull();

    view.unmount();
    render(<CollaborationPane service={service} workspaceId="w1" experts={[]} teams={[]} />);
    fireEvent.click(paneTab('external'));
    expect(screen.queryByTestId('external-center')).toBeNull();
    // 宿主不给那一块时这一档仍做得成事：接入远程那条路还在，不是一处错误。
    expect(screen.getByRole('button', { name: '接入远程' })).not.toBeNull();
  });

  /**
   * **两张创建表单现在是弹窗，而且身后那一屏不被顶掉**（`topos-agent-modal-builders` D3）。
   *
   * **这推翻了本批早先那一条「各档的流程铺在正文里」。** 当时那条裁决的前提是
   * 这一屏有一条竖排导航，流程铺开之后用户仍看得见自己在哪；竖排导航换成页签之后
   * 前提就没了——**表单一铺开，页签整条消失**。
   *
   * 断言落在**两者同时在场**上：只断“出了一个 dialog”的话，一个把页签也一并拆掉的
   * 实现照样绿，而那正是这一次要修的病。
   */
  it('两张创建表单都是弹窗，开着时页签还在', async () => {
    const user = userEvent.setup();
    render(
      <CollaborationPane
        service={service}
        workspaceId="w1"
        experts={[]}
        teams={[{ id: 'delivery', displayName: '交付小队', members: ['developer'] }]}
      />,
    );

    expect(screen.queryByRole('dialog')).toBeNull();

    await user.click(screen.getByRole('button', { name: /添加 Agent/ }));
    expect(
      document.querySelector('[data-collaboration-view="custom"]')?.closest('.ant-modal'),
    ).toBeInstanceOf(HTMLElement);
    expect(paneTab('catalog')).toBeInstanceOf(HTMLElement);

    await user.click(screen.getByRole('button', { name: /取\s*消/ }));
    await user.click(paneTab('teams'));
    await user.click(screen.getByRole('button', { name: '组建 Agent 小队' }));
    expect(
      document.querySelector('[data-collaboration-view="team-builder"]')?.closest('.ant-modal'),
    ).toBeInstanceOf(HTMLElement);
    expect(paneTab('teams')).toBeInstanceOf(HTMLElement);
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
          onSummonTask={vi.fn()}
        />
      </AgentAvatarProvider>,
    );

    await user.click(paneTab('teams'));
    const row = screen.getByRole('button', { name: longName });
    await waitFor(() => expect(row.querySelector('[data-agent-avatar="image"]')).not.toBeNull());
    await user.hover(row.querySelector('[data-team-name]') as Element);
    expect(await screen.findByRole('tooltip', { name: longName })).toBeTruthy();
  });

  /**
   * **名单里那几张脸按运行时退到自己的品牌标志，而且两家各是各的。**
   *
   * **这一条从前是在「Agent → 本工作区」那张表上断的**，那张表整个撤了
   * （`topos-agent-modal-builders` D2）。另半截“资产头像优先”跟着搬去了宿主那片网格，
   * 由那一侧自己的用例守；还立得住的是小队目录里那一串成员头像——它们仍走
   * `AgentFace`。两家各断一条：只断一家的话，一个把所有命令行画成同一枚图标的
   * 实现照样绿，而那正是这一档图标存在的理由。
   */
  it('小队名单为 Claude Code 与 Codex 各画自己的产品图标', async () => {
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
            provider: 'claude' as const,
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
      <CollaborationPane
        service={catalogService}
        workspaceId="w1"
        experts={[]}
        teams={[
          {
            id: 'delivery',
            displayName: '交付小队',
            members: ['claude-developer', 'codex-reviewer'],
          },
        ]}
      />,
    );
    await waitFor(() => expect(catalogService.listAgents).toHaveBeenCalled());

    await user.click(paneTab('teams'));

    await waitFor(() =>
      expect(document.querySelector('[data-agent-product-icon="claude"]')).not.toBeNull(),
    );
    expect(document.querySelector('[data-agent-product-icon="codex"]')).not.toBeNull();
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
            provider: 'claude' as const,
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
    await user.click(paneTab('teams'));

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

  /**
   * **改这一位的入口现在是宿主那片网格递回来的那个动作**（D2）。
   *
   * 它从前是「本工作区」那张表上的「⋯ → 编辑 Agent」，那张表整个撤了。
   * **判据与动作合在一格**（`AgentCatalogSlotProps.editActionOf`）：给得出函数即那张卡上
   * 摆编辑，给不出即不摆——随应用提供的那些正文住在包里，改不动。
   */
  it('编辑动作只发给自建的那几位，点下去回填表单并以稳定标识保存', async () => {
    const user = userEvent.setup();
    const saveAgent = vi.fn<CollaborationService['saveAgent']>(async () => undefined);
    let slot: AgentCatalogSlotProps | undefined;
    const catalogService: CollaborationService = {
      ...service,
      saveAgent,
      listAgents: vi.fn(async () => [
        {
          id: 'claude-developer',
          displayName: 'Claude Code',
          description: '功能开发与重构',
          instructions: '实现后报告验证结果',
          expert: 'claude-developer',
          tools: ['Read', 'Write', 'Bash'],
          writable: true,
          runtime: {
            kind: 'local-cli' as const,
            provider: 'claude' as const,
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
        agentCatalog={(props) => {
          slot = props;
          return <div data-testid="agent-grid" />;
        }}
      />,
    );
    await waitFor(() => expect(catalogService.listAgents).toHaveBeenCalled());

    // 随应用提供的那一张：它不在这个工作区的档案里，因此给不出编辑动作。
    expect(slot?.editActionOf?.({ id: 'builtin-reviewer' })).toBeUndefined();
    const edit = slot?.editActionOf?.({ id: 'claude-developer' });
    expect(typeof edit).toBe('function');

    edit?.();

    const name = await screen.findByRole('textbox', { name: '显示名称' });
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
          id: 'claude-developer',
          expert: 'claude-developer',
          displayName: 'Claude Code 开发',
        }),
      ),
    );
  });

  it('从团队目录的人物信息解析成员中文名', () => {
    expect(
      agentIdentitiesOf([
        {
          kind: 'group',
          provider: 'expert-package',
          id: 'delivery',
          lead: 'coordinator',
          members: ['developer'],
          people: { developer: { displayName: '开发工程师' } },
        },
      ]),
    ).toEqual([{ id: 'developer', displayName: '开发工程师' }]);
  });

  /**
   * **删这一位同理走那片网格递回来的动作**，并且**删完要叫目录重取一次**。
   *
   * 重取那一笔不是装饰：那片网格是宿主按 `summon.list` 画的，而那份清单没有推送。
   * 少了它，用户确认删除之后那张卡还在屏幕上，而没有任何一处说得出为什么。
   */
  it('删除动作只发给自建的那几位，执行完让目录重取一次', async () => {
    const removeAgent = vi.fn(async () => undefined);
    let slot: AgentCatalogSlotProps | undefined;
    const listAgents = vi
      .fn<CollaborationService['listAgents']>()
      .mockResolvedValueOnce([
        {
          id: 'claude-developer',
          expert: 'claude-developer',
          displayName: 'Claude Code',
          description: '功能开发',
          instructions: '完成开发。',
          tools: [],
          writable: true,
          runtime: { kind: 'local-cli', provider: 'claude', command: 'claude' },
        },
      ])
      .mockResolvedValue([]);
    render(
      <CollaborationPane
        service={{ ...service, listAgents, removeAgent }}
        workspaceId="w1"
        experts={[{ id: 'builtin-reviewer', displayName: '内置评审' }]}
        teams={[]}
        agentCatalog={(props) => {
          slot = props;
          return <div data-testid="agent-grid" />;
        }}
      />,
    );
    await waitFor(() => expect(listAgents).toHaveBeenCalled());
    await waitFor(() => expect(slot?.removeActionOf?.({ id: 'claude-developer' })).toBeDefined());
    const before = slot?.revision;

    expect(slot?.removeActionOf?.({ id: 'builtin-reviewer' })).toBeUndefined();
    await slot?.removeActionOf?.({ id: 'claude-developer' })?.();

    expect(removeAgent).toHaveBeenCalledWith('w1', 'claude-developer');
    await waitFor(() => expect(slot?.revision).not.toBe(before));
    expect(slot?.removeActionOf?.({ id: 'claude-developer' })).toBeUndefined();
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

    await user.click(paneTab('teams'));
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

  /**
   * **展示面那三格真的写进配置，也真的回填**（`topos-agent-ia` 第 5 步）。
   *
   * 「能力介绍」「擅长领域」「试试这样问我」决定这个小队在目录卡片与召唤选择器里
   * 怎么被读到（`SummonCard.displayDescription` / `tags` / `quickPrompts`）。
   * 它们是 `TEAM.md` frontmatter 里早就认得的键，缺的一直是表单上这三格——
   * **不写进 `TeamDraft` 的话，表单填了也只是停在界面上**，保存下去一个字都不带。
   *
   * 断言落在「保存时发出去的那份配置」与「点开编辑时控件里的值」两头，
   * 不落在控件长什么样。
   */
  it('能力介绍、擅长领域与「试试这样问我」写得进配置，也回填得回来', async () => {
    const user = userEvent.setup();
    const saveTeam = vi.fn(async () => undefined);
    const readTeam = vi.fn(async () => ({
      name: 'delivery',
      displayName: '交付小队',
      description: '开发与评审',
      charter: '开发与评审',
      displayDescription: '上线前把关改动范围',
      tags: ['发布', '复核'],
      quickPrompts: ['帮我复核这次发布'],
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
            source: 'team-md',
            removable: true,
          },
        ]}
      />,
    );

    await user.click(paneTab('teams'));
    await user.click(screen.getByRole('button', { name: '交付小队 更多操作' }));
    await user.click(await screen.findByRole('menuitem', { name: '编辑小队' }));
    await screen.findByRole('heading', { name: '编辑 Agent 小队' });

    // 三格都回填了：少一格的现象是用户点开编辑、保存，那一格被悄悄抹掉。
    expect((screen.getByRole('textbox', { name: '能力介绍' }) as HTMLTextAreaElement).value).toBe(
      '上线前把关改动范围',
    );
    // 「擅长领域」仍是标签格，回填的是已选中的那几枚，按各自的可访问标题定位。
    expect(screen.getByTitle('发布')).toBeTruthy();
    expect(screen.getByTitle('复核')).toBeTruthy();
    /*
     * 「试试这样问我」已经是多行输入（`topos-agent-squad-ux` UX-03）：那几句是句子
     * 不是标签，回填成一行一个输入框。增删与空行那几条另有一组用例。
     */
    expect(
      (screen.getByRole('textbox', { name: '第 1 条示例问题' }) as HTMLInputElement).value,
    ).toBe('帮我复核这次发布');

    const blurb = screen.getByRole('textbox', { name: '能力介绍' });
    await user.clear(blurb);
    await user.type(blurb, '上线前把关改动范围与回归面');
    await user.click(screen.getByRole('button', { name: '保存更改' }));

    await waitFor(() =>
      expect(saveTeam).toHaveBeenCalledWith(
        'w1',
        expect.objectContaining({
          name: 'delivery',
          displayDescription: '上线前把关改动范围与回归面',
          tags: ['发布', '复核'],
          quickPrompts: ['帮我复核这次发布'],
        }),
      ),
    );
  });

  /**
   * **一格都没填时那三栏不写出去。**
   *
   * `TEAM.md` 那一侧「缺席即缺席」：空表与没写不是一回事（`types.ts` 上
   * `quickPrompts` 那条注释）。表单交一份空表上去，写回盘上就多出三行空的，
   * 而它们此后每一次往返都在。
   */
  it('展示面那三格没填时，发出去的配置里就没有这三栏', async () => {
    const user = userEvent.setup();
    const saveTeam = vi.fn(async () => undefined);
    render(
      <CollaborationPane
        service={{ ...service, saveTeam }}
        workspaceId="w1"
        experts={[{ id: 'developer', displayName: '开发工程师' }]}
        teams={[]}
      />,
    );

    await user.click(paneTab('teams'));
    await user.click(screen.getByRole('button', { name: '组建 Agent 小队' }));
    await user.type(screen.getByRole('textbox', { name: '名称' }), '交付小队');
    await user.type(screen.getByRole('textbox', { name: '协作目标' }), '开发与评审');
    await user.click(screen.getByRole('button', { name: '创建小队' }));

    await waitFor(() => expect(saveTeam).toHaveBeenCalled());
    const [, draft] = (saveTeam.mock.calls as unknown as [string, Record<string, unknown>][]).at(
      0,
    ) as [string, Record<string, unknown>];
    expect('displayDescription' in draft).toBe(false);
    expect('tags' in draft).toBe(false);
    expect('quickPrompts' in draft).toBe(false);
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

    await user.click(paneTab('teams'));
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

    await user.click(paneTab('teams'));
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

    await user.click(paneTab('teams'));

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

    await user.click(paneTab('teams'));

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

    await user.click(paneTab('teams'));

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

    await user.click(paneTab('teams'));
    await user.click(screen.getByRole('button', { name: '交付小队 更多操作' }));
    await user.click(await screen.findByRole('menuitem', { name: '删除小队' }));
    await user.click(screen.getByRole('button', { name: '确认删除' }));

    await waitFor(() => expect(removeTeam).toHaveBeenCalledWith('w1', 'delivery'));
    expect(screen.queryByRole('button', { name: '交付小队' })).toBeNull();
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

    await user.click(paneTab('teams'));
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

    await user.click(paneTab('teams'));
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

    await user.click(paneTab('teams'));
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
            provider: 'claude' as const,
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
    await user.click(paneTab('teams'));
    await user.click(screen.getByRole('button', { name: '组建 Agent 小队' }));

    expect(screen.getByText('协调者')).toBeTruthy();
    const available = screen.getByRole('region', { name: '可添加的 Agent 列表' });
    expect(
      available.querySelector(
        '[data-agent-product-icon="claude"], [data-agent-product-icon="codex"]',
      ),
    ).not.toBeNull();
    expect(available.querySelectorAll('[data-agent-product-icon]')).toHaveLength(2);
  });
});

describe('按运行时创建 Agent（UX-21）', () => {
  const RUNTIMES = [
    { id: 'claude', name: 'Claude Code', provider: 'claude', command: '/opt/bin/claude' },
    { id: 'codex', name: 'Codex', provider: 'codex', command: '/opt/bin/codex' },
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

  async function openEditor(
    target: CollaborationService,
    runtimes: readonly AgentRuntimeOption[] = RUNTIMES,
  ) {
    render(
      <CollaborationPane
        service={target}
        workspaceId="w1"
        experts={[]}
        teams={[]}
        runtimes={runtimes}
      />,
    );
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
  };

  /*
   * **运行时直接可选，不依赖工作区里已有的 Agent 档案。**
   * 此前这张表列的是别的 Agent 档案，用户挑一个再借走它的 `runtime`；于是
   * 「我要一个跑在 Codex 上的评审员」只有在已经存在一个 Codex 档案时才做得到。
   */
  it('那一档配着的运行时直接可选，工作区一个 Agent 档案都没有也一样', async () => {
    await openEditor(discovered);

    expect(labelsOf(await optionsOf('运行时'))).toEqual([
      'Topos 内置运行时',
      'Claude Code · /opt/bin/claude',
      'Codex · /opt/bin/codex',
    ]);
  });

  it('一个运行时都没配时，内置运行时仍在列表里', async () => {
    await openEditor(discovered, []);

    expect(labelsOf(await optionsOf('运行时'))).toEqual(['Topos 内置运行时']);
  });

  /**
   * **这是整件事的实质：那一页配的东西，创建 Agent 时真的生效。**
   *
   * 用户在「Agent 运行时」那一档把 Codex 的程序路径改成另一个，创建 Agent 时选中它
   * 并保存，落进档案的就该是新的那个。从前这张表来自这一屏自己那次本机扫描，
   * 那一页改了什么它一概不知道——那一页配的路径与模型，这边一个字都用不上。
   */
  it('那一页改了程序路径与模型，保存进档案的就是新的那个', async () => {
    const saveAgent = vi.fn(async () => undefined);
    await openEditor({ ...discovered, saveAgent }, [
      {
        id: 'codex',
        name: 'Codex',
        provider: 'codex',
        command: '/opt/homebrew/bin/codex',
        model: 'gpt-6-astra',
      },
    ]);

    await choose('运行时', /Codex/);
    await fillIdentity();
    await userEvent.click(screen.getByRole('button', { name: '保存 Agent' }));

    await waitFor(() => {
      expect(saveAgent).toHaveBeenCalled();
    });
    expect((saveAgent.mock.calls as unknown as unknown[][])[0]?.[1]).toMatchObject({
      model: 'gpt-6-astra',
      runtime: {
        kind: 'local-cli',
        provider: 'codex',
        command: '/opt/homebrew/bin/codex',
      },
    });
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

    await choose('运行时', /Codex/);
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

    await choose('运行时', /Claude Code/);
    await choose('思考等级', /^max$/);
    await choose('运行时', /Codex/);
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
  const RUNTIMES: readonly AgentRuntimeOption[] = [
    { id: 'claude', name: 'Claude Code', provider: 'claude', command: '/opt/bin/claude' },
  ];
  const discovered: CollaborationService = {
    ...service,
    listAgents: vi.fn(async () => []),
  };

  async function openEditor(target: CollaborationService) {
    render(
      <CollaborationPane
        service={target}
        workspaceId="w1"
        experts={[]}
        teams={[]}
        runtimes={RUNTIMES}
      />,
    );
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
    ].find((one) => /Claude Code/.test(one.textContent ?? ''));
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
  };

  async function openEditor(pickFolder?: () => Promise<string | undefined>) {
    render(
      <CollaborationPane
        service={discovered}
        workspaceId="w1"
        experts={[]}
        teams={[]}
        runtimes={[
          { id: 'claude', name: 'Claude Code', provider: 'claude', command: '/opt/bin/claude' },
        ]}
        {...(pickFolder === undefined ? {} : { onPickFolder: pickFolder })}
      />,
    );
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
    ].find((one) => /Claude Code/.test(one.textContent ?? ''));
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

/**
 * **宿主递进来的那两块也归这一屏的版式管。**
 *
 * 「Agent 包目录」与「Agent 运行时配置面」住在宿主那一侧（端口在那儿），经
 * `agentCatalog` / `externalAgents` 两个位置插进来。它们原本各自住在一个自带内边距的
 * 页面里，搬到这一屏之后是**裸插进 `.content` 的**——四边一点留白都没有，卡片直接顶到
 * 面板边缘。用户报的两处「没有边距」是同一个根因。
 *
 * 判据不落在「内边距是多少」上，而落在**「它与这一屏自有的视图是不是同一种壳」**：
 * 数值可以改，"外来的那块与自家的那块版式不同"不可以。
 */
describe('宿主递进来的两块内容', () => {
  /**
   * 拿这一屏**自有**视图的壳当尺子：它身上那个类正是给内边距的那一个
   * （`.view`）。判「外来那块的壳带不带同一个类」，而不是判「内边距是多少」——
   * 数值以后可以调，"外来的与自家的版式不同"不可以。
   */
  function ownViewClass(): string {
    /* 参照物单独取一次并当场卸掉：落地档是「Agent」，`teams` 那个视图不在场。 */
    const probe = render(
      <CollaborationPane service={service} workspaceId="w1" experts={[]} teams={[]} />,
    );
    fireEvent.click(paneTab('teams'));
    const own = document.querySelector('[data-collaboration-view="teams"]');
    const token = own?.className.split(/\s+/u).find((one) => one !== '');
    probe.unmount();
    if (token === undefined) {
      throw new Error('找不到可对照的自有视图');
    }
    return token;
  }

  function shellClassesOf(node: Element | null): readonly string[] {
    const shell = node?.closest('[data-collaboration-view]');
    return shell === null || shell === undefined ? [] : [...shell.classList];
  }

  it('Agent 包目录与这一屏自有的视图共用同一种壳', async () => {
    const reference = ownViewClass();
    render(
      <CollaborationPane
        service={service}
        workspaceId="w1"
        experts={[]}
        teams={[]}
        agentCatalog={() => <div data-testid="catalog-slot" />}
      />,
    );

    /*
     * `findBy` 不是 `getBy`：那片网格现在要等 `team.agents.list` 落地才画
     * （否则运行时的影子卡会先闪一下，见「Agent 档案取回来之前不渲染那片网格」）。
     */
    expect(shellClassesOf(await screen.findByTestId('catalog-slot'))).toContain(reference);
  });

  it('Agent 运行时配置面也共用同一种壳', async () => {
    const reference = ownViewClass();
    render(
      <CollaborationPane
        service={service}
        workspaceId="w1"
        experts={[]}
        teams={[]}
        externalAgents={<div data-testid="external-slot" />}
      />,
    );

    await userEvent.click(paneTab('external'));

    expect(shellClassesOf(screen.getByTestId('external-slot'))).toContain(reference);
  });
});

/**
 * **接入远程收进弹窗**（`topos-agent-squad-ux` UX-04 / UX-05）。
 *
 * 用户原话：「这里应该是……在外部 agent 加一个【接入远程】按钮，点击后弹窗接入远程」。
 * 那一档的主线是照看已经装在这台机器上的命令行 Agent；接一个新的远程服务是一次性动作，
 * 铺开占了半屏。
 *
 * 断言落在**结构与状态**上：那张表在不在场、四步在不在弹窗里、失败原因回没回到弹窗里、
 * 关掉再打开时那四步回没回到起点。
 */
describe('接入远程 Agent 走弹窗', () => {
  it('那一档缺省只剩配置面，点「接入远程」才开出那张表', async () => {
    const user = userEvent.setup();
    render(
      <CollaborationPane
        service={service}
        workspaceId="w1"
        experts={[]}
        teams={[]}
        externalAgents={<div data-testid="external-center" />}
      />,
    );

    await user.click(paneTab('external'));
    expect(screen.getByTestId('external-center')).not.toBeNull();
    expect(document.querySelector('[data-collaboration-view="remote"]')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();

    await user.click(screen.getByRole('button', { name: '接入远程' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByTestId('remote-agent-form')).not.toBeNull();
  });

  it('连接检查四步与失败路径一步不丢，失败时已填内容还在', async () => {
    const user = userEvent.setup();
    const probeRemote = vi.fn(async () => {
      throw new Error('远程服务返回 401');
    });
    render(
      <CollaborationPane
        service={{ ...service, probeRemote }}
        workspaceId="w1"
        experts={[]}
        teams={[]}
      />,
    );

    await user.click(paneTab('external'));
    await user.click(screen.getByRole('button', { name: '接入远程' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.querySelectorAll('[data-remote-check-step]')).toHaveLength(4);

    const url = within(dialog).getByRole('textbox', { name: 'Agent Card 地址' });
    await user.type(url, 'https://127.0.0.1:8443/card.json');
    await user.click(within(dialog).getByRole('button', { name: '测试连接' }));

    await waitFor(() => {
      expect(within(dialog).getByRole('alert').textContent).toContain('远程服务返回 401');
    });
    // 一步都没通过：失败之后四步不许有任何一步偷偷变成已完成。
    expect(dialog.querySelectorAll('[data-remote-check-step][data-done="true"]')).toHaveLength(0);
    expect((url as HTMLInputElement).value).toBe('https://127.0.0.1:8443/card.json');
  });

  it('读到 Agent Card 之后前三步通过，主动作变成保存', async () => {
    const user = userEvent.setup();
    render(<CollaborationPane service={service} workspaceId="w1" experts={[]} teams={[]} />);

    await user.click(paneTab('external'));
    await user.click(screen.getByRole('button', { name: '接入远程' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(
      within(dialog).getByRole('textbox', { name: 'Agent Card 地址' }),
      'https://127.0.0.1:8443/card.json',
    );
    await user.click(within(dialog).getByRole('button', { name: '测试连接' }));

    await waitFor(() => {
      expect(dialog.querySelectorAll('[data-remote-check-step][data-done="true"]')).toHaveLength(3);
    });
    expect(within(dialog).getByRole('button', { name: '保存 Agent' })).not.toBeNull();
  });

  /**
   * **关掉弹窗时正在飞的那次检查：取消，不留**（design D5）。
   *
   * 留着的话，用户重开看到的是一次他已经放弃的检查的结果，而第三步「读取能力」的结论
   * 对应的是上一个地址——他可能正是因为地址填错了才关掉的。
   */
  it('关闭弹窗即作废正在飞的那次检查，再打开时四步回到起点', async () => {
    const user = userEvent.setup();
    let settle: ((card: { name: string; endpoint: string }) => void) | undefined;
    const probeRemote = vi.fn(
      async () =>
        await new Promise<{ name: string; endpoint: string }>((resolve) => {
          settle = resolve;
        }),
    );
    render(
      <CollaborationPane
        service={{ ...service, probeRemote }}
        workspaceId="w1"
        experts={[]}
        teams={[]}
      />,
    );

    await user.click(paneTab('external'));
    await user.click(screen.getByRole('button', { name: '接入远程' }));
    const first = await screen.findByRole('dialog');
    await user.type(
      within(first).getByRole('textbox', { name: 'Agent Card 地址' }),
      'https://127.0.0.1:8443/card.json',
    );
    await user.click(within(first).getByRole('button', { name: '测试连接' }));
    await waitFor(() => expect(probeRemote).toHaveBeenCalled());

    // antd 会在两字按钮中间插一个空格（「取 消」），因此按正则匹配。
    await user.click(within(first).getByRole('button', { name: /取\s*消/u }));
    await waitFor(() => expect(screen.queryByTestId('remote-agent-form')).toBeNull());
    settle?.({ name: 'Remote', endpoint: 'https://127.0.0.1:8443/a2a' });

    await user.click(screen.getByRole('button', { name: '接入远程' }));
    const again = await screen.findByTestId('remote-agent-form');

    expect(again.querySelectorAll('[data-remote-check-step][data-done="true"]')).toHaveLength(0);
    expect(
      (within(again).getByRole('textbox', { name: 'Agent Card 地址' }) as HTMLInputElement).value,
    ).toBe('');
  });
});

/**
 * **「试试这样问我」是多行输入，不是标签**（`topos-agent-squad-ux` UX-03）。
 *
 * 用户原话：「【试试这样问我】应该是可以多个输入，可以删除条目」。那几句是**句子**
 * 不是标签——带逗号、带问号、十几二十个字；标签控件把回车当分隔符、把长句挤成一枚
 * 挤扁的 chip。**「擅长领域」仍是标签**：短词、可枚举，那一格标签是对的。
 */
describe('组建 Agent 小队：示例问题可增删多条', () => {
  async function openBuilder(
    user: ReturnType<typeof userEvent.setup>,
    saveTeam: CollaborationService['saveTeam'],
  ) {
    render(
      <CollaborationPane
        service={{ ...service, saveTeam }}
        workspaceId="w1"
        experts={[{ id: 'developer', displayName: '开发工程师' }]}
        teams={[]}
      />,
    );
    await user.click(paneTab('teams'));
    await user.click(screen.getByRole('button', { name: '组建 Agent 小队' }));
    await user.type(screen.getByRole('textbox', { name: '名称' }), '交付小队');
    await user.type(screen.getByRole('textbox', { name: '协作目标' }), '开发与评审');
  }

  function promptBoxes(): readonly HTMLInputElement[] {
    return [...document.querySelectorAll<HTMLInputElement>('[data-team-prompt-row] input')];
  }

  it('「添加一条」多出一行，删除只拿掉那一行', async () => {
    const user = userEvent.setup();
    const saveTeam = vi.fn(async () => undefined);
    await openBuilder(user, saveTeam);

    await user.click(screen.getByRole('button', { name: '添加一条示例问题' }));
    await user.click(screen.getByRole('button', { name: '添加一条示例问题' }));
    expect(promptBoxes()).toHaveLength(2);

    await user.type(promptBoxes()[0] as HTMLInputElement, '帮我复核这次发布的改动范围');
    await user.type(promptBoxes()[1] as HTMLInputElement, '这次上线有哪些回归面？');
    await user.click(screen.getByRole('button', { name: '删除第 1 条示例问题' }));

    // 删的是第一行，第二行那句话一个字不动地留下来——两行共用一个下标会把它一起带走。
    expect(promptBoxes()).toHaveLength(1);
    expect((promptBoxes()[0] as HTMLInputElement).value).toBe('这次上线有哪些回归面？');
  });

  /**
   * **删掉一行之后，别人那一行的光标不许跟着搬家。**
   *
   * 这一条是「行的身份是什么」的判据。拿下标当 React key 时，删掉第一行会让 React
   * 把第二行的数据塞进第一行那个 DOM 节点里、再把第二个节点拆掉——用户正在第二行
   * 打字的话，光标连同输入法的候选一起没了，而屏幕上那句话还在。
   *
   * 用 `fireEvent` 不用 `userEvent`：后者点按钮时会先把焦点搬到按钮上，那正是这一条
   * 要观察的东西。
   */
  it('删掉一行之后，正在编辑的那一行仍握着光标', async () => {
    const user = userEvent.setup();
    const saveTeam = vi.fn(async () => undefined);
    await openBuilder(user, saveTeam);

    await user.click(screen.getByRole('button', { name: '添加一条示例问题' }));
    await user.click(screen.getByRole('button', { name: '添加一条示例问题' }));
    await user.type(promptBoxes()[0] as HTMLInputElement, '第一句');
    const second = promptBoxes()[1] as HTMLInputElement;
    await user.type(second, '第二句');
    expect(document.activeElement).toBe(second);

    fireEvent.click(screen.getByRole('button', { name: '删除第 1 条示例问题' }));

    expect(promptBoxes()).toHaveLength(1);
    expect(document.activeElement).toBe(promptBoxes()[0]);
    expect((promptBoxes()[0] as HTMLInputElement).value).toBe('第二句');
  });

  it('空行不进盘，非空的那几条按顺序进', async () => {
    const user = userEvent.setup();
    const saveTeam = vi.fn(async () => undefined);
    await openBuilder(user, saveTeam);

    await user.click(screen.getByRole('button', { name: '添加一条示例问题' }));
    await user.click(screen.getByRole('button', { name: '添加一条示例问题' }));
    await user.click(screen.getByRole('button', { name: '添加一条示例问题' }));
    await user.type(promptBoxes()[0] as HTMLInputElement, '帮我复核这次发布');
    // 第二行留空，第三行只打空格——两种都不该进盘。
    await user.type(promptBoxes()[2] as HTMLInputElement, '   ');
    await user.click(screen.getByRole('button', { name: '创建小队' }));

    await waitFor(() => expect(saveTeam).toHaveBeenCalled());
    expect(saveTeam).toHaveBeenCalledWith(
      'w1',
      expect.objectContaining({ quickPrompts: ['帮我复核这次发布'] }),
    );
  });

  it('全是空行时整栏缺席，不是一份空表', async () => {
    const user = userEvent.setup();
    const saveTeam = vi.fn(async () => undefined);
    await openBuilder(user, saveTeam);

    await user.click(screen.getByRole('button', { name: '添加一条示例问题' }));
    await user.click(screen.getByRole('button', { name: '添加一条示例问题' }));
    await user.click(screen.getByRole('button', { name: '创建小队' }));

    await waitFor(() => expect(saveTeam).toHaveBeenCalled());
    const [, draft] = (saveTeam.mock.calls as unknown as [string, Record<string, unknown>][]).at(
      0,
    ) as [string, Record<string, unknown>];
    // 空表与没写不是一回事：交一份空数组上去，盘上会多出一个空的 quickPrompts 栏。
    expect('quickPrompts' in draft).toBe(false);
  });

  it('编辑时每一条各占一行，改完原样存回去', async () => {
    const user = userEvent.setup();
    const saveTeam = vi.fn(async () => undefined);
    const readTeam = vi.fn(async () => ({
      name: 'delivery',
      displayName: '交付小队',
      description: '开发与评审',
      charter: '开发与评审',
      quickPrompts: ['帮我复核这次发布', '这次上线有哪些回归面？'],
      leader: 'topos-coordinator',
      members: [],
    }));
    render(
      <CollaborationPane
        service={{ ...service, readTeam, saveTeam }}
        workspaceId="w1"
        experts={[{ id: 'developer', displayName: '开发工程师' }]}
        teams={[{ id: 'delivery', displayName: '交付小队', members: [], removable: true }]}
      />,
    );

    await user.click(paneTab('teams'));
    await user.click(screen.getByRole('button', { name: '交付小队 更多操作' }));
    await user.click(await screen.findByRole('menuitem', { name: '编辑小队' }));
    await screen.findByRole('heading', { name: '编辑 Agent 小队' });

    expect(promptBoxes().map((box) => box.value)).toEqual([
      '帮我复核这次发布',
      '这次上线有哪些回归面？',
    ]);

    await user.click(screen.getByRole('button', { name: '删除第 2 条示例问题' }));
    await user.click(screen.getByRole('button', { name: '保存更改' }));

    await waitFor(() =>
      expect(saveTeam).toHaveBeenCalledWith(
        'w1',
        expect.objectContaining({ quickPrompts: ['帮我复核这次发布'] }),
      ),
    );
  });
});

/**
 * **小队目录改用「Agent」那一档同一套：卡片网格 + 点开的弹窗**
 * （`topos-agent-squad-ux` UX-01 / UX-02）。
 *
 * 用户原话：「agent 小队 应该用原来的专家团 ux 设计，也是类似专家的弹窗」。
 *
 * 那套呈现住在宿主那一侧（它读 `summon.list`），而这一屏是插件的——插件不许反向
 * 引用宿主。于是走 `preview.seam` 那条样板：这里只留一个位置，**缺省一个都不接，
 * 不接是明确的降级而不是错误**（退回既有的一行一条列表）。
 *
 * 这一格**是渲染函数不是 `ReactNode`**：编辑动作住在插件里（读回原配置 → 组建表单），
 * 「目录该刷新了」也只有插件知道，而 `ReactNode` 是一次求值的结果，递不回这两样。
 */
describe('Agent 小队目录：宿主递进来的那块', () => {
  const DELIVERY = {
    id: 'delivery',
    displayName: '交付小队',
    members: ['developer'],
    source: 'team-md' as const,
    removable: true as const,
  };

  it('宿主给了位置就摆它，那一行一条的列表不再出现', async () => {
    const user = userEvent.setup();
    render(
      <CollaborationPane
        service={service}
        workspaceId="w1"
        experts={[]}
        teams={[DELIVERY]}
        teamCatalog={() => <div data-testid="team-grid" />}
      />,
    );

    await user.click(paneTab('teams'));

    expect(screen.getByTestId('team-grid')).not.toBeNull();
    expect(document.querySelector('[data-team-row="heading"]')).toBeNull();
    // 「组建 Agent 小队」不随目录一起外置：宿主那块目录不认得这一屏的组建表单。
    expect(screen.getByRole('button', { name: '组建 Agent 小队' })).not.toBeNull();
  });

  it('宿主不给时退回既有列表，不是一片空白也不是一处错误', async () => {
    const user = userEvent.setup();
    render(
      <CollaborationPane service={service} workspaceId="w1" experts={[]} teams={[DELIVERY]} />,
    );

    await user.click(paneTab('teams'));

    expect(document.querySelector('[data-team-row="heading"]')).not.toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('编辑动作只发给工作区自己那几支，随应用提供的那几支一个都不给', async () => {
    const user = userEvent.setup();
    let slot: TeamCatalogSlotProps | undefined;
    render(
      <CollaborationPane
        service={service}
        workspaceId="w1"
        experts={[]}
        teams={[DELIVERY]}
        teamCatalog={(props) => {
          slot = props;
          return <div data-testid="team-grid" />;
        }}
      />,
    );
    await user.click(paneTab('teams'));

    const own = slot?.editActionOf?.({
      id: 'delivery',
      provider: '@topos/plugin-team',
      removable: true,
    });
    const packaged = slot?.editActionOf?.({
      id: 'bundled',
      provider: 'expert-package',
      removable: true,
    });

    // 包里没有、也不该有一份 TEAM.md，而 team.save 只写 <ws>/teams/。
    expect(packaged).toBeUndefined();
    expect(typeof own).toBe('function');
  });

  it('那个编辑动作点下去是读回原配置再进编辑表单', async () => {
    const user = userEvent.setup();
    let slot: TeamCatalogSlotProps | undefined;
    render(
      <CollaborationPane
        service={service}
        workspaceId="w1"
        experts={[]}
        teams={[DELIVERY]}
        teamCatalog={(props) => {
          slot = props;
          return <div data-testid="team-grid" />;
        }}
      />,
    );
    await user.click(paneTab('teams'));

    slot?.editActionOf?.({ id: 'delivery', provider: '@topos/plugin-team', removable: true })?.();

    await waitFor(() => expect(service.readTeam).toHaveBeenCalledWith('w1', 'delivery'));
    expect(await screen.findByRole('heading', { name: '编辑 Agent 小队' })).toBeTruthy();
  });

  /**
   * **在这一屏上存了一支之后，那块目录要重新取一次**。
   *
   * 宿主那份 `summon.list` 没有推送。不给这一格的话，用户刚建完一支小队、回到目录里
   * 找不到它，而屏幕上没有任何一处说得出为什么。
   */
  it('存了一支新小队之后 revision 变了', async () => {
    const user = userEvent.setup();
    const saveTeam = vi.fn(async () => undefined);
    const seen: number[] = [];
    render(
      <CollaborationPane
        service={{ ...service, saveTeam }}
        workspaceId="w1"
        experts={[{ id: 'developer', displayName: '开发工程师' }]}
        teams={[]}
        teamCatalog={(props) => {
          seen.push(props.revision);
          return <div data-testid="team-grid" />;
        }}
      />,
    );
    await user.click(paneTab('teams'));
    const before = seen.at(-1);

    await user.click(screen.getByRole('button', { name: '组建 Agent 小队' }));
    await user.type(screen.getByRole('textbox', { name: '名称' }), '交付小队');
    await user.type(screen.getByRole('textbox', { name: '协作目标' }), '开发与评审');
    await user.click(screen.getByRole('button', { name: '创建小队' }));

    await waitFor(() => expect(saveTeam).toHaveBeenCalled());
    await waitFor(() => expect(seen.at(-1)).not.toBe(before));
  });
});

/**
 * **Agent 那一档只剩一片网格**（`topos-agent-modal-builders` D1 / D2）。
 *
 * 这是一次**有意的反转**：上一轮刚把自建 Agent 那张表收回这一页、与成品包
 * 分成两节，本轮把那张表整个撤掉。理由写在 D2：宿主那份清单本来就把自建档案
 * 一并摆了出来，于是同一位在一屏上出现两次；而用户挑人时关心的是这一位能干什么，
 * 不是它从哪儿来。
 */
describe('Agent 那一档：一片网格', () => {
  const workspaceAgent = {
    id: 'reviewer',
    expert: 'reviewer',
    displayName: '代码评审员',
    description: '复核改动',
    instructions: '只报阻断问题',
    tools: [],
    writable: true,
    runtime: { kind: 'local-cli' as const, provider: 'codex' as const, command: '/opt/bin/codex' },
  };
  const withAgent: CollaborationService = {
    ...service,
    listAgents: vi.fn(async () => [workspaceAgent]),
  };

  /**
   * **一片网格，两个组头一并取消。**
   *
   * 两条断言各守一半：那一格宿主递来的目录在不在场，以及两个组头是不是真没了
   * （`data-agent-section`）——只守前者的话，把网格重新塞回一个「随应用提供」节里
   * 的实现照样绿。
   */
  it('一片网格，不再分「随应用提供」与「本工作区」两节', async () => {
    render(
      <CollaborationPane
        service={withAgent}
        workspaceId="w1"
        experts={[]}
        teams={[]}
        agentCatalog={() => <p data-testid="agent-catalog">整片目录</p>}
      />,
    );
    await waitFor(() => expect(withAgent.listAgents).toHaveBeenCalled());

    expect(screen.getByTestId('agent-catalog')).toBeInstanceOf(HTMLElement);
    expect(document.querySelectorAll('[data-agent-section]')).toHaveLength(0);
  });

  /**
   * **宿主不给即那一档没有目录，但仍做得成事**（`preview.seam` 那条样板）：
   * 「添加 Agent」还在，页签也还在。命令行宿主本来就没有 `summon.list`。
   */
  it('宿主不给目录时仍然添得了 Agent，不是一处错误', async () => {
    render(<CollaborationPane service={withAgent} workspaceId="w1" experts={[]} teams={[]} />);
    await waitFor(() => expect(withAgent.listAgents).toHaveBeenCalled());

    expect(document.querySelector('[data-collaboration-view="catalog"]')).toBeInstanceOf(
      HTMLElement,
    );
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: /添加 Agent/ })).toBeInstanceOf(HTMLElement);
  });

  it('「添加 Agent」就在页签条上，点开是创建表单', async () => {
    const user = userEvent.setup();
    render(<CollaborationPane service={withAgent} workspaceId="w1" experts={[]} teams={[]} />);

    await user.click(await screen.findByRole('button', { name: /添加 Agent/ }));

    expect(await screen.findByRole('combobox', { name: '运行时' })).toBeInstanceOf(HTMLElement);
  });

  /**
   * **取消之后回到 Agent 页，不落在一片空白上。**
   * 表单现在是弹窗，“回去”就是把它关掉——身后那一屏一直没动。
   */
  it('表单取消之后弹窗关掉，Agent 那一档还在', async () => {
    const user = userEvent.setup();
    render(<CollaborationPane service={withAgent} workspaceId="w1" experts={[]} teams={[]} />);

    await user.click(await screen.findByRole('button', { name: /添加 Agent/ }));
    // antd 会在两个汉字之间插一个空格，可访问名是「取 消」。
    await user.click(screen.getByRole('button', { name: /取\s*消/ }));

    await waitFor(() =>
      expect(document.querySelector('[data-collaboration-view="custom"]')).toBeNull(),
    );
    expect(document.querySelector('[data-collaboration-view="catalog"]')).toBeInstanceOf(
      HTMLElement,
    );
  });
});

/**
 * **两张表单共用同一档两栏版式**（`topos-agent-runtime` D6）。
 *
 * **CSS Module 的 `composes` 在用例环境里看不见**（vitest 只发桩类名，`composes` 不被
 * 解析），因此守这条的办法是**并写两个类**：一枚共用的版式类，加各自那点差异。
 * 判据落在「两个栅格元素身上有且只有一枚共同的类」——类名叫什么可以改，
 * 「两张表单版式各写一套」不可以。
 */
describe('两张表单的版式', () => {
  function gridTokensOf(selector: string): ReadonlySet<string> {
    const grid = document.querySelector(selector);
    if (!(grid instanceof HTMLElement)) {
      throw new Error(`找不到栅格：${selector}`);
    }
    return new Set([...grid.classList]);
  }

  it('Agent 表单与组建小队表单身上带着同一枚版式类', async () => {
    const user = userEvent.setup();
    const probe = render(
      <CollaborationPane service={service} workspaceId="w1" experts={[]} teams={[]} />,
    );
    await user.click(await screen.findByRole('button', { name: /添加 Agent/ }));
    const agent = gridTokensOf('[data-builder-grid="agent"]');
    probe.unmount();

    render(<CollaborationPane service={service} workspaceId="w1" experts={[]} teams={[]} />);
    await user.click(paneTab('teams'));
    await user.click(screen.getByRole('button', { name: '组建 Agent 小队' }));
    const team = gridTokensOf('[data-builder-grid="team"]');

    expect([...agent].filter((one) => team.has(one))).toHaveLength(1);
  });
});

/**
 * **智能体页与插件页同一套骨架**（`topos-agent-page-tabs` D1 / D3 / D4 / D5）。
 *
 * 这一屏此前是「左侧竖排导航 + 右侧正文」，而同一个应用里的插件页是「标题 + 横向
 * 页签」。两处做的是同一件事——在几组同级内容之间切换——用户每进一次就要重新认一次
 * 这一屏怎么读。
 *
 * 断言落在**结构**上：几个页签、什么顺序、竖排导航还在不在、标题头上那枚动作跟不跟
 * 当前页签走。不落在标签写的字上——那是文案，改得动；骨架改不得。
 */
describe('智能体页的骨架：标题 + 横向页签', () => {
  it('三项平铺成三个页签，顺序固定，不再分组', () => {
    render(<CollaborationPane service={service} workspaceId="w1" experts={[]} teams={[]} />);

    const tabs = [...document.querySelectorAll('[role="tab"] [data-tab]')].map((node) =>
      node.getAttribute('data-tab'),
    );

    expect(tabs).toEqual(['catalog', 'teams', 'external']);
  });

  /**
   * **竖排导航、它底下那颗「协作设置」与页标题，三样都不在这一屏上了。**
   *
   * 前两样是 `topos-agent-page-tabs` D3 / D4 撤的：那颗按钮只是跳去插件管理页的一条捷径，
   * 而插件页在主导航里本来就进得去；面包屑同理——工作区在侧栏顶部一直显示着。
   *
   * **第三样是本轮撤的**：这一页从前自己画一个 `<h1>`，而全仓其余几页的标题都由
   * 宿主那条工作栏出。同一件事两个主人就一定会漂，字号对齐过一次之后用户仍然
   * 看得出两边不一样（`<h1>` 带着 UA 的 margin 与字重，`<span>` 不带）。
   *
   * **断的是“这一屏上一个标题元素都没有”**，不是“有一个”：只要还剩一个，
   * 屏幕上就是两个标题堆在一起。
   */
  it('这一屏上没有竖排导航，也不再自己画页标题', () => {
    render(<CollaborationPane service={service} workspaceId="w1" experts={[]} teams={[]} />);

    const pane = document.querySelector('[data-view="agent-collaboration"]');

    expect(screen.queryByRole('navigation')).toBeNull();
    expect(pane?.querySelectorAll('header')).toHaveLength(0);
    expect(screen.queryAllByRole('heading', { level: 1 })).toHaveLength(0);
  });

  /**
   * **一次只摆一枚，且是当前这一档上说得通的那一枚**（D5）。
   *
   * 「组建 Agent 小队」摆在「Agent 运行时」那一档上是一颗点了会把人带走的按钮；
   * 三枚一起摆则是让用户自己去猜哪一枚属于眼前这一屏。
   * 点下去真的开对应的那张表，由这一屏各自那几条用例钉着。
   */
  it('标题右边那枚动作跟着当前页签换', async () => {
    const user = userEvent.setup();
    render(<CollaborationPane service={service} workspaceId="w1" experts={[]} teams={[]} />);

    /*
     * **两头都判**：那一枚属于哪一档（`data-pane-action`），以及它是不是这一档上
     * 那一枚（按可访问名取）。只判前者的话，把标签写死成「添加 Agent」的改动照样绿；
     * 只判后者的话，三枚一起摆也照样绿。
     */
    expect(document.querySelectorAll('[data-pane-action]')).toHaveLength(1);
    expect(screen.getByRole('button', { name: /添加 Agent/ }).dataset['paneAction']).toBe(
      'catalog',
    );

    await user.click(paneTab('teams'));
    expect(screen.getByRole('button', { name: /组建 Agent 小队/ }).dataset['paneAction']).toBe(
      'teams',
    );

    await user.click(paneTab('external'));
    expect(screen.getByRole('button', { name: /接入远程/ }).dataset['paneAction']).toBe('external');
    expect(document.querySelectorAll('[data-pane-action]')).toHaveLength(1);
  });

  /**
   * **表单开着时那枚动作仍然在位上**（`topos-agent-modal-builders` D3）。
   *
   * **这推翻了早先那条「两张表单打开时一枚动作都不摆」。** 当时的理由是
   * “表单铺开时主动作在表单自己的标题头上，再摆一枚是同一件事说两遍”——而表单
   * 收进弹窗之后，身后那一屏根本没被顶掉：那枚按钮被遮罩盖着，点不到，
   * 把它拆掉只会让用户关掉弹窗后看见它凭空闪了一下。
   */
  it('表单开着时页签条上那枚动作仍属于当前这一档', async () => {
    const user = userEvent.setup();
    render(<CollaborationPane service={service} workspaceId="w1" experts={[]} teams={[]} />);

    await user.click(await screen.findByRole('button', { name: /添加 Agent/ }));

    expect(paneActionKey()).toBe('catalog');
    expect(document.querySelectorAll('[data-pane-action]')).toHaveLength(1);
  });
});

/**
 * **档案还没回来之前，那片网格一张卡都不许画。**
 *
 * `omits` 的判据来自 `team.agents.list`，而那是一次异步取数；`profiles` 初值是空表，
 * 于是第一帧的 `shadowIds` 也是空的。宿主那片网格**立刻**画出来，里面带着运行时的
 * 影子卡，等取数回来它才消失——**每次打开这一页它都闪一下**。
 *
 * 推送门禁在满负载下抓到过一次（`agent-catalog-manage.test.tsx` 那条断"影子一张卡都没有"），
 * 而单跑四次全绿。**那不是偶发，是这个窗口本来就在**，只是平时窄到抓不着。
 *
 * 判的是「取数落地之前，槽根本没被调用」——不判它画了什么，
 * 也不靠"影子那一张不在"那种事后断言（后者在窗口里就是假的）。
 */
it('Agent 档案取回来之前不渲染那片网格', async () => {
  let settle!: (value: readonly AgentProfile[]) => void;
  const held = new Promise<readonly AgentProfile[]>((resolve) => {
    settle = resolve;
  });
  let calls = 0;
  render(
    <CollaborationPane
      service={{ ...service, listAgents: vi.fn(() => held) }}
      workspaceId="w1"
      experts={[]}
      teams={[]}
      agentCatalog={() => {
        calls += 1;
        return <div data-testid="agent-grid" />;
      }}
    />,
  );

  /* 等这一屏真的挂上来：页签在了，才说明"网格没画"不是因为整屏还没渲染。 */
  await waitFor(() => expect(document.querySelector('[data-tab="catalog"]')).not.toBeNull());
  expect(calls, '档案还没回来，网格就已经画了').toBe(0);

  settle([]);
  await waitFor(() => expect(calls).toBeGreaterThan(0));
});
