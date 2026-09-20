import { Alert, Button, Tooltip } from 'antd';
import { Cloud, GearSix, Plus, Robot, UsersThree } from '@phosphor-icons/react';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { SummonRef } from '@topos/core/protocol';
import type { AvatarRef } from '@topos/ui/agent.js';
import type { AgentRuntimeOption, TeamCatalogEntry, TeamCatalogSlot } from '@topos/ui/surface.js';

import type { AgentProfile } from '../agent-profile.js';
import { AgentCatalogView, TeamCatalogView } from './CatalogViews.js';
import { RemoteAgentDialog } from './AgentDialogs.js';
import { AgentEditorView } from './AgentEditor.js';
import type { CollaborationService, TeamDraft } from './model.js';
import { TeamBuilder, type AgentChoice } from './TeamBuilder.js';
import styles from './collaboration-pane.module.css';

export interface CollaborationTeam {
  readonly id: string;
  readonly displayName?: string | undefined;
  readonly description?: string | undefined;
  readonly members: readonly string[];
  readonly avatar?: AvatarRef | undefined;
  readonly removable?: true | undefined;
  /**
   * 这一支从哪儿来。**它与 `removable` 是两个问题**：
   *
   *  - `package`——随 Agent 包一起装进来的。它的正文住在包里，**没有、也不该有一份
   *    `TEAM.md` 形态的原文**（`team-rpc.ts` 的 `readTeam` 注释），而宿主的 `team.save`
   *    只写 `<ws>/teams/`。给它摆编辑，点下去要么失败、要么在工作区里造出一个同名影子；
   *  - `team-md`——这个工作区自己写的那一份，编辑与删除都落得下去。
   *
   * 包那一支的 `removable` 说的是**卸载提供它的那个插件**，与"改改成员名单"完全不是
   * 一件事，措辞与后果也不一样。因此「能不能编辑」看的是这一格，不是 `removable`。
   *
   * **缺席当作 `team-md`**：这个字段是后加的，不给的调用方（用例与嵌入场景）
   * 行为与从前逐字相同。
   */
  readonly source?: 'package' | 'team-md' | undefined;
}

/**
 * 这一队能不能在这儿改。**判据只有一处，界面上三处读它**：那枚来源标记、
 * 那个「⋯」摆不摆，以及卡片网格那一档上那枚编辑摆不摆。
 *
 * 分成几处渲染、一处判定，是因为「不只靠颜色」这条要求的正是同一件事说两遍——
 * 一遍是文字，一遍是操作入口在不在场（`rules/ux-design-principles.md` §2）。
 *
 * **入参放宽成结构类型**：宿主那张卡（`TeamCatalogEntry`）与这一屏自己的
 * `CollaborationTeam` 都只需摆得出那两栏，判定仍只有这一处。
 */
export function teamEditable(team: {
  readonly removable?: true | undefined;
  readonly source?: 'package' | 'team-md' | undefined;
}): boolean {
  return team.removable === true && team.source !== 'package';
}

export interface CollaborationExpert {
  readonly id: string;
  readonly displayName?: string | undefined;
  readonly description?: string | undefined;
}

export interface CollaborationAgentIdentity {
  readonly id: string;
  readonly displayName: string;
}

type CollaborationView = 'catalog' | 'teams' | 'external' | 'custom' | 'team-builder';

const COORDINATOR: CollaborationExpert = {
  id: 'topos-coordinator',
  displayName: '主协调 Agent',
  description: '任务拆解、调度与汇总',
};

function NavButton(props: {
  readonly active: boolean;
  readonly icon: typeof Robot;
  readonly label: string;
  readonly count?: number | undefined;
  readonly onClick: () => void;
}) {
  const Icon = props.icon;
  return (
    <Tooltip title={props.label} placement="right" mouseEnterDelay={0}>
      <button
        type="button"
        aria-label={props.label}
        data-active={String(props.active)}
        {...(props.count === undefined ? {} : { 'data-count': props.count })}
        onClick={props.onClick}
      >
        <Icon size={16} />
        <span>{props.label}</span>
        {props.count === undefined ? null : <em>{props.count}</em>}
      </button>
    </Tooltip>
  );
}

export function CollaborationPane(props: {
  readonly service: CollaborationService;
  readonly workspaceId: string;
  readonly workspaces?: readonly { readonly id: string; readonly name: string }[] | undefined;
  readonly onWorkspace?: ((id: string) => void) | undefined;
  readonly experts: readonly CollaborationExpert[];
  readonly agentIdentities?: readonly CollaborationAgentIdentity[] | undefined;
  readonly teams: readonly CollaborationTeam[];
  /**
   * 「外部 Agent」那一档的配置面，**由宿主递进来**。
   *
   * 它住在宿主那一侧（`external.*` 那套端口在那儿），而这一屏是插件的——插件不许
   * 反向引用宿主。于是照 `preview.seam` 那条样板办：这里只留一个位置，**缺省一个
   * 都不接**，不接的结果是明确的降级而不是错误——那一档仍有「接入远程 Agent」，
   * 照样做得成事。命令行宿主本来就不该有这一格。
   */
  readonly externalAgents?: ReactNode | undefined;
  /**
   * **已安装的 Agent 目录**（召唤得动的那些），同样由宿主递进来。
   *
   * 与下面那份「本工作区的 Agent」**是两类东西，因此是两节而不是一张表**：
   * 一类是装进来的成品（有能力介绍、擅长领域与「试试这样问我」，点一下就开一件
   * 新任务），一类是这个工作区自己配的角色（可改运行环境、可删）。
   * **不给即那一节整个不出现。**
   */
  readonly agentCatalog?: ReactNode | undefined;
  /**
   * **已安装的 Agent 小队目录**（卡片网格 + 点开的详情弹窗），同样由宿主渲染。
   *
   * 与上面那一格的区别只有一处：**这一格是渲染函数**，因为编辑动作与「目录该刷新了」
   * 这两件事只有这一屏知道，而 `ReactNode` 递不回去（`@topos/ui` 的 `TeamCatalogSlot`
   * 上写着整段理由）。**不给即退回下面那一行一条的列表**，不是一片空白也不是错误。
   */
  readonly teamCatalog?: TeamCatalogSlot | undefined;
  /**
   * **可以跑任务的运行时有哪些**，同样由宿主递进来（`topos-agent-runtime` D3）。
   *
   * 唯一真相是「Agent 运行时」那一档的配置，而那份配置住在
   * `@topos/plugin-external-agent` 里——这一屏不许引它（CLAUDE.md 只认三条横向依赖，
   * `team → external-agent` 不在其中）。**两个插件的组合发生在组合根**，这里只留位置。
   *
   * **不给即那张运行时表只剩内置加已存档案里的远程**，表单上那行说明会指向运行时
   * 那一档。明确的降级，不是错误——命令行宿主本来就没有这套端口。
   */
  readonly runtimes?: readonly AgentRuntimeOption[] | undefined;
  readonly onSettings?: (() => void) | undefined;
  /** 系统目录选择器；宿主给不出时界面不摆那个按钮（见 `SurfaceContext.onPickFolder`）。 */
  readonly onPickFolder?: (() => Promise<string | undefined>) | undefined;
  /**
   * **开一件新任务并带上这一位 / 这一队。**
   *
   * 小队卡的主动作走的就是它（`topos-agent-ia` D4）：「项目群聊」撤掉之后，
   * 「把一队人用起来」这件事落在这里。**不给即那个主动作禁用**——宿主没有这条路时
   * 摆一个点了没反应的行，比摆一个明说点不了的行更糟。
   */
  readonly onSummonTask?: ((ref: SummonRef, prompt: string) => void) | undefined;
}) {
  const [view, setView] = useState<CollaborationView>('catalog');
  const [profiles, setProfiles] = useState<readonly AgentProfile[]>([]);
  const [editingAgent, setEditingAgent] = useState<AgentProfile>();
  const [editingTeam, setEditingTeam] = useState<TeamDraft>();
  const [error, setError] = useState('');
  const [draftTeams, setDraftTeams] = useState<readonly CollaborationTeam[]>([]);
  const [removedTeams, setRemovedTeams] = useState<ReadonlySet<string>>(new Set());
  /** 「接入远程」那张表开着没有。**只有开与关两态**，那次检查的状态住在表自己那儿。 */
  const [remote, setRemote] = useState(false);
  /**
   * 这一屏上改过几次小队。**它只是一个「变了」的信号**，不是计数指标——宿主那块目录
   * 据它重新取一次清单（宿主那份 `summon.list` 没有推送）。
   */
  const [revision, setRevision] = useState(0);
  const load = useCallback(async () => {
    setError('');
    try {
      setProfiles(await props.service.listAgents(props.workspaceId));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }, [props.service, props.workspaceId]);
  useEffect(() => void load(), [load]);

  const workspaces = props.workspaces ?? [{ id: props.workspaceId, name: props.workspaceId }];
  const workspaceName =
    workspaces.find((item) => item.id === props.workspaceId)?.name ?? props.workspaceId;
  const teams = useMemo(() => {
    const overrides = new Set(draftTeams.map((team) => team.id));
    return [
      ...props.teams.filter((team) => !removedTeams.has(team.id) && !overrides.has(team.id)),
      ...draftTeams.filter((team) => !removedTeams.has(team.id)),
    ];
  }, [draftTeams, props.teams, removedTeams]);
  const builtins = useMemo(
    () => [COORDINATOR, ...props.experts.filter((item) => item.id !== COORDINATOR.id)],
    [props.experts],
  );
  const agents: readonly AgentChoice[] = useMemo(() => {
    const identities = new Map(
      (props.agentIdentities ?? []).map((identity) => [identity.id, identity.displayName]),
    );
    const choices = [
      ...(props.agentIdentities ?? []).map((item) => ({
        id: item.id,
        name: item.displayName,
        description: '小队成员',
        runtime: 'topos',
        canCoordinate: false,
      })),
      ...builtins.map((item) => ({
        id: item.id,
        name: identities.get(item.id) ?? item.displayName ?? item.id,
        description: item.description ?? 'Topos 内置 Agent',
        runtime: 'topos',
        canCoordinate: item.id === COORDINATOR.id,
      })),
      ...profiles.map((item) => ({
        id: item.expert,
        name: identities.get(item.expert) ?? item.displayName,
        description: item.description,
        runtime: item.runtime.kind,
        ...(item.runtime.kind === 'local-cli' ? { provider: item.runtime.provider } : {}),
        canCoordinate: item.runtime.kind === 'topos',
      })),
    ];
    return [...new Map(choices.map((item) => [item.id, item])).values()];
  }, [builtins, profiles, props.agentIdentities]);
  const catalogAgentCount = builtins.length + profiles.length;
  const saveTeam = async (draft: TeamDraft) => {
    await props.service.saveTeam(props.workspaceId, draft);
    setDraftTeams((current) => [
      ...current.filter((team) => team.id !== draft.name),
      {
        id: draft.name,
        displayName: draft.displayName,
        description: draft.description,
        members: draft.members.map((member) => member.expert),
        // 刚落进 `<ws>/teams/`：它就是工作区自己那一份，编辑与删除都落得下去。
        source: 'team-md',
        removable: true,
      },
    ]);
    setRemovedTeams((current) => {
      const next = new Set(current);
      next.delete(draft.name);
      return next;
    });
    setEditingTeam(undefined);
    setRevision((current) => current + 1);
    setView('teams');
  };
  const editTeam = async (id: string) => {
    setError('');
    try {
      setEditingTeam(await props.service.readTeam(props.workspaceId, id));
      setView('team-builder');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      throw reason;
    }
  };
  /*
   * **判据与动作合在一格递给宿主**（`TeamCatalogSlotProps.editActionOf`）：
   * 给得出函数即那张卡上摆编辑，给不出即不摆。判定仍只有 `teamEditable` 那一处。
   */
  const editActionOf = (team: TeamCatalogEntry): (() => void) | undefined =>
    teamEditable(team)
      ? () => {
          void editTeam(team.id).catch(() => undefined);
        }
      : undefined;
  const removeTeam = async (team: CollaborationTeam) => {
    setError('');
    try {
      await props.service.removeTeam(props.workspaceId, team.id);
      setDraftTeams((current) => current.filter((item) => item.id !== team.id));
      setRemovedTeams((current) => new Set(current).add(team.id));
      setRevision((current) => current + 1);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      throw reason;
    }
  };
  let navView: CollaborationView = view;
  if (view === 'custom') {
    navView = 'catalog';
  } else if (view === 'team-builder') {
    navView = 'teams';
  }

  return (
    <section className={styles.workbench} data-view="agent-collaboration">
      <header className={styles.topbar}>
        <strong>协作中心</strong>
        <span>/</span>
        <span>{workspaceName}</span>
      </header>
      <div className={styles.workbenchBody}>
        <aside className={styles.sectionNav}>
          <header>
            <h1>协作中心</h1>
            <p>管理 Agent、组建小队并协同工作</p>
          </header>
          {/*
           * **上面这一组是「有什么可用」，下面那一组是「它跑在哪」。**
           *
           * 「Agent」这一档此前分两节：上半是装进来的成品包，下半是本工作区自配的角色。
           * 两类东西同名同屏，靠两个小标题分——要读完才分得清。现在按**用户来这里要办
           * 什么**切开：挑一位现成的来用，与照看运行环境，是两件事。
           */}
          <nav aria-label="协作中心">
            <NavButton
              active={navView === 'catalog'}
              icon={Robot}
              label="Agent"
              count={catalogAgentCount}
              onClick={() => setView('catalog')}
            />
            <NavButton
              active={navView === 'teams'}
              icon={UsersThree}
              label="Agent 小队"
              count={teams.length}
              onClick={() => setView('teams')}
            />
          </nav>
          <div className={styles.navLabel}>运行环境</div>
          <nav aria-label="运行环境">
            {/*
             * **这一组从此只有一格**（`topos-agent-runtime` D3 / D4）。
             *
             * 「远程连接」并进来，是因为用户要办的是同一件事——把一个不在 Topos 里跑的
             * Agent 接进来；本机命令行与远程 A2A 只是两条接法。
             *
             * 「本机发现」撤掉，是因为「哪些运行时可用」从此只有一个主人：这一档里那份
             * 配置。留着一次自己的扫描，用户在这儿把 Codex 的路径改到另一个版本之后，
             * 列表里会同时站着两条都叫「本机 Codex」的记录，而屏幕上没有一处说得出
             * 哪条作数。
             */}
            <NavButton
              active={navView === 'external'}
              icon={Cloud}
              label="Agent 运行时"
              onClick={() => setView('external')}
            />
          </nav>
          <button
            className={styles.settingsButton}
            type="button"
            disabled={props.onSettings === undefined}
            onClick={props.onSettings}
          >
            <GearSix size={15} />
            协作设置
          </button>
        </aside>
        <main className={styles.content}>
          {error === '' ? null : (
            <Alert className={styles.pageAlert ?? ''} type="error" showIcon message={error} />
          )}
          {/*
           * **宿主递进来的这块也要一个壳。** 它原本住在一个自带内边距的页面里，
           * 搬到这一屏之后曾经裸插在 `.content` 里，卡片四边直接顶到面板边缘。
           * 壳与这一屏自有的视图取同一个类，留白只有一处定义。
           */}
          {view === 'catalog' ? (
            <section className={styles.view} data-collaboration-view="catalog">
              {/*
               * **这一页同时装两类 Agent，分成两节**（`topos-agent-runtime` D5）。
               *
               * 这是一次有意的反转：上一轮刚把下面那份列表收进「管理 Agent」那一档，
               * 本轮收回来。把自建 Agent 归进「运行环境」那一组，等于说「一个 Agent
               * 是一种运行环境」——它不是。运行环境是 Claude Code / Codex 这些**进程**，
               * 一个 Agent 是**角色**，角色挑一个运行环境来跑。
               *
               * **两者靠操作入口在不在场分**，不靠颜色：成品包的正文住在包里，
               * `agent.save` 只写 `<ws>/agents/`，改不动也删不掉，那一节卡上因此不摆
               * 编辑与删除。**标题头与「添加 Agent」只有一处**，造出来的东西永远落在
               * 下面那一节。
               */}
              <header className={styles.pageHead}>
                <div>
                  <h2>Agent</h2>
                  <p>随应用提供的现成 Agent，以及这个工作区自己创建的 Agent。</p>
                </div>
                <Button
                  type="primary"
                  icon={<Plus size={14} />}
                  onClick={() => {
                    setEditingAgent(undefined);
                    setView('custom');
                  }}
                >
                  添加 Agent
                </Button>
              </header>
              {/* **宿主不给即上节整个不出现**，下节与「添加 Agent」照常在。 */}
              {props.agentCatalog === undefined ? null : (
                <section data-agent-section="package">
                  <h3 className={styles.subhead}>
                    随应用提供<small>点开可查看能力并直接开一件任务</small>
                  </h3>
                  {props.agentCatalog}
                </section>
              )}
              <section data-agent-section="workspace">
                <h3 className={styles.subhead}>
                  本工作区<small>可改运行时与权限，可删除</small>
                </h3>
                <AgentCatalogView
                  profiles={profiles}
                  onEdit={(profile) => {
                    setEditingAgent(profile);
                    setView('custom');
                  }}
                  onDelete={async (profile) => {
                    setError('');
                    try {
                      await props.service.removeAgent(props.workspaceId, profile.id);
                      await load();
                    } catch (reason) {
                      setError(reason instanceof Error ? reason.message : String(reason));
                      throw reason;
                    }
                  }}
                />
              </section>
            </section>
          ) : null}
          {view === 'teams' ? (
            <TeamCatalogView
              teams={teams}
              agents={agents}
              {...(props.teamCatalog === undefined
                ? {}
                : { catalog: props.teamCatalog({ editActionOf, revision }) })}
              onCreate={() => {
                setEditingTeam(undefined);
                setView('team-builder');
              }}
              {...(props.onSummonTask === undefined
                ? {}
                : {
                    onStart: (team: CollaborationTeam) => {
                      props.onSummonTask?.({ kind: 'team', id: team.id }, '');
                    },
                  })}
              onEdit={(team) => editTeam(team.id)}
              onDelete={removeTeam}
            />
          ) : null}
          {view === 'external' ? (
            <div
              className={`${styles.view} ${styles.externalView}`}
              data-collaboration-view="external"
            >
              {/*
               * **这一档的正文只剩宿主那份配置面**：它管的是已经装在这台机器上的
               * 命令行 Agent（Claude Code / Codex 一类），那是用户来这一档最常办的事。
               * 接一个新的远程服务是一次性动作，收进标题头右边那枚按钮打开的弹窗
               * （`topos-agent-squad-ux` UX-04）。**宿主不给即正文整块不出现**，
               * 不摆一句「暂无」——那一档仍有接入远程这条路，不是一处缺陷。
               */}
              <header className={styles.pageHead}>
                <div>
                  <h2>Agent 运行时</h2>
                  <p>
                    配置可执行任务的运行时。配好之后可以在对话里直接 @ 它，也可以基于它创建自己的
                    Agent。
                  </p>
                </div>
                <Button type="primary" icon={<Plus size={14} />} onClick={() => setRemote(true)}>
                  接入远程
                </Button>
              </header>
              {props.externalAgents}
              <RemoteAgentDialog
                open={remote}
                workspaceId={props.workspaceId}
                service={props.service}
                onClose={() => setRemote(false)}
                /*
                 * 存成功之后**落到 Agent 页**：新接进来的这一位就列在「本工作区」那一节。
                 * 停在原地的话，用户看着弹窗关掉，而屏幕上没有一处说得出它去了哪。
                 */
                onSaved={() => {
                  setRemote(false);
                  void load();
                  setView('catalog');
                }}
              />
            </div>
          ) : null}
          {view === 'custom' ? (
            <AgentEditorView
              initialProfile={editingAgent}
              workspaceName={workspaceName}
              profiles={profiles}
              workspaceId={props.workspaceId}
              service={props.service}
              {...(props.runtimes === undefined ? {} : { runtimes: props.runtimes })}
              {...(props.onPickFolder === undefined ? {} : { onPickFolder: props.onPickFolder })}
              onSaved={() => void load()}
              onDone={() => setView('catalog')}
            />
          ) : null}
          {view === 'team-builder' ? (
            <TeamBuilder
              agents={agents}
              initial={editingTeam}
              workspaceName={workspaceName}
              /*
               * **这一行就是「Wire」那一步。** `AvatarField` 接不上上传口时整段头像入口
               * 不出现——那条降级是对的（不摆点了没反应的按钮），但它也让"接线漏了"
               * 与"故意不接"在屏幕上一模一样，两边的用例还都绿着。
               * 由 `team-avatar-wire.test.tsx` 从最外层钉住。
               */
              uploadAvatar={(name, file) =>
                props.service.uploadTeamAvatar(props.workspaceId, name, file)
              }
              onClose={() => setView('teams')}
              onSave={saveTeam}
            />
          ) : null}
        </main>
      </div>
    </section>
  );
}
