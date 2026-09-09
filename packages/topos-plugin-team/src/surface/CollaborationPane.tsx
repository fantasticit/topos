import { Alert, Tooltip } from 'antd';
import { Bot, Cloud, MessageSquare, Settings, Terminal, UsersRound } from 'lucide-react';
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
import { AgentEditorView, LocalDiscoveryView, RemoteAgentView } from './AgentDialogs.js';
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
  readonly icon: typeof Bot;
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
  readonly onSummonTask?: ((ref: SummonRef, prompt: string) => void) | undefined;
  readonly sessions?: readonly SurfaceSession[] | undefined;
  readonly currentSessionId?: string | undefined;
  readonly onOpenSession?: ((sessionId: string) => void) | undefined;
}) {
  const [view, setView] = useState<CollaborationView>('chat');
  const [profiles, setProfiles] = useState<readonly AgentProfile[]>([]);
  const [editingAgent, setEditingAgent] = useState<AgentProfile>();
  const [error, setError] = useState('');
  const [draftTeams, setDraftTeams] = useState<readonly CollaborationTeam[]>([]);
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
  const teams = useMemo(() => [...props.teams, ...draftTeams], [props.teams, draftTeams]);
  const builtins = useMemo(
    () => [COORDINATOR, ...props.experts.filter((item) => item.id !== COORDINATOR.id)],
    [props.experts],
  );
  const agents: readonly AgentChoice[] = useMemo(() => {
    const identities = new Map(
      (props.agentIdentities ?? []).map((identity) => [identity.id, identity.displayName]),
    );
    const choices = [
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
      ...(props.agentIdentities ?? []).map((item) => ({
        id: item.id,
        name: item.displayName,
        description: '小队成员',
        runtime: 'topos',
        canCoordinate: false,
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
      },
    ]);
    setView('teams');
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
              icon={MessageSquare}
              label="项目群聊"
              onClick={() => setView('chat')}
            />
            <NavButton
              active={navView === 'agents'}
              icon={Bot}
              label="Agent"
              count={catalogAgentCount}
              onClick={() => setView('agents')}
            />
            <NavButton
              active={navView === 'teams'}
              icon={UsersRound}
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
            <Settings size={15} />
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
            />
          ) : null}
          {view === 'teams' ? (
            <TeamCatalogView
              teams={teams}
              onCreate={() => setView('team-builder')}
              onOpenChat={() => setView('chat')}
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
              onSaved={() => void load()}
              onDone={() => setView('agents')}
            />
          ) : null}
          {view === 'team-builder' ? (
            <TeamBuilder
              agents={agents}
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
