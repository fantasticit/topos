import { CollectionSearch } from '@topos/ui/shared/ui/CollectionSearch.js';
import { usePageLocation } from '@topos/ui/shared/ui/use-page-location.js';
import { CompanionAction } from './CompanionAction.js';
import { useCallback, useEffect, useState } from 'react';
import { Button, Drawer, Empty, Spin } from 'antd';
import { IdentityAvatar } from '@topos/ui/v6.js';
import type { Companion } from '../types.js';
import type { CompanionPort } from './port.js';
import { CreateDialog } from './CreateDialog.js';
import { ProfileView } from './ProfileView.js';
import styles from './surface.module.css';

export function CompanionApp({
  port,
  input,
}: {
  port: CompanionPort;
  input: Readonly<Record<string, unknown>>;
}) {
  const [query, setQuery] = useState('');
  const [people, setPeople] = useState<Companion[]>([]);
  const [location, navigate] = usePageLocation(port.location, {
    view: String(input.view ?? 'list'),
    selected: typeof input.companionId === 'string' ? input.companionId : '',
  });
  const { view, selected } = location;
  const setView = (view: string) => navigate((current) => ({ ...current, view }));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retryOpen, setRetryOpen] = useState<Companion>();
  const [opening, setOpening] = useState(false);
  const [settingsId, setSettingsId] = useState('');
  const [settingsView, setSettingsView] = useState('profile');
  const [settingsNotice, setSettingsNotice] = useState('');
  const refresh = useCallback(async () => {
    const items = await port.companions();
    setPeople(items.filter((one) => one.status !== 'archived'));
    return items;
  }, [port]);
  const open = useCallback(
    async (one: Companion) => {
      setOpening(true);
      setError('');
      setRetryOpen(one);
      try {
        const target = await port.read<{ sessionId: string }>('companions.ensure-main', {
          id: one.id,
        });
        await port.openSession(target.sessionId);
        setRetryOpen(undefined);
      } catch (reason) {
        setError('对话无法打开，请重试。');
        throw reason;
      } finally {
        setOpening(false);
      }
    },
    [port],
  );
  useEffect(() => {
    let active = true;
    void refresh()
      .then(async (items) => {
        if (input.view === 'conversation') {
          const one = items.find((item) => item.conversationId === input.conversationId);
          if (one && active) {
            await open(one);
          }
        }
      })
      .catch(() => {
        if (active) {
          setError((current) => current || '伙伴无法读取，请确认工作区与运行能力后重试。');
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [refresh, input, open]);
  const visible = people.filter((one) =>
    one.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
  );
  const current = people.find((one) => one.id === selected);
  if (loading) {
    return <Spin />;
  }
  return (
    <main className={styles.page}>
      {current && view === 'action' ? (
        <CompanionAction
          port={port}
          companion={current}
          action={String(input.action)}
          done={() => {
            setView('list');
            void refresh();
          }}
        />
      ) : null}
      {error ? (
        <p role="alert">
          {error}
          <Button
            loading={opening}
            onClick={() => {
              if (retryOpen) {
                void open(retryOpen).catch(() => undefined);
              } else {
                void refresh()
                  .then(() => setError(''))
                  .catch(() => setError('伙伴无法读取，请重试。'));
              }
            }}
          >
            重试
          </Button>
        </p>
      ) : null}
      {current && view !== 'list' && view !== 'create' && view !== 'action' ? (
        <ProfileView
          key={current.id}
          port={port}
          companion={current}
          view={view}
          navigate={setView}
          refreshed={async () => {
            await refresh();
          }}
        />
      ) : (
        <>
          <header className={styles.header}>
            <h1>伙伴</h1>
            <div className={styles.headerActions}>
              <CollectionSearch
                label="搜索伙伴"
                query={query}
                onQuery={setQuery}
                presentation="expandable"
              />
              <Button onClick={() => setView('create')}>新建伙伴</Button>
            </div>
          </header>
          <div className={styles.scroll}>
            <div className={styles.list}>
              {visible.length ? (
                visible.map((one) => (
                  <div className={styles.listRow} key={one.id}>
                    <Button
                      type="text"
                      disabled={opening}
                      onClick={() => void open(one).catch(() => setError('对话无法打开，请重试。'))}
                    >
                      <IdentityAvatar name={one.name} src={one.avatar} size={48} />
                      {one.name}
                    </Button>
                    <Button
                      onClick={() => {
                        setSettingsNotice('');
                        setSettingsView('profile');
                        setSettingsId(one.id);
                      }}
                    >
                      伙伴设置
                    </Button>
                  </div>
                ))
              ) : (
                <Empty description={query ? '没有符合条件的结果' : '尚无伙伴'} />
              )}
            </div>
          </div>
        </>
      )}
      {settingsId && people.find((one) => one.id === settingsId) ? (
        <Drawer
          title="伙伴设置"
          styles={{ header: { padding: '16px 24px' }, body: { padding: 24 } }}
          open
          size={448}
          onClose={() => {
            const editing = port.editingState();
            if (editing.dirty || editing.composing || editing.pendingWrites) {
              setSettingsNotice('更改尚未保存，请等待保存完成或在内容区重试。');
            } else {
              setSettingsId('');
            }
          }}
        >
          {settingsNotice ? <p role="alert">{settingsNotice}</p> : null}
          <ProfileView
            key={settingsId}
            port={port}
            companion={people.find((one) => one.id === settingsId)!}
            view={settingsView}
            navigate={setSettingsView}
            refreshed={async () => {
              await refresh();
            }}
          />
        </Drawer>
      ) : null}
      {view === 'create' ? (
        <CreateDialog
          port={port}
          onClose={() => setView('list')}
          onCreated={async (id) => {
            const items = await refresh();
            const one = items.find((item) => item.conversationId === id);
            if (one) {
              await open(one);
              setView('list');
            }
          }}
        />
      ) : null}
    </main>
  );
}
