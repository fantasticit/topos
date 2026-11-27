import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Empty, Input, Space, Spin } from 'antd';
import { GearSix } from '@phosphor-icons/react';
import type { Companion, Conversation } from '../types.js';
import type { CompanionPort } from './port.js';
import { CreateDialog } from './CreateDialog.js';
import { ConversationView } from './ConversationView.js';
import { ProfileView } from './ProfileView.js';
import styles from './surface.module.css';

export function CompanionApp({
  port,
  input,
}: {
  port: CompanionPort;
  input: Readonly<Record<string, unknown>>;
}) {
  const [companions, setCompanions] = useState<Companion[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selected, setSelected] = useState(
    typeof input.conversationId === 'string' ? input.conversationId : '',
  );
  const [view, setView] = useState(typeof input.view === 'string' ? input.view : 'roster');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const refresh = useCallback(async () => {
    if (!port.workspaceId) {
      setLoading(false);
      return;
    }
    try {
      const [people, chats] = await Promise.all([port.companions(), port.conversations()]);
      if (alive.current) {
        setCompanions(people);
        setConversations(chats);
        setError('');
      }
    } catch {
      if (alive.current) {
        setError('记录暂时无法读取，请重试。');
      }
    } finally {
      if (alive.current) {
        setLoading(false);
      }
    }
  }, [port]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  const current = useMemo(
    () => conversations.find((one) => one.id === selected),
    [conversations, selected],
  );
  const companion = companions.find((one) => one.conversationId === selected);
  const open = (conversation: Conversation) => {
    setSelected(conversation.id);
    setView('conversation');
  };
  const navigate = (next: string) => {
    setView(next);
  };
  const created = async (id: string) => {
    await refresh();
    setSelected(id);
    setView('conversation');
  };
  const title = pageTitle(view, current);
  return (
    <main className={styles.page ?? ''}>
      <header className={styles.header ?? ''}>
        <h1>{title}</h1>
        <Space>
          {view === 'conversation' && companion ? (
            <Button
              type="text"
              icon={<GearSix size={20} />}
              aria-label="伙伴资料与设置"
              onClick={() => setView('profile')}
            />
          ) : null}
          {view !== 'roster' ? (
            <Button onClick={() => setView('roster')}>全部伙伴</Button>
          ) : (
            <Button type="primary" onClick={() => setView('create')}>
              新建伙伴
            </Button>
          )}
        </Space>
      </header>
      {error ? (
        <div className={styles.notice ?? ''} role="alert">
          {error}
          <Button size="small" onClick={() => void refresh()}>
            重试
          </Button>
        </div>
      ) : null}
      {!port.workspaceId ? <Empty description="请先选择工作区" /> : null}
      {port.workspaceId && loading ? <Spin className={styles.loading ?? ''} /> : null}
      {port.workspaceId && !loading ? (
        <>
          {view === 'conversation' && current ? (
            <ConversationView
              key={current.id}
              port={port}
              conversation={current}
              companions={companions}
              onOpen={(chat) => {
                setConversations((current) =>
                  current.some((one) => one.id === chat.id) ? current : [...current, chat],
                );
                open(chat);
              }}
            />
          ) : null}
          {['profile', 'memory', 'routines', 'connection'].includes(view) && companion ? (
            <ProfileView
              port={port}
              companion={companion}
              view={view}
              navigate={navigate}
              refreshed={refresh}
            />
          ) : null}
          {view === 'import' ? <ImportState port={port} /> : null}
          {view === 'roster' || ['create', 'group', 'direct'].includes(view) ? (
            <div className={styles.scroll ?? ''}>
              <div className={styles.content ?? ''}>
                <div className={styles.toolbar ?? ''}>
                  <p>角色定义与伙伴独立保存。</p>
                  <Input.Search
                    aria-label="搜索伙伴"
                    placeholder="搜索伙伴"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                  />
                </div>
                <Space wrap>
                  <Button
                    onClick={() => setView('group')}
                    disabled={companions.filter((one) => one.status === 'active').length < 2}
                  >
                    新建群聊
                  </Button>
                  <Button
                    onClick={() => setView('direct')}
                    disabled={companions.filter((one) => one.status === 'active').length < 2}
                  >
                    伙伴间私聊
                  </Button>
                  <Button onClick={() => setView('import')}>从本机导入</Button>
                </Space>
                {companions.length === 0 ? (
                  <Empty description="还没有伙伴">
                    <Button type="primary" onClick={() => setView('create')}>
                      新建伙伴
                    </Button>
                  </Empty>
                ) : null}
                {companions
                  .filter((one) => one.name.includes(search))
                  .map((one) => (
                    <section className={styles.listRow ?? ''} key={one.id}>
                      <div>
                        <strong>{one.name}</strong>
                        <p>{one.definition.persona.description}</p>
                        <small>{statusName(one.status)}</small>
                      </div>
                      <Space>
                        <Button
                          onClick={() => {
                            setSelected(one.conversationId);
                            setView('profile');
                          }}
                        >
                          资料
                        </Button>
                        <Button
                          type="primary"
                          onClick={() => {
                            void port
                              .read('companions.ensure-main', { id: one.id })
                              .then(() => {
                                const chat = conversations.find(
                                  (item) => item.id === one.conversationId,
                                );
                                if (chat) {
                                  open(chat);
                                }
                              })
                              .catch(() => setError('对话无法打开，请检查伙伴状态后重试。'));
                          }}
                        >
                          打开对话
                        </Button>
                      </Space>
                    </section>
                  ))}
                {conversations
                  .filter((one) => one.kind === 'group' || one.kind === 'direct')
                  .map((one) => (
                    <section key={one.id} className={styles.listRow ?? ''}>
                      <strong>{one.name || '伙伴间私聊'}</strong>
                      <Button onClick={() => open(one)}>打开对话</Button>
                    </section>
                  ))}
              </div>
            </div>
          ) : null}
          {['create', 'group', 'direct'].includes(view) ? (
            <CreateDialog
              kind={view}
              port={port}
              companions={companions}
              onClose={() =>
                setView((current) =>
                  ['create', 'group', 'direct'].includes(current) ? 'roster' : current,
                )
              }
              onCreated={created}
            />
          ) : null}
          {view === 'conversation' && !current ? (
            <Empty description="对话不存在或已不可用">
              <Button onClick={() => setView('roster')}>返回伙伴列表</Button>
            </Empty>
          ) : null}
        </>
      ) : null}
    </main>
  );
}
function statusName(status: string) {
  return (
    (
      {
        active: '可用',
        paused: '已暂停',
        pausing: '正在暂停',
        archived: '已归档',
        'needs-attention': '需要处理',
        provisioning: '正在准备',
      } as Record<string, string>
    )[status] ?? '不可用'
  );
}
function ImportState({ port }: { port: CompanionPort }) {
  const [state, setState] = useState<'loading' | 'unavailable' | 'unsupported' | 'failed'>(
    'loading',
  );
  useEffect(() => {
    let current = true;
    void port.read<{ available: boolean }>('companions.import-availability').then(
      (result) => {
        if (current) {
          setState(result.available ? 'unsupported' : 'unavailable');
        }
      },
      () => {
        if (current) {
          setState('failed');
        }
      },
    );
    return () => {
      current = false;
    };
  }, [port]);
  return (
    <div className={styles.content ?? ''}>
      {state === 'loading' ? <Spin /> : <Empty description={importMessage(state)} />}
    </div>
  );
}

function pageTitle(view: string, current: Conversation | undefined) {
  if (view === 'import') {
    return '从本机导入';
  }
  if (current?.name) {
    return current.name;
  }
  return current?.kind === 'direct' ? '伙伴间私聊' : '伙伴';
}

function importMessage(state: string) {
  if (state === 'failed') {
    return '导入状态暂时无法读取，请稍后重新打开。';
  }
  if (state === 'unsupported') {
    return '当前版本尚未接入角色导入界面，已有角色可通过新建伙伴使用。';
  }
  return '本机角色导入尚未连接。已有角色可通过新建伙伴使用。';
}
