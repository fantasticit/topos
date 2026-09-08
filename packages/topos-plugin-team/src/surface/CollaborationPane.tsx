import { Alert, Button, Card, Empty, Input, Select, Tabs, Tag } from 'antd';
import { Bot, Cable, Laptop, Plus, RefreshCw, Send, Sparkles, UsersRound } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { SummonRef } from '@topos/core/protocol';

import type { AgentProfile } from '../agent-profile.js';
import { AgentDialogs } from './AgentDialogs.js';
import type { CollaborationService, TeamDraft } from './model.js';
import { TeamBuilder, type AgentChoice } from './TeamBuilder.js';
import styles from './collaboration-pane.module.css';

export interface CollaborationTeam {
  readonly id: string;
  readonly displayName?: string | undefined;
  readonly description?: string | undefined;
  readonly members: readonly string[];
}

export interface CollaborationExpert {
  readonly id: string;
  readonly displayName?: string | undefined;
  readonly description?: string | undefined;
}

export function CollaborationPane(props: {
  readonly service: CollaborationService;
  readonly workspaceId: string;
  readonly workspaces?: readonly { readonly id: string; readonly name: string }[] | undefined;
  readonly onWorkspace?: ((id: string) => void) | undefined;
  readonly experts: readonly CollaborationExpert[];
  readonly teams: readonly CollaborationTeam[];
  readonly onSummonTask?: ((ref: SummonRef, prompt: string) => void) | undefined;
}) {
  const [profiles, setProfiles] = useState<readonly AgentProfile[]>([]);
  const [error, setError] = useState('');
  const [dialog, setDialog] = useState<'custom' | 'local' | 'remote'>();
  const [teamBuilder, setTeamBuilder] = useState(false);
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

  const teams = useMemo(() => [...props.teams, ...draftTeams], [props.teams, draftTeams]);
  const agents: readonly AgentChoice[] = useMemo(() => {
    const choices = [
      ...props.experts.map((item) => ({
        id: item.id,
        name: item.displayName ?? item.id,
        canCoordinate: true,
      })),
      ...profiles.map((item) => ({
        id: item.expert,
        name: item.displayName,
        canCoordinate: item.runtime.kind === 'topos',
      })),
    ];
    return [...new Map(choices.map((item) => [item.id, item])).values()];
  }, [profiles, props.experts]);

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
  };

  return (
    <section className={styles.pane} data-view="agent-collaboration">
      <header className={styles.header}>
        <div>
          <div className={styles.eyebrow}>工作空间协作</div>
          <h1>Agent 协作</h1>
          <p>连接 Agent、组建固定小队，并在任务中通过 @ 明确负责人。</p>
        </div>
        <Select
          className={styles.workspace ?? ''}
          value={props.workspaceId}
          options={(props.workspaces ?? [{ id: props.workspaceId, name: props.workspaceId }]).map(
            (workspace) => ({ label: workspace.name, value: workspace.id }),
          )}
          {...(props.onWorkspace === undefined ? {} : { onChange: props.onWorkspace })}
          aria-label="当前工作空间"
        />
      </header>
      {error !== '' ? <Alert type="error" showIcon message={error} /> : null}
      <Tabs
        className={styles.tabs ?? ''}
        defaultActiveKey="chat"
        items={[
          {
            key: 'chat',
            label: '项目群聊',
            children: <GroupComposer teams={teams} onSummonTask={props.onSummonTask} />,
          },
          {
            key: 'agents',
            label: `Agent 库 ${String(agents.length)}`,
            children: (
              <AgentCatalog
                profiles={profiles}
                experts={props.experts}
                onDialog={setDialog}
                onRefresh={() => void load()}
              />
            ),
          },
          {
            key: 'teams',
            label: `Agent 小队 ${String(teams.length)}`,
            children: <TeamCatalog teams={teams} onCreate={() => setTeamBuilder(true)} />,
          },
        ]}
      />
      <AgentDialogs
        mode={dialog}
        service={props.service}
        workspaceId={props.workspaceId}
        onClose={() => setDialog(undefined)}
        onSaved={() => void load()}
      />
      <TeamBuilder
        open={teamBuilder}
        agents={agents}
        onClose={() => setTeamBuilder(false)}
        onSave={saveTeam}
      />
    </section>
  );
}

function GroupComposer(props: {
  readonly teams: readonly CollaborationTeam[];
  readonly onSummonTask?: ((ref: SummonRef, prompt: string) => void) | undefined;
}) {
  const [teamId, setTeamId] = useState(props.teams[0]?.id);
  const [text, setText] = useState('');
  const team = props.teams.find((item) => item.id === teamId) ?? props.teams[0];
  useEffect(() => {
    if (teamId === undefined && props.teams[0] !== undefined) {
      setTeamId(props.teams[0].id);
    }
  }, [props.teams, teamId]);
  if (team === undefined) {
    return (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description="还没有 Agent 小队。先到「Agent 小队」组建一支固定队伍。"
      />
    );
  }
  const appendMention = (member: string) => {
    setText(
      (current) => `${current}${current === '' || current.endsWith(' ') ? '' : ' '}@${member} `,
    );
  };
  return (
    <div className={styles.chatLayout}>
      <Card className={styles.chatCard ?? ''}>
        <div className={styles.chatHead}>
          <div>
            <strong>{team.displayName ?? team.id}</strong>
            <span>{team.members.length + 1} 位协作者</span>
          </div>
          <Select
            value={team.id}
            options={props.teams.map((item) => ({
              label: item.displayName ?? item.id,
              value: item.id,
            }))}
            onChange={setTeamId}
            aria-label="选择 Agent 小队"
          />
        </div>
        <div className={styles.chatStage}>
          <div className={styles.coordinatorNote}>
            <Sparkles size={17} />
            <div>
              <strong>主协调 Agent 会整理任务</strong>
              <p>
                你可以直接描述目标，也可以 @ 指定成员。工作项、执行状态和结论会进入同一条任务记录。
              </p>
            </div>
          </div>
        </div>
        <div className={styles.mentions}>
          {team.members.map((member) => (
            <Button key={member} size="small" onClick={() => appendMention(member)}>
              @{member}
            </Button>
          ))}
        </div>
        <Input.TextArea
          aria-label="协作任务"
          value={text}
          rows={4}
          placeholder="描述目标，或输入 @ 指定 Agent…"
          onChange={(event) => setText(event.target.value)}
        />
        <div className={styles.sendRow}>
          <span>发送后将在新任务中召集这支小队</span>
          <Button
            type="primary"
            icon={<Send size={14} />}
            disabled={text.trim() === '' || props.onSummonTask === undefined}
            onClick={() => props.onSummonTask?.({ kind: 'team', id: team.id }, text.trim())}
          >
            发起协作
          </Button>
        </div>
      </Card>
      <Card className={styles.roster ?? ''} title="群成员">
        <div className={styles.rosterLead}>
          <span className={styles.avatar}>
            <Sparkles size={16} />
          </span>
          <div>
            <strong>主协调 Agent</strong>
            <span>任务拆解与调度</span>
          </div>
          <Tag color="success">在线</Tag>
        </div>
        {team.members.map((member) => (
          <div className={styles.rosterMember} key={member}>
            <span className={styles.avatar}>
              <Bot size={16} />
            </span>
            <div>
              <strong>{member}</strong>
              <span>按 @ 与工作项参与</span>
            </div>
            <Tag>可用</Tag>
          </div>
        ))}
      </Card>
    </div>
  );
}

function AgentCatalog(props: {
  readonly profiles: readonly AgentProfile[];
  readonly experts: readonly CollaborationExpert[];
  readonly onDialog: (mode: 'custom' | 'local' | 'remote') => void;
  readonly onRefresh: () => void;
}) {
  return (
    <>
      <div className={styles.actions}>
        <Button icon={<Laptop size={14} />} onClick={() => props.onDialog('local')}>
          发现本机 Agent
        </Button>
        <Button icon={<Cable size={14} />} onClick={() => props.onDialog('remote')}>
          接入远程 Agent
        </Button>
        <Button type="primary" icon={<Plus size={14} />} onClick={() => props.onDialog('custom')}>
          自定义 Agent
        </Button>
        <Button aria-label="刷新 Agent" icon={<RefreshCw size={14} />} onClick={props.onRefresh} />
      </div>
      <div className={styles.grid}>
        {props.profiles.map((profile) => (
          <AgentCard
            key={profile.id}
            name={profile.displayName}
            description={profile.description}
            runtime={profile.runtime.kind}
          />
        ))}
        {props.experts.map((expert) => (
          <AgentCard
            key={expert.id}
            name={expert.displayName ?? expert.id}
            description={expert.description ?? 'Topos 内置 Agent'}
            runtime="topos"
          />
        ))}
      </div>
    </>
  );
}

function AgentCard(props: {
  readonly name: string;
  readonly description: string;
  readonly runtime: string;
}) {
  let runtime = 'Topos';
  if (props.runtime === 'local-cli') {
    runtime = '本机';
  } else if (props.runtime === 'a2a') {
    runtime = '远程 A2A';
  }
  return (
    <Card className={styles.agentCard ?? ''}>
      <span className={styles.agentIcon}>
        <Bot size={18} />
      </span>
      <div>
        <strong>{props.name}</strong>
        <p>{props.description}</p>
      </div>
      <Tag>{runtime}</Tag>
    </Card>
  );
}

function TeamCatalog(props: {
  readonly teams: readonly CollaborationTeam[];
  readonly onCreate: () => void;
}) {
  return (
    <>
      <div className={styles.actions}>
        <Button type="primary" icon={<Plus size={14} />} onClick={props.onCreate}>
          组建 Agent 小队
        </Button>
      </div>
      <div className={styles.grid}>
        {props.teams.map((team) => (
          <Card className={styles.teamCard ?? ''} key={team.id}>
            <span className={styles.agentIcon}>
              <UsersRound size={18} />
            </span>
            <div>
              <strong>{team.displayName ?? team.id}</strong>
              <p>{team.description ?? '固定成员与唯一主协调 Agent'}</p>
            </div>
            <div className={styles.teamMembers}>
              {team.members.map((member) => (
                <Tag key={member}>{member}</Tag>
              ))}
            </div>
          </Card>
        ))}
      </div>
    </>
  );
}
