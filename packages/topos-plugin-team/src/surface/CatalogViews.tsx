import { Button, Dropdown, Modal, Tag, Tooltip } from 'antd';
import { Cloud, DotsThree, Pencil, Plus, Terminal, Trash } from '@phosphor-icons/react';
import { useState, type ReactNode } from 'react';

import type { AgentProfile } from '../agent-profile.js';
import { AgentBadge, AgentFace } from './AgentBadge.js';
import { AgentDetailDialog } from './AgentDialogs.js';
import type { LocalAgentProvider } from '../agent-profile.js';
import { AgentAvatar } from '@topos/ui/agent.js';
import { teamEditable, type CollaborationTeam } from './CollaborationPane.js';
import type { AgentChoice } from './TeamBuilder.js';
import styles from './collaboration-pane.module.css';

interface AgentRow {
  readonly id: string;
  readonly avatarId: string;
  readonly name: string;
  readonly description: string;
  readonly runtime: 'topos' | 'local-cli' | 'a2a';
  readonly version?: string | undefined;
  readonly provider?: LocalAgentProvider | undefined;
  readonly builtin: boolean;
  readonly profile?: AgentProfile | undefined;
  readonly tags: readonly string[];
}

/**
 * 目录卡上那一枚脸。**用户自己传过头像就画那张图，没传才轮到既有的退化**（本机命令行
 * 那几家退到自己的品牌标志，其余退到按标识生成的那一枚）。
 *
 * 头像压过品牌标志是**用户的显式选择压过约定**：他为这一位挑了一张脸，而这一行仍画着
 * 产品标志的话，同一位在屏幕上看起来就是两位。`AgentFace` 那一份反过来——品牌优先、
 * 头像根本轮不到（理由写在它自己的注释里，讲的是**没传头像**的那些），所以自建这一侧
 * 在它之前先判一次。
 *
 * **引用从目录那张表里取，不在这里合成**：自建那一路的头像相对的是工作区而不是包根，
 * 合成规则住在 `summon-catalog.ts` 一处（`cardAvatarOf`）。在这里照着拼第二份的话，
 * 哪天那条规则变了，这一处不会报错——只会永远画兜底图形。**键是专家名**，与转录、
 * 名单那几处同一个；拿档案 id 去查是查不到的，而查不到与"没设头像"在屏幕上同形。
 */
function AgentRowFace(props: { readonly row: AgentRow }) {
  const { row } = props;
  /*
   * 「自设头像压过品牌标志」这条判定**搬进 `AgentFace` 了**（`topos-agent-identity` D8）。
   * 它原本补在这一处，于是小队成员串与群聊头顶那一排仍旧画品牌标志——同一位 Agent
   * 在两屏上两张脸。判定只该有一个主人。
   */
  return (
    <AgentFace id={row.avatarId} name={row.name} runtime={row.runtime} provider={row.provider} />
  );
}

function runtimeText(row: AgentRow): string {
  if (row.runtime === 'topos') {
    return 'Topos 内置';
  }
  if (row.runtime === 'a2a') {
    return '远程 · A2A';
  }
  return `本机${row.version === undefined ? '' : ` · ${row.version}`}`;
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

/**
 * **Agent 页下面那一节：本工作区自己创建的 Agent**（`topos-agent-runtime` D5）。
 *
 * 它此前是一整页（「管理 Agent」那一档），自带标题头与「添加 Agent」。现在标题头与
 * 那枚按钮都归 Agent 页一处出——同一份内容同一时刻只出现一次，而那一页上还有一节
 * 成品包，两个「添加 Agent」会让用户猜它们各添到哪儿去。
 *
 * **只列本工作区自己配的那些**：装进来的 Agent 包在上面那一节（`agentCatalog`），
 * 同一位在一屏上出现两次，用户读不出那是同一位还是两位。
 */
export function AgentCatalogView(props: {
  readonly profiles: readonly AgentProfile[];
  readonly onEdit: (profile: AgentProfile) => void;
  readonly onDelete: (profile: AgentProfile) => Promise<void>;
}) {
  const [deleting, setDeleting] = useState<AgentProfile>();
  const [detail, setDetail] = useState<AgentRow>();
  const [busy, setBusy] = useState(false);
  const rows: readonly AgentRow[] = props.profiles.map((profile) => ({
    id: profile.id,
    avatarId: profile.expert,
    name: profile.displayName,
    description: profile.description,
    runtime: profile.runtime.kind,
    ...(profile.runtime.kind === 'local-cli' ? { provider: profile.runtime.provider } : {}),
    ...(profile.runtime.kind === 'local-cli' && profile.runtime.version !== undefined
      ? { version: profile.runtime.version }
      : {}),
    builtin: false,
    profile,
    tags: profile.tags ?? [],
  }));
  return (
    <div data-collaboration-view="agents">
      <div className={`${styles.agentGrid} ${styles.tableHead}`}>
        <span>Agent</span>
        <span>运行环境</span>
        <span>主要职责</span>
        <span>状态</span>
        <span></span>
      </div>
      {rows.map((row) => (
        <div
          className={`${styles.agentGrid} ${styles.agentRow}`}
          key={`${row.builtin ? 'builtin' : 'profile'}-${row.id}`}
          data-agent-catalog-id={row.id}
        >
          <span className={styles.agentName}>
            <AgentRowFace row={row} />
            {/*
             * **名字这一下打开详情**：能力介绍、擅长领域与「试试这样问我」在行里摆不下，
             * 而它们正是用户判断"要不要用这一位"的依据。入口只有这一个——右侧那枚「⋯」
             * 管的是改与删，两件事不共用一个落点。
             */}
            <button
              type="button"
              className={styles.agentOpen}
              aria-label={`${row.name} 详情`}
              onClick={() => setDetail(row)}
            >
              {row.name}
              <small>本工作区</small>
            </button>
          </span>
          <span>
            {row.runtime === 'a2a' ? <Cloud size={14} /> : <Terminal size={14} />}
            {runtimeText(row)}
          </span>
          <span className={styles.agentDuty}>
            <span>{row.description}</span>
            {/* **一枚都没有就整块不摆**，不是摆一行空标签位（D1 同一条纪律）。 */}
            {row.tags.length === 0 ? null : (
              <span className={styles.agentTags}>
                {row.tags.map((tag) => (
                  <span key={tag} className={styles.agentTag} data-agent-tag="true">
                    {tag}
                  </span>
                ))}
              </span>
            )}
          </span>
          <Tag className={styles.statusTag ?? ''} color="success">
            可用
          </Tag>
          {row.profile === undefined ? (
            <span />
          ) : (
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
                    props.onEdit(row.profile as AgentProfile);
                  } else if (key === 'delete') {
                    setDeleting(row.profile);
                  }
                },
              }}
            >
              <Button
                type="text"
                aria-label={`${row.name} 更多操作`}
                icon={<DotsThree size={15} />}
              />
            </Dropdown>
          )}
        </div>
      ))}
      {rows.length === 0 ? (
        <div className={styles.empty}>
          这个工作区还没有自建 Agent。先配置一个 Agent 运行时，再添加 Agent。
        </div>
      ) : null}
      {/*
       * **详情摆的是这一行的快照**：运行环境那一句已经在行上算过一遍，弹窗再算一遍
       * 就是同一件事两处各答一次，而两次必然漂走。
       */}
      {detail?.profile === undefined ? null : (
        <AgentDetailDialog
          profile={detail.profile}
          runtimeLabel={runtimeText(detail)}
          onClose={() => setDetail(undefined)}
        />
      )}
      <Modal
        title={`删除 ${deleting?.displayName ?? 'Agent'}？`}
        open={deleting !== undefined}
        okText="确认删除"
        cancelText="取消"
        okButtonProps={{ danger: true }}
        confirmLoading={busy}
        onCancel={() => setDeleting(undefined)}
        onOk={async () => {
          if (deleting === undefined) {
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
        <p>将移除该工作区中的角色与运行时绑定。既有任务和会话记录不会被删除。</p>
      </Modal>
    </div>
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
  readonly onCreate: () => void;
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
  const agents = new Map(props.agents.map((agent) => [agent.id, agent]));
  return (
    <section className={styles.view} data-collaboration-view="teams">
      <header className={styles.pageHead}>
        <div>
          <h2>Agent 小队</h2>
          <p>把可复用的 Agent 组成固定小队，并指定唯一的主协调 Agent。</p>
        </div>
        <Button type="primary" icon={<Plus size={14} />} onClick={props.onCreate}>
          组建 Agent 小队
        </Button>
      </header>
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
                     * 在不在场（`rules/ux-design-principles.md` §2）。判据与「⋯」同一个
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
        okButtonProps={{ danger: true }}
        confirmLoading={busy}
        onCancel={() => setDeleting(undefined)}
        onOk={async () => {
          if (deleting === undefined) {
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
