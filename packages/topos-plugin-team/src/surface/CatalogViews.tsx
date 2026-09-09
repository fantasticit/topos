import { Button, Dropdown, Tag } from 'antd';
import { Cloud, MoreHorizontal, Pencil, Plus, ScanLine, Terminal } from 'lucide-react';

import type { AgentProfile } from '../agent-profile.js';
import { AgentBadge, AgentFace } from './AgentBadge.js';
import type { LocalAgentProvider } from '../agent-profile.js';
import { AgentAvatar } from '@topos/ui/agent.js';
import type { CollaborationExpert, CollaborationTeam } from './CollaborationPane.js';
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

export function AgentCatalogView(props: {
  readonly profiles: readonly AgentProfile[];
  readonly experts: readonly CollaborationExpert[];
  readonly onLocal: () => void;
  readonly onRemote: () => void;
  readonly onCustom: () => void;
  readonly onEdit: (profile: AgentProfile) => void;
}) {
  const rows: readonly AgentRow[] = [
    ...props.profiles.map((profile) => ({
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
    })),
    ...props.experts.map((expert) => ({
      id: expert.id,
      avatarId: expert.id,
      name: expert.displayName ?? expert.id,
      description: expert.description ?? 'Topos 内置 Agent',
      runtime: 'topos' as const,
      builtin: true,
    })),
  ];
  const localCount = rows.filter((row) => row.runtime === 'local-cli').length;
  const remoteCount = rows.filter((row) => row.runtime === 'a2a').length;
  return (
    <section className={styles.view} data-collaboration-view="agents">
      <header className={styles.pageHead}>
        <div>
          <h2>Agent</h2>
          <p>创建可复用的工作角色，并为每个角色选择本机或远程运行环境。</p>
        </div>
        <div className={styles.actions}>
          <Button icon={<ScanLine size={14} />} onClick={props.onLocal}>
            扫描本机
          </Button>
          <Button onClick={props.onRemote}>连接远程</Button>
          <Button type="primary" icon={<Plus size={14} />} onClick={props.onCustom}>
            添加 Agent
          </Button>
        </div>
      </header>
      <button type="button" className={styles.discoveryNotice} onClick={props.onLocal}>
        <Terminal size={16} />
        <div>
          <strong>发现并接入本机 Agent</strong>
          <span>扫描 Claude Code 与 Codex CLI，确认后再创建工作角色。</span>
        </div>
        <span>查看扫描结果</span>
      </button>
      <div className={styles.stats}>
        <span>
          <strong>{rows.length}</strong>全部 Agent
        </span>
        <span>
          <strong>{rows.length}</strong>当前可用
        </span>
        <span>
          <strong>{localCount}</strong>本机运行
        </span>
        <span>
          <strong>{remoteCount}</strong>远程服务
        </span>
      </div>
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
            <AgentFace
              id={row.avatarId}
              name={row.name}
              runtime={row.runtime}
              provider={row.provider}
            />
            <b>
              {row.name}
              <small>{row.builtin ? '内置 Agent' : '自定义 Agent'}</small>
            </b>
          </span>
          <span>
            {row.runtime === 'a2a' ? <Cloud size={14} /> : <Terminal size={14} />}
            {runtimeText(row)}
          </span>
          <span>{row.description}</span>
          <Tag color="success">可用</Tag>
          {row.profile === undefined ? (
            <span />
          ) : (
            <Dropdown
              trigger={['click']}
              menu={{
                items: [{ key: 'edit', label: '编辑 Agent', icon: <Pencil size={14} /> }],
                onClick: () => props.onEdit(row.profile as AgentProfile),
              }}
            >
              <Button
                type="text"
                aria-label={`${row.name} 更多操作`}
                icon={<MoreHorizontal size={15} />}
              />
            </Dropdown>
          )}
        </div>
      ))}
      {rows.length === 0 ? (
        <div className={styles.empty}>还没有 Agent。扫描本机或添加一个自定义 Agent。</div>
      ) : null}
    </section>
  );
}

export function TeamCatalogView(props: {
  readonly teams: readonly CollaborationTeam[];
  readonly onCreate: () => void;
  readonly onOpenChat: () => void;
}) {
  return (
    <section className={styles.view} data-collaboration-view="teams">
      <header className={styles.pageHead}>
        <div>
          <h2>Agent 小队</h2>
          <p>把可复用的 Agent 组成固定团队，并指定唯一的主协调 Agent。</p>
        </div>
        <Button type="primary" icon={<Plus size={14} />} onClick={props.onCreate}>
          组建 Agent 小队
        </Button>
      </header>
      <div className={styles.teamList}>
        {props.teams.map((team) => (
          <button type="button" className={styles.teamRow} key={team.id} onClick={props.onOpenChat}>
            <span className={styles.teamIcon}>
              <AgentAvatar avatar={team.avatar} icon="users-round" fill />
            </span>
            <div>
              <strong>{team.displayName ?? team.id}</strong>
              <span>{team.description ?? '固定成员与唯一主协调 Agent'}</span>
            </div>
            <span>{team.members.length + 1} 名成员</span>
            <div className={styles.teamAvatars}>
              <AgentBadge name="主协调 Agent" runtime="topos" />
              {team.members.slice(0, 3).map((member) => (
                <AgentBadge name={member} key={member} />
              ))}
            </div>
          </button>
        ))}
      </div>
      {props.teams.length === 0 ? (
        <div className={styles.empty}>还没有 Agent 小队。组建后即可创建项目群聊。</div>
      ) : null}
    </section>
  );
}
