import { usePageLocation } from '@topos/ui/shared/ui/use-page-location.js';
import { useCallback, useEffect, useState, useRef } from 'react';
import { Avatar, Button, Dropdown, Empty, Spin } from 'antd';
import { Ellipsis, PanelRight } from '@topos/ui/shared/ui/icons.js';
import type { Companion, Conversation } from '../types.js';
import type { CompanionPort } from './port.js';
import { CreateDialog } from './CreateDialog.js';
import { ConversationView } from './ConversationView.js';
import { ProfileView } from './ProfileView.js';
import styles from './surface.module.css';

const avatar = new URL('../../assets/meyli-avatar-128.png', import.meta.url).href;
export function CompanionApp({
  port,
  input,
}: {
  port: CompanionPort;
  input: Readonly<Record<string, unknown>>;
}) {
  const [people, setPeople] = useState<Companion[]>([]);
  const [chats, setChats] = useState<Conversation[]>([]);
  const [location, navigate, initialize] = usePageLocation(port.location, {
    selected: '',
    view: 'conversation',
  });
  const { selected, view } = location;
  const setSelected = (selected: string) => navigate((current) => ({ ...current, selected }));
  const setView = (view: string) => navigate((current) => ({ ...current, view }));
  const mainConversations = useRef(new Set<string>());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [panel, setPanel] = useState(false);
  const [retry, setRetry] = useState(0);
  const refresh = useCallback(async () => {
    if (!port.workspaceId) {
      setLoading(false);
      return;
    }
    const companions = await port.companions();
    const conversations = await port.conversations();
    setPeople(companions);
    setChats(conversations.filter((one) => one.kind === 'main'));
    mainConversations.current = new Set(
      conversations.filter((one) => one.kind === 'main').map((one) => one.id),
    );
    return companions;
  }, [port]);
  useEffect(() => {
    let current = true;
    setLoading(true);
    void refresh()
      .then(async (companions) => {
        const id =
          typeof input.conversationId === 'string'
            ? input.conversationId
            : companions?.find((one) => !['deleted', 'archived'].includes(one.status))
                ?.conversationId;
        const one = companions?.find((item) => item.conversationId === id);
        if (one && !mainConversations.current.has(id!)) {
          await port.read('companions.ensure-main', { id: one.id });
        }
        if (current) {
          initialize({
            selected: id ?? '',
            view: input.view === 'create' ? 'create' : 'conversation',
          });
          setError('');
        }
      })
      .catch(() => {
        if (current) {
          setError('对话无法打开，请确认工作区与角色能力可用后重试。');
        }
      })
      .finally(() => {
        if (current) {
          setLoading(false);
        }
      });
    return () => {
      current = false;
    };
  }, [port, input, refresh, retry]);
  const companion = people.find((one) => one.conversationId === selected);
  const conversation = chats.find((one) => one.id === selected);
  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div className={styles.titleIdentity}>
          {companion ? (
            <Avatar size={24} src={companion.builtin === true ? avatar : undefined}>
              {companion.name.slice(0, 1)}
            </Avatar>
          ) : null}
          <h1>{companion?.name ?? '伙伴'}</h1>
        </div>
        <div>
          {companion ? (
            <>
              <Dropdown
                trigger={['click']}
                menu={{
                  items: [
                    { key: 'profile', label: '伙伴资料' },
                    { key: 'memory', label: '记忆' },
                  ],
                  onClick: ({ key }) => setView(key),
                }}
              >
                <Button type="text" aria-label="更多对话操作" icon={<Ellipsis size={18} />} />
              </Dropdown>
              <Button
                type="text"
                aria-label={panel ? '收起侧栏' : '打开侧栏'}
                aria-pressed={panel}
                icon={<PanelRight size={18} />}
                onClick={() => setPanel((value) => !value)}
              />
            </>
          ) : null}
        </div>
      </header>
      {error ? (
        <div className={styles.notice} role="alert">
          {error}
          <Button onClick={() => setRetry((value) => value + 1)}>重试</Button>
        </div>
      ) : null}
      {!port.workspaceId ? <Empty description="请先选择工作区" /> : null}
      {loading ? <Spin className={styles.loading ?? ''} /> : null}
      {!loading && view === 'conversation' && conversation ? (
        <div className={styles.chatColumns}>
          <ConversationView
            key={conversation.id}
            port={port}
            conversation={conversation}
            companions={people}
          />
          {panel ? (
            <aside className={styles.conversationDetails} aria-label="对话资料">
              <h2>对话资料</h2>
              <p>查看当前伙伴的资料与独立记忆。</p>
              <Button onClick={() => setView('profile')}>基本资料</Button>
              <Button onClick={() => setView('memory')}>管理记忆</Button>
            </aside>
          ) : null}
        </div>
      ) : null}
      {!loading && !conversation && port.workspaceId ? (
        <Empty description="尚无可用伙伴">
          <Button onClick={() => setView('create')}>新建伙伴</Button>
        </Empty>
      ) : null}
      {companion && ['profile', 'memory', 'routines', 'connection'].includes(view) ? (
        <ProfileView
          port={port}
          companion={companion}
          view={view}
          navigate={setView}
          refreshed={async () => {
            await refresh();
          }}
        />
      ) : null}
      {view === 'create' ? (
        <CreateDialog
          port={port}
          onClose={() => setView('conversation')}
          onCreated={async (id) => {
            await refresh();
            setSelected(id);
            setView('conversation');
          }}
        />
      ) : null}
    </main>
  );
}
