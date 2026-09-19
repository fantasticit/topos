import { Alert, Tooltip } from 'antd';
import { ChatText, Cloud, GearSix, Robot, Terminal, UsersThree } from '@phosphor-icons/react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { SummonRef } from '@topos/core/protocol';
import type { ComposerSendShortcut } from '@topos/ui/composer-shortcut.js';
import type { AvatarRef } from '@topos/ui/agent.js';
import type { SurfaceSession } from '@topos/ui/surface.js';

import type { AgentProfile } from '../agent-profile.js';
import { AgentCatalogView, TeamCatalogView } from './CatalogViews.js';
import type {
  CollaborationReferenceFile,
  CollaborationReferenceFilesHint,
} from './CollaborationComposer.js';
import { LocalDiscoveryView, RemoteAgentView } from './AgentDialogs.js';
import { AgentEditorView } from './AgentEditor.js';
import { GroupChatView } from './GroupChatView.js';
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
 * 这一队能不能在这儿改。**判据只有一处，界面上两处读它**：那枚来源标记，
 * 与那个「⋯」摆不摆。
 *
 * 分成两处渲染、一处判定，是因为「不只靠颜色」这条要求的正是同一件事说两遍——
 * 一遍是文字，一遍是操作入口在不在场（`rules/ux-design-principles.md` §2）。
 */
export function teamEditable(team: CollaborationTeam): boolean {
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

type CollaborationView =
  'chat' | 'agents' | 'teams' | 'local' | 'remote' | 'custom' | 'team-builder';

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
  readonly referenceFiles?: readonly CollaborationReferenceFile[] | undefined;
  readonly referenceFilesHint?: CollaborationReferenceFilesHint | undefined;
  readonly composerSendShortcut?: ComposerSendShortcut | undefined;
  readonly onOpenFiles?: (() => void) | undefined;
  readonly onSettings?: (() => void) | undefined;
  /** 系统目录选择器；宿主给不出时界面不摆那个按钮（见 `SurfaceContext.onPickFolder`）。 */
  readonly onPickFolder?: (() => Promise<string | undefined>) | undefined;
  readonly onSummonTask?: ((ref: SummonRef, prompt: string) => void) | undefined;
  readonly sessions?: readonly SurfaceSession[] | undefined;
  readonly currentSessionId?: string | undefined;
  readonly onOpenSession?: ((sessionId: string) => void) | undefined;
}) {
  const [view, setView] = useState<CollaborationView>('chat');
  const [profiles, setProfiles] = useState<readonly AgentProfile[]>([]);
  const [editingAgent, setEditingAgent] = useState<AgentProfile>();
  const [editingTeam, setEditingTeam] = useState<TeamDraft>();
  const [error, setError] = useState('');
  const [draftTeams, setDraftTeams] = useState<readonly CollaborationTeam[]>([]);
  const [removedTeams, setRemovedTeams] = useState<ReadonlySet<string>>(new Set());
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
        removable: true,
      },
    ]);
    setRemovedTeams((current) => {
      const next = new Set(current);
      next.delete(draft.name);
      return next;
    });
    setEditingTeam(undefined);
    setView('teams');
  };
  const editTeam = async (team: CollaborationTeam) => {
    setError('');
    try {
      setEditingTeam(await props.service.readTeam(props.workspaceId, team.id));
      setView('team-builder');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      throw reason;
    }
  };
  const removeTeam = async (team: CollaborationTeam) => {
    setError('');
    try {
      await props.service.removeTeam(props.workspaceId, team.id);
      setDraftTeams((current) => current.filter((item) => item.id !== team.id));
      setRemovedTeams((current) => new Set(current).add(team.id));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      throw reason;
    }
  };
  let navView: CollaborationView = view;
  if (view === 'custom') {
    navView = 'agents';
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
          <nav aria-label="协作中心">
            <NavButton
              active={navView === 'chat'}
              icon={ChatText}
              label="项目群聊"
              onClick={() => setView('chat')}
            />
            <NavButton
              active={navView === 'agents'}
              icon={Robot}
              label="Agent"
              count={catalogAgentCount}
              onClick={() => setView('agents')}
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
            <NavButton
              active={navView === 'local'}
              icon={Terminal}
              label="本机发现"
              onClick={() => setView('local')}
            />
            <NavButton
              active={navView === 'remote'}
              icon={Cloud}
              label="远程连接"
              onClick={() => setView('remote')}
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
          {view === 'chat' ? (
            <GroupChatView
              agents={agents}
              teams={teams}
              workspaceId={props.workspaceId}
              workspaces={workspaces}
              onWorkspace={props.onWorkspace}
              onOpenTeams={() => setView('teams')}
              referenceFiles={props.referenceFiles ?? []}
              referenceFilesHint={props.referenceFilesHint}
              composerSendShortcut={props.composerSendShortcut}
              onOpenFiles={props.onOpenFiles}
              onSummonTask={props.onSummonTask}
              sessions={props.sessions ?? []}
              currentSessionId={props.currentSessionId}
              onOpenSession={props.onOpenSession}
            />
          ) : null}
          {view === 'agents' ? (
            <AgentCatalogView
              profiles={profiles}
              experts={builtins}
              onLocal={() => setView('local')}
              onRemote={() => setView('remote')}
              onCustom={() => {
                setEditingAgent(undefined);
                setView('custom');
              }}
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
          ) : null}
          {view === 'teams' ? (
            <TeamCatalogView
              teams={teams}
              agents={agents}
              onCreate={() => {
                setEditingTeam(undefined);
                setView('team-builder');
              }}
              onOpenChat={() => setView('chat')}
              onEdit={editTeam}
              onDelete={removeTeam}
            />
          ) : null}
          {view === 'local' ? (
            <LocalDiscoveryView
              workspaceId={props.workspaceId}
              service={props.service}
              profiles={profiles}
              onSaved={() => void load()}
            />
          ) : null}
          {view === 'remote' ? (
            <RemoteAgentView
              workspaceId={props.workspaceId}
              service={props.service}
              onSaved={() => void load()}
              onDone={() => setView('agents')}
            />
          ) : null}
          {view === 'custom' ? (
            <AgentEditorView
              initialProfile={editingAgent}
              workspaceName={workspaceName}
              profiles={profiles}
              workspaceId={props.workspaceId}
              service={props.service}
              {...(props.onPickFolder === undefined ? {} : { onPickFolder: props.onPickFolder })}
              onSaved={() => void load()}
              onDone={() => setView('agents')}
            />
          ) : null}
          {view === 'team-builder' ? (
            <TeamBuilder
              agents={agents}
              initial={editingTeam}
              workspaceName={workspaceName}
              onClose={() => setView('teams')}
              onSave={saveTeam}
            />
          ) : null}
        </main>
      </div>
    </section>
  );
}
