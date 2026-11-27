import { Avatar, Button, Dropdown } from 'antd';
import { DotsThree, Plus, User } from '@phosphor-icons/react';
import { CollectionSearch } from '@topos/ui/shared/ui/CollectionSearch.js';
import type { Companion, Conversation } from '../types.js';
import styles from './companion-roster.module.css';

export function CompanionRosterTools(props: {
  companions: readonly Companion[];
  search: string;
  onSearch: (value: string) => void;
  onView: (view: string) => void;
}) {
  const canConverse = props.companions.filter((one) => one.status === 'active').length >= 2;
  return (
    <div className={styles.actions}>
      <CollectionSearch
        label="搜索伙伴"
        query={props.search}
        onQuery={props.onSearch}
        presentation="expandable"
      />
      <Dropdown
        trigger={['click']}
        menu={{
          items: [
            { key: 'group', label: '新建群聊', disabled: !canConverse },
            { key: 'direct', label: '伙伴间私聊', disabled: !canConverse },
            { type: 'divider' },
            { key: 'import', label: '从本机导入' },
            { key: 'market', label: '发现伙伴' },
          ],
          onClick: ({ key }) => props.onView(key),
        }}
      >
        <Button type="text" aria-label="伙伴更多操作" icon={<DotsThree size={18} />} />
      </Dropdown>
      <Button type="primary" icon={<Plus size={14} />} onClick={() => props.onView('create')}>
        新建伙伴
      </Button>
    </div>
  );
}

export function CompanionRoster(props: {
  companions: readonly Companion[];
  conversations: readonly Conversation[];
  search: string;
  onProfile: (one: Companion) => void;
  onConversation: (one: Companion) => void;
  onOpen: (one: Conversation) => void;
}) {
  const query = props.search.trim().toLocaleLowerCase();
  const people = props.companions.filter((one) =>
    `${one.name} ${one.definition.persona.description}`.toLocaleLowerCase().includes(query),
  );
  const chats = props.conversations.filter(
    (one) => ['group', 'direct'].includes(one.kind) && one.name.toLocaleLowerCase().includes(query),
  );
  if (people.length === 0 && chats.length === 0) {
    return (
      <div className={styles.empty} role="status">
        <p>{query ? '没有符合条件的伙伴或对话' : '新建伙伴，或从侧栏选择已有伙伴开始对话。'}</p>
      </div>
    );
  }
  return (
    <div className={styles.list}>
      {people.map((one) => (
        <article className={styles.row} key={one.id}>
          <button type="button" className={styles.identity} onClick={() => props.onProfile(one)}>
            <Avatar size={44} icon={<User size={22} />} />
            <span className={styles.copy}>
              <strong>{one.name}</strong>
              <span>{one.definition.persona.description}</span>
              {one.status === 'active' ? null : <small>{statusName(one.status)}</small>}
            </span>
          </button>
          <Button size="small" onClick={() => props.onConversation(one)}>
            打开对话
          </Button>
        </article>
      ))}
      {chats.map((one) => (
        <article className={styles.row} key={one.id}>
          <strong>{one.name || '伙伴间私聊'}</strong>
          <Button size="small" onClick={() => props.onOpen(one)}>
            打开对话
          </Button>
        </article>
      ))}
    </div>
  );
}

function statusName(status: Companion['status']) {
  return {
    active: '可用',
    paused: '已暂停',
    pausing: '正在暂停',
    archived: '已归档',
    'needs-attention': '需要处理',
    provisioning: '正在准备',
    deleted: '已删除',
  }[status];
}
