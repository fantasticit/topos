import { useWaitIndicator } from '@topos/ui/shared/ui/use-wait-indicator.js';
import { Dropdown, Modal, Tag, Tooltip } from 'antd';
import { Button } from '@topos/ui/controls.js';
import { DotsThree, Pencil, Trash } from '@phosphor-icons/react';
import { useState, type ReactNode } from 'react';

import { AgentBadge, AgentFace } from './AgentBadge.js';
import { AgentAvatar } from '@topos/ui/agent.js';
import { teamEditable, type CollaborationTeam } from './CollaborationPane.js';
import type { AgentChoice } from './TeamBuilder.js';
import styles from './collaboration-pane.module.css';

export interface CatalogAgent {
  readonly id: string;
  readonly name: string;
  readonly description?: string | undefined;
  readonly runtime?: string | undefined;
  readonly provider?: AgentChoice['provider'] | undefined;
  readonly workspace: boolean;
}

function teamRuntimeText(runtime?: string): string {
  if (runtime === 'local-cli') {
    return '本机运行';
  }
  if (runtime === 'a2a') {
    return '远程服务';
  }
  return 'Topos 内置';
}

export function AgentCatalogView(props: {
  readonly agents: readonly CatalogAgent[];
  readonly onEdit: (agent: CatalogAgent) => void;
  readonly onDelete: (agent: CatalogAgent) => Promise<void>;
}) {
  const [deleting, setDeleting] = useState<CatalogAgent>();
  const [busy, setBusy] = useState(false);
  const showDeleting = useWaitIndicator(busy);
  return (
    <>
      <div className={styles.teamList} data-agent-catalog="owner">
        {props.agents.map((agent) => (
          <div className={styles.teamRow} data-agent-row={agent.id} key={agent.id}>
            <div className={styles.teamOpen}>
              <AgentFace
                id={agent.id}
                name={agent.name}
                runtime={agent.runtime}
                provider={agent.provider}
              />
              <div className={styles.teamSummary}>
                <div className={styles.agentHeading}>
                  <Tooltip title={agent.name} mouseEnterDelay={0}>
                    <strong>{agent.name}</strong>
                  </Tooltip>
                  <Tag className={styles.originTag ?? ''}>
                    {agent.workspace ? '工作区' : '随应用提供'}
                  </Tag>
                  <span>{teamRuntimeText(agent.runtime)}</span>
                </div>
                <span className={styles.teamDescription}>
                  {agent.description ?? '按任务要求参与协作'}
                </span>
              </div>
            </div>
            {agent.workspace ? (
              <Dropdown
                trigger={['click']}
                menu={{
                  items: [
                    { key: 'edit', label: '编辑 Agent', icon: <Pencil size={14} /> },
                    { type: 'divider' },
                    {
                      key: 'delete',
                      label: '删除 Agent',
                      danger: true,
                      icon: <Trash size={14} />,
                    },
                  ],
                  onClick: ({ key }) => {
                    if (key === 'edit') {
                      props.onEdit(agent);
                    } else if (key === 'delete') {
                      setDeleting(agent);
                    }
                  },
                }}
              >
                <Button
                  type="text"
                  aria-label={`${agent.name} 更多操作`}
                  icon={<DotsThree size={15} />}
                />
              </Dropdown>
            ) : null}
          </div>
        ))}
      </div>
      {props.agents.length === 0 ? (
        <div className={styles.empty}>还没有 Agent。添加后即可在任务中指派它。</div>
      ) : null}
      <Modal
        title={`删除 ${deleting?.name ?? 'Agent'}？`}
        open={deleting !== undefined}
        okText="确认删除"
        cancelText="取消"
        okButtonProps={{ danger: true, 'aria-busy': busy, 'aria-disabled': busy }}
        confirmLoading={showDeleting}
        onCancel={() => setDeleting(undefined)}
        onOk={async () => {
          if (busy || deleting === undefined) {
            return;
          }
          setBusy(true);
          try {
            await props.onDelete(deleting);
            setDeleting(undefined);
          } catch {
            // 页面级 Alert 展示具体错误，确认框保留以便重试或取消。
          } finally {
            setBusy(false);
          }
        }}
      >
        <p>该 Agent 将无法用于后续协作。既有任务和会话记录不会被删除。</p>
      </Modal>
    </>
  );
}

export function TeamCatalogView(props: {
  readonly teams: readonly CollaborationTeam[];
  readonly agents: readonly AgentChoice[];
  /**
   * 宿主渲染好的那块目录（卡片网格 + 详情弹窗）。**给了就摆它，下面那一行一条的
   * 列表整个不出现**——同一份内容同一时刻只出现一次。
   * **不给即退回列表**，不是一片空白（`topos-agent-squad-ux` UX-01）。
   */
  readonly catalog?: ReactNode | undefined;
  /**
   * **开一件新任务并带上这一队。** 小队行的主动作。
   *
   * 「项目群聊」撤掉之后，「把一队人用起来」这件事落在这里（`topos-agent-ia` D4）。
   * **不给即那一下禁用**：宿主没有这条路时，摆一个点了没反应的行比摆一个明说
   * 点不了的行更糟。
   */
  readonly onStart?: ((team: CollaborationTeam) => void) | undefined;
  readonly onEdit: (team: CollaborationTeam) => Promise<void>;
  readonly onDelete: (team: CollaborationTeam) => Promise<void>;
}) {
  const [deleting, setDeleting] = useState<CollaborationTeam>();
  const [busy, setBusy] = useState(false);
  const showDeleting = useWaitIndicator(busy);
  const agents = new Map(props.agents.map((agent) => [agent.id, agent]));
  return (
    <section className={styles.view} data-collaboration-view="teams">
      {props.catalog === undefined ? (
        <div className={styles.teamList}>
          {props.teams.map((team) => (
            <div className={styles.teamRow} key={team.id}>
              <button
                type="button"
                className={styles.teamOpen}
                aria-label={team.displayName ?? team.id}
                disabled={props.onStart === undefined}
                onClick={() => props.onStart?.(team)}
              >
                <span className={styles.teamIcon}>
                  <AgentAvatar avatar={team.avatar} icon="users-round" fill />
                </span>
                <div className={styles.teamSummary}>
                  <div className={styles.teamHeading} data-team-row="heading">
                    {/*
                     * **名字截断了就给全名。** 这一行要同时摆下名字、来源、人数与头像
                     * 串，长名字必然被截；悬停给全名是这一档唯一说得出完整名字的地方
                     * （从前那一份在「项目群聊」的小队入口上，那一屏撤了）。
                     */}
                    <Tooltip title={team.displayName ?? team.id} mouseEnterDelay={0}>
                      <strong data-team-name="true">{team.displayName ?? team.id}</strong>
                    </Tooltip>
                    {/*
                     * **来源标记**：一个列表里装着两支来源，而区别不能只靠那个「⋯」
                     * 在不在场（`control/rules/ux-design-principles.md` §2）。判据与「⋯」同一个
                     * （`teamEditable`），因此两处不会各自漂走。
                     */}
                    <Tag
                      className={styles.originTag ?? ''}
                      data-team-origin={teamEditable(team) ? 'workspace' : 'package'}
                    >
                      {teamEditable(team) ? '工作区' : '随应用提供'}
                    </Tag>
                    <span data-team-member-count>{team.members.length + 1} 名成员</span>
                    <div className={styles.teamAvatars} data-team-avatar-stack>
                      <Tooltip title="主协调 Agent · Topos 内置" mouseEnterDelay={0}>
                        <span className={styles.teamAvatarItem} data-team-agent-role="coordinator">
                          <AgentBadge name="主协调 Agent" runtime="topos" />
                        </span>
                      </Tooltip>
                      {team.members.slice(0, 3).map((member) => {
                        const agent = agents.get(member);
                        const name = agent?.name ?? member;
                        const runtime = agent?.runtime;
                        return (
                          <Tooltip
                            title={`${name} · ${teamRuntimeText(runtime)}`}
                            mouseEnterDelay={0}
                            key={member}
                          >
                            <span
                              className={styles.teamAvatarItem}
                              data-team-agent-id={member}
                              aria-label={name}
                            >
                              <AgentFace
                                id={member}
                                name={name}
                                runtime={runtime}
                                provider={agent?.provider}
                              />
                            </span>
                          </Tooltip>
                        );
                      })}
                      {team.members.length > 3 ? (
                        <Tooltip
                          title={`还有 ${team.members.length - 3} 名成员`}
                          mouseEnterDelay={0}
                        >
                          <span
                            className={styles.teamAvatarOverflow}
                            data-team-member-overflow={team.members.length - 3}
                            aria-label={`还有 ${team.members.length - 3} 名成员`}
                          >
                            +{team.members.length - 3}
                          </span>
                        </Tooltip>
                      ) : null}
                    </div>
                  </div>
                  <span className={styles.teamDescription}>
                    {team.description ?? '固定成员与唯一主协调 Agent'}
                  </span>
                </div>
              </button>
              {teamEditable(team) ? (
                <Dropdown
                  trigger={['click']}
                  menu={{
                    items: [
                      { key: 'edit', label: '编辑小队', icon: <Pencil size={14} /> },
                      { type: 'divider' },
                      {
                        key: 'delete',
                        label: '删除小队',
                        danger: true,
                        icon: <Trash size={14} />,
                      },
                    ],
                    onClick: ({ key }) => {
                      if (key === 'edit') {
                        void props.onEdit(team).catch(() => undefined);
                      } else if (key === 'delete') {
                        setDeleting(team);
                      }
                    },
                  }}
                >
                  <Button
                    type="text"
                    aria-label={`${team.displayName ?? team.id} 更多操作`}
                    icon={<DotsThree size={15} />}
                  />
                </Dropdown>
              ) : null}
            </div>
          ))}
        </div>
      ) : (
        props.catalog
      )}
      {props.catalog === undefined && props.teams.length === 0 ? (
        <div className={styles.empty}>还没有 Agent 小队。组建后即可在任务中召集它。</div>
      ) : null}
      <Modal
        title={`删除 ${deleting?.displayName ?? 'Agent 小队'}？`}
        open={deleting !== undefined}
        okText="确认删除"
        cancelText="取消"
        okButtonProps={{ danger: true, 'aria-busy': busy, 'aria-disabled': busy }}
        confirmLoading={showDeleting}
        onCancel={() => setDeleting(undefined)}
        onOk={async () => {
          if (busy || deleting === undefined) {
            return;
          }
          setBusy(true);
          try {
            await props.onDelete(deleting);
            setDeleting(undefined);
          } catch {
            // 具体错误由页面级 Alert 展示；确认框保留，允许用户修正后重试或取消。
          } finally {
            setBusy(false);
          }
        }}
      >
        <p>该小队将无法用于后续协作。既有任务和会话记录不会被删除。</p>
      </Modal>
    </section>
  );
}
