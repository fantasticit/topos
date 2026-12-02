import { BackButton } from '@topos/ui/shared/ui/BackButton.js';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Empty, Input, List, Popconfirm, Switch, Tabs } from 'antd';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import type { VoiceLibrary } from '../library.js';

export function VoiceLibrarySettings({
  client,
  onBack,
}: {
  client: PluginSurfaceClient;
  onBack(): void;
}) {
  const [value, setValue] = useState<VoiceLibrary>();
  const [term, setTerm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const mounted = useRef(true);
  const refresh = useCallback(async () => {
    try {
      const result = (await client.callControl('voice-input.library.read')) as VoiceLibrary;
      if (mounted.current) {
        setValue(result);
        setError('');
      }
    } catch {
      if (mounted.current) {
        setError('本机数据未能读取，请重试。');
      }
    }
  }, [client]);
  useEffect(() => {
    mounted.current = true;
    void refresh();
    return () => {
      mounted.current = false;
    };
  }, [refresh]);
  const update = async (patch: Record<string, unknown>) => {
    if (!value || locked.current) {
      return;
    }
    locked.current = true;
    setBusy(true);
    setError('');
    try {
      const result = (await client.callControl('voice-input.library.update', {
        expectedRevision: value.revision,
        ...patch,
      })) as VoiceLibrary;
      if (mounted.current) {
        setValue(result);
        setTerm('');
      }
    } catch {
      if (mounted.current) {
        setError('修改未保存，数据可能已在其他窗口更新。请重新读取后重试。');
      }
    } finally {
      locked.current = false;
      if (mounted.current) {
        setBusy(false);
      }
    }
  };
  return (
    <section className="voice-input-settings">
      <header className="voice-input-toolbar">
        <h2>词典与历史</h2>
        <BackButton onClick={onBack}>返回语音设置</BackButton>
      </header>
      {error && (
        <div role="alert">
          {error} <Button onClick={() => void refresh()}>重新读取</Button>
        </div>
      )}
      {!value ? (
        <p role="status">{error ? '数据不可用' : '正在读取本机数据…'}</p>
      ) : (
        <Tabs
          items={[
            {
              key: 'terms',
              label: '词典',
              children: (
                <>
                  <p>管理常用名称和术语。当前转写服务尚不使用此词典。</p>
                  <form
                    className="voice-input-toolbar"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void update({ operation: 'add-term', term });
                    }}
                  >
                    <Input
                      aria-label="术语"
                      maxLength={200}
                      value={term}
                      onChange={(event) => setTerm(event.target.value)}
                    />
                    <Button
                      htmlType="submit"
                      loading={busy}
                      disabled={!term.trim() || value.terms.length >= 1000}
                    >
                      添加
                    </Button>
                  </form>
                  <List
                    dataSource={value.terms}
                    locale={{ emptyText: <Empty description="暂无术语" /> }}
                    renderItem={(entry) => (
                      <List.Item
                        actions={[
                          <Button
                            key="delete"
                            disabled={busy}
                            onClick={() => void update({ operation: 'delete-term', id: entry.id })}
                          >
                            删除
                          </Button>,
                        ]}
                      >
                        {entry.term}
                      </List.Item>
                    )}
                  />
                </>
              ),
            },
            {
              key: 'history',
              label: '转写历史',
              children: (
                <>
                  <div className="voice-input-toolbar">
                    <label htmlFor="voice-history">将转写文字保存在本机</label>
                    <Popconfirm
                      title="关闭并清空转写历史？"
                      description="此操作无法撤销。"
                      disabled={!value.historyEnabled || busy}
                      onConfirm={() => update({ operation: 'set-history', enabled: false })}
                    >
                      <Switch
                        id="voice-history"
                        checked={value.historyEnabled}
                        disabled={busy}
                        onChange={(enabled) => {
                          if (enabled) {
                            void update({ operation: 'set-history', enabled });
                          }
                        }}
                      />
                    </Popconfirm>
                    <Popconfirm
                      title="清空转写历史？"
                      description="此操作无法撤销。"
                      onConfirm={() => update({ operation: 'clear-history' })}
                    >
                      <Button disabled={busy || value.history.length === 0}>清空历史</Button>
                    </Popconfirm>
                  </div>
                  <p>默认不保存。开启后最多保存最近 100 条文字；不保存音频。</p>
                  <List
                    dataSource={value.history}
                    locale={{ emptyText: <Empty description="暂无转写历史" /> }}
                    renderItem={(entry) => (
                      <List.Item>
                        <div>
                          <time>{new Date(entry.createdAt).toLocaleString()}</time>
                          <p className="voice-input-result">{entry.text}</p>
                        </div>
                      </List.Item>
                    )}
                  />
                </>
              ),
            },
          ]}
        />
      )}
    </section>
  );
}
