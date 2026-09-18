import { Button, Select, Tooltip } from 'antd';
import { CaretRight, ChatText, Folder, Robot, Sparkle, TreeStructure } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import type { SummonRef } from '@topos/core/protocol';
import type { ComposerSendShortcut } from '@topos/ui/composer-shortcut.js';
import { AgentAvatar } from '@topos/ui/agent.js';
import type { SurfaceSession } from '@topos/ui/surface.js';

import { AgentBadge, AgentFace } from './AgentBadge.js';
import {
  CollaborationComposer,
  type CollaborationReferenceFile,
  type CollaborationReferenceFilesHint,
} from './CollaborationComposer.js';
import type { CollaborationTeam } from './CollaborationPane.js';
import styles from './collaboration-pane.module.css';
import type { AgentChoice } from './TeamBuilder.js';
import { TaskDirectory } from './TaskDirectory.js';

export function GroupChatView(props: {
  readonly teams: readonly CollaborationTeam[];
  readonly agents: readonly AgentChoice[];
  readonly workspaceId: string;
  readonly workspaces: readonly { readonly id: string; readonly name: string }[];
  readonly onWorkspace?: ((id: string) => void) | undefined;
  readonly onOpenTeams: () => void;
  readonly referenceFiles: readonly CollaborationReferenceFile[];
  readonly referenceFilesHint?: CollaborationReferenceFilesHint | undefined;
  readonly composerSendShortcut?: ComposerSendShortcut | undefined;
  readonly onOpenFiles?: (() => void) | undefined;
  readonly onSummonTask?: ((ref: SummonRef, prompt: string) => void) | undefined;
  readonly sessions: readonly SurfaceSession[];
  readonly currentSessionId?: string | undefined;
  readonly onOpenSession?: ((sessionId: string) => void) | undefined;
}) {
  const sessionTeamId = props.sessions.find(
    (session) => session.sessionId === props.currentSessionId && session.summon?.kind === 'team',
  )?.summon?.id;
  const [teamId, setTeamId] = useState(sessionTeamId ?? props.teams[0]?.id);
  const [directoryOpen, setDirectoryOpen] = useState(false);
  const team = props.teams.find((item) => item.id === teamId) ?? props.teams[0];
  useEffect(() => {
    setTeamId((current) => {
      if (sessionTeamId !== undefined && props.teams.some((item) => item.id === sessionTeamId)) {
        return sessionTeamId;
      }
      return props.teams.some((item) => item.id === current) ? current : props.teams[0]?.id;
    });
  }, [props.teams, sessionTeamId]);
  const workspaceName =
    props.workspaces.find((item) => item.id === props.workspaceId)?.name ?? props.workspaceId;
  const identityOf = (id: string) => props.agents.find((agent) => agent.id === id);
  return (
    <section className={styles.groupChat} data-collaboration-view="chat">
      <button
        type="button"
        className={styles.directoryBackdrop}
        data-open={String(directoryOpen)}
        aria-label="关闭任务目录"
        onClick={() => setDirectoryOpen(false)}
      />
      <aside className={styles.groupRail} data-open={String(directoryOpen)}>
        <header>
          <h2>项目群聊</h2>
          <p>与 Agent 团队共同推进工作</p>
        </header>
        <Select
          value={props.workspaceId}
          options={props.workspaces.map((workspace) => ({
            label: workspace.name,
            value: workspace.id,
          }))}
          {...(props.onWorkspace === undefined ? {} : { onChange: props.onWorkspace })}
          aria-label="当前工作空间"
        />
        <div className={styles.railLabel}>项目大厅</div>
        <nav aria-label="项目群聊">
          {props.teams.map((item) => (
            <Tooltip
              title={item.displayName ?? item.id}
              placement="right"
              mouseEnterDelay={0}
              key={item.id}
            >
              <button
                type="button"
                data-active={String(item.id === team?.id)}
                aria-label={item.displayName ?? item.id}
                onClick={() => setTeamId(item.id)}
              >
                <span className={styles.teamDirectoryAvatar}>
                  <AgentAvatar avatar={item.avatar} icon="users-round" fill />
                </span>
                <span className={styles.teamDirectoryName}>{item.displayName ?? item.id}</span>
              </button>
            </Tooltip>
          ))}
        </nav>
        <div className={styles.railLabel}>任务</div>
        {team === undefined ? null : (
          <TaskDirectory
            sessions={props.sessions}
            workspaceId={props.workspaceId}
            teamId={team.id}
            onOpenSession={(sessionId) => {
              setDirectoryOpen(false);
              props.onOpenSession?.(sessionId);
            }}
          />
        )}
        <Button type="text" className={styles.railFooter ?? ''} onClick={props.onOpenTeams}>
          ＋ 新建群聊
        </Button>
      </aside>
      {team === undefined ? (
        <div className={styles.noTeam}>
          <Robot size={30} />
          <h2>先组建一支 Agent 小队</h2>
          <p>确定协调者与执行成员后，即可在群聊中通过 @ 指派任务。</p>
          <Button type="primary" onClick={props.onOpenTeams}>
            组建 Agent 小队
          </Button>
        </div>
      ) : (
        <>
          <div className={styles.threadColumn}>
            <header className={styles.threadHead}>
              <Tooltip title="任务目录" mouseEnterDelay={0}>
                <button
                  type="button"
                  className={styles.directoryToggle}
                  aria-label="打开任务目录"
                  aria-expanded={directoryOpen}
                  onClick={() => setDirectoryOpen(true)}
                >
                  <TreeStructure size={17} />
                </button>
              </Tooltip>
              <div>
                <strong>{team.displayName ?? team.id}</strong>
                <span>主协调 Agent · {team.members.length + 1} 名成员</span>
              </div>
              <div className={styles.memberDots} aria-hidden="true">
                <AgentBadge name="主协调 Agent" runtime="topos" />
                {team.members.slice(0, 3).map((member) => (
                  <AgentFace
                    id={member}
                    name={identityOf(member)?.name ?? member}
                    provider={identityOf(member)?.provider}
                    key={member}
                  />
                ))}
              </div>
            </header>
            <div className={styles.threadStage}>
              <div className={styles.coordinatorMessage}>
                <AgentBadge name="主协调 Agent" runtime="topos" />
                <div>
                  <strong>主协调 Agent</strong>
                  <p>
                    描述目标，或 @
                    指定成员。我会创建工作项、安排执行顺序，并在同一条任务中汇总结论。
                  </p>
                </div>
              </div>
              <div className={styles.workflowPreview}>
                <div>
                  <Sparkle size={15} />
                  <strong>任务将按消息内容编排</strong>
                </div>
                <div className={styles.workflowSteps}>
                  <span>理解目标</span>
                  <CaretRight size={14} />
                  <span>创建工作项</span>
                  <CaretRight size={14} />
                  <span>成员执行与评审</span>
                </div>
              </div>
            </div>
            <CollaborationComposer
              members={team.members.map((id) => ({
                id,
                displayName: identityOf(id)?.name ?? id,
                ...(identityOf(id)?.provider === undefined
                  ? {}
                  : { provider: identityOf(id)?.provider }),
              }))}
              files={props.referenceFiles}
              filesHint={props.referenceFilesHint}
              sendShortcut={props.composerSendShortcut}
              workspaceName={workspaceName}
              disabled={props.onSummonTask === undefined}
              onOpenFiles={props.onOpenFiles}
              onSubmit={(prompt) => props.onSummonTask?.({ kind: 'team', id: team.id }, prompt)}
            />
          </div>
          <aside className={styles.roster}>
            <header>
              <h3>群成员 · {team.members.length + 1}</h3>
              <button type="button" onClick={props.onOpenTeams}>
                管理成员
              </button>
            </header>
            <div className={styles.rosterMember}>
              <AgentBadge name="主协调 Agent" runtime="topos" />
              <div>
                <strong>主协调 Agent</strong>
                <span>任务拆解与调度</span>
              </div>
              <em>在线</em>
            </div>
            {team.members.map((member) => (
              <div className={styles.rosterMember} key={member}>
                <AgentFace
                  id={member}
                  name={identityOf(member)?.name ?? member}
                  provider={identityOf(member)?.provider}
                />
                <div>
                  <strong>{identityOf(member)?.name ?? member}</strong>
                  <span>按 @ 与工作项参与</span>
                </div>
                <em>可用</em>
              </div>
            ))}
            <div className={styles.rosterContext}>
              <h3>协作上下文</h3>
              <div>
                <Folder size={14} />
                <span>{workspaceName}</span>
              </div>
              <div>
                <ChatText size={14} />
                <span>消息、工作项与运行记录关联保存</span>
              </div>
            </div>
          </aside>
        </>
      )}
    </section>
  );
}
