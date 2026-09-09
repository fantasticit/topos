import { Button, Input, Select } from 'antd';
import { Bot, ChevronRight, Folder, Hash, MessageSquare, Send, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { SummonRef } from '@topos/core/protocol';

import { AgentBadge } from './AgentBadge.js';
import type { CollaborationTeam } from './CollaborationPane.js';
import styles from './collaboration-pane.module.css';

export function GroupChatView(props: {
  readonly teams: readonly CollaborationTeam[];
  readonly workspaceId: string;
  readonly workspaces: readonly { readonly id: string; readonly name: string }[];
  readonly onWorkspace?: ((id: string) => void) | undefined;
  readonly onOpenTeams: () => void;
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
  const appendMention = (member: string) => {
    setText(
      (current) => `${current}${current === '' || current.endsWith(' ') ? '' : ' '}@${member} `,
    );
  };
  return (
    <section className={styles.groupChat} data-collaboration-view="chat">
      <aside className={styles.groupRail}>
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
        <div className={styles.railLabel}>群聊</div>
        <nav aria-label="项目群聊">
          {props.teams.map((item) => (
            <button
              type="button"
              data-active={String(item.id === team?.id)}
              key={item.id}
              onClick={() => setTeamId(item.id)}
            >
              <MessageSquare size={15} />
              <span>{item.displayName ?? item.id}</span>
            </button>
          ))}
        </nav>
        <div className={styles.railLabel}>工作主题</div>
        <div className={styles.topicHint}>
          <Hash size={14} />
          <span>发送消息后创建真实任务</span>
        </div>
        <Button type="text" className={styles.railFooter ?? ''} onClick={props.onOpenTeams}>
          ＋ 新建群聊
        </Button>
      </aside>
      {team === undefined ? (
        <div className={styles.noTeam}>
          <Bot size={30} />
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
              <div>
                <strong>{team.displayName ?? team.id}</strong>
                <span>主协调 Agent · {team.members.length + 1} 名成员</span>
              </div>
              <div className={styles.memberDots} aria-hidden="true">
                <AgentBadge name="主协调 Agent" runtime="topos" />
                {team.members.slice(0, 3).map((member) => (
                  <AgentBadge name={member} key={member} />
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
                  <Sparkles size={15} />
                  <strong>任务将按消息内容编排</strong>
                </div>
                <div className={styles.workflowSteps}>
                  <span>理解目标</span>
                  <ChevronRight size={14} />
                  <span>创建工作项</span>
                  <ChevronRight size={14} />
                  <span>成员执行与评审</span>
                </div>
              </div>
            </div>
            <div className={styles.composer}>
              <div className={styles.mentions}>
                {team.members.map((member) => (
                  <Button key={member} size="small" onClick={() => appendMention(member)}>
                    @{member}
                  </Button>
                ))}
              </div>
              <Input.TextArea
                aria-label="协作任务"
                rows={3}
                value={text}
                placeholder="描述目标，或输入 @ 指定 Agent…"
                onChange={(event) => setText(event.target.value)}
              />
              <div className={styles.sendRow}>
                <span>
                  <Folder size={13} />
                  发送后进入{' '}
                  {props.workspaces.find((item) => item.id === props.workspaceId)?.name ??
                    props.workspaceId}{' '}
                  的任务记录
                </span>
                <Button
                  type="primary"
                  aria-label="发起协作"
                  icon={<Send size={14} />}
                  disabled={text.trim() === '' || props.onSummonTask === undefined}
                  onClick={() => props.onSummonTask?.({ kind: 'team', id: team.id }, text.trim())}
                >
                  发送
                </Button>
              </div>
            </div>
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
                <AgentBadge name={member} />
                <div>
                  <strong>{member}</strong>
                  <span>按 @ 与工作项参与</span>
                </div>
                <em>可用</em>
              </div>
            ))}
            <div className={styles.rosterContext}>
              <h3>协作上下文</h3>
              <div>
                <Folder size={14} />
                <span>
                  {props.workspaces.find((item) => item.id === props.workspaceId)?.name ??
                    props.workspaceId}
                </span>
              </div>
              <div>
                <MessageSquare size={14} />
                <span>消息、工作项与运行记录关联保存</span>
              </div>
            </div>
          </aside>
        </>
      )}
    </section>
  );
}
