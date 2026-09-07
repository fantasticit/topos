import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Form, Select, Spin } from 'antd';
import { Settings2 } from 'lucide-react';
import type { AssistantListing, AssistantProfile } from '../model/assistant-types.js';
import type { ConnectorPort } from '../model/connector-port.js';
import { assistantChannelPort } from '../model/assistant-channel-port.js';
import { AppModal } from '@/shared/ui/AppOverlay.js';
import { AssistantCenter } from './AssistantCenter.js';
import { AssistantChannels } from './AssistantChannels.js';
import styles from './assistant-channels.module.css';

/** 侧栏助理直接进入持久对话，设置始终附着于该对话的工作栏。 */
export function LocalAssistant({
  port,
  entering,
  sessionId,
  workspaceId,
  onOpen,
  onWorkspaces,
  models = [],
}: {
  models?: readonly { id: string; displayName: string }[];
  port: ConnectorPort;
  entering: boolean;
  sessionId: string;
  workspaceId: string;
  onOpen: (profile: AssistantProfile) => void;
  onWorkspaces: () => void;
}) {
  const [data, setData] = useState<AssistantListing>();
  const [selected, setSelected] = useState<AssistantProfile>();
  const [settings, setSettings] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;
  useEffect(() => {
    let cancelled = false;
    setError('');
    if (!entering) {
      void port.assistants
        ?.load()
        .then((listing) => {
          if (!cancelled) {
            setData(listing);
            setSelected(listing.assistants.find((one) => one.sessionId === sessionId));
          }
        })
        .catch(() => undefined);
      return () => {
        cancelled = true;
      };
    }
    void (async () => {
      const listing = await port.assistants?.load();
      if (cancelled) {
        return;
      }
      setData(listing);
      setSelected(listing?.assistants.find((one) => one.id === 'local-assistant'));
      if (!listing?.workspaces.length) {
        return;
      }
      if (!port.assistants?.local) {
        throw new Error('请更新后台服务后重试。');
      }
      const profile = await port.assistants.local(workspaceId || undefined);
      if (!cancelled) {
        setSelected(profile);
        onOpenRef.current(profile);
      }
    })().catch((cause: unknown) => {
      if (!cancelled) {
        setError(cause instanceof Error ? cause.message : '助理打开失败，请重试。');
      }
    });
    return () => {
      cancelled = true;
    };
  }, [port, entering, sessionId, workspaceId, retry]);
  const scoped = useMemo(
    () => (selected ? assistantChannelPort(port, selected) : undefined),
    [port, selected],
  );
  const changeWorkspace = async (next: string) => {
    if (!selected) {
      return;
    }
    setBusy(true);
    setError('');
    try {
      const saved = await port.assistants?.save({ ...selected, workspaceId: next });
      if (saved) {
        const opened = await port.assistants?.open(saved.id);
        setSelected(saved);
        if (opened) {
          onOpenRef.current(opened);
        }
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '工作区保存失败，请重试。');
    } finally {
      setBusy(false);
    }
  };
  if (!entering && (!selected || selected.sessionId !== sessionId)) {
    return null;
  }
  return (
    <div className={styles.localEntry}>
      {entering && !error && data?.workspaces.length !== 0 && <Spin size="small" />}
      {entering && data?.workspaces.length === 0 && (
        <Button onClick={onWorkspaces}>选择助理工作区</Button>
      )}
      {selected && <span>{selected.name}</span>}
      {selected && (
        <Button type="text" icon={<Settings2 size={16} />} onClick={() => setSettings(true)}>
          助理设置
        </Button>
      )}
      {error && !settings && (
        <Alert
          type="error"
          title={error}
          action={<Button onClick={() => setRetry((one) => one + 1)}>重试</Button>}
        />
      )}
      <AppModal
        open={settings}
        title="助理设置"
        width={1000}
        footer={null}
        onCancel={() => setSettings(false)}
      >
        <div className={styles.settings}>
          {error && <Alert type="error" showIcon title={error} />}
          {(data?.assistants.length ?? 0) > 1 && (
            <Form layout="vertical">
              <Form.Item label="当前助理">
                <Select
                  value={selected?.id ?? null}
                  options={
                    data?.assistants.map((one) => ({
                      value: one.id,
                      label: one.name,
                      disabled: !one.enabled,
                    })) ?? []
                  }
                  onChange={(id: string) => {
                    void port.assistants
                      ?.open(id)
                      .then((profile) => {
                        setSelected(profile);
                        onOpenRef.current(profile);
                      })
                      .catch((cause: unknown) =>
                        setError(cause instanceof Error ? cause.message : '助理打开失败，请重试。'),
                      );
                  }}
                />
              </Form.Item>
            </Form>
          )}
          {scoped && <AssistantChannels port={scoped} />}
          <section>
            <h3>工作区</h3>
            <p>本地对话与远程任务使用此工作区。更换工作区后会开始新的本地对话，原对话记录保留。</p>
            <Form layout="vertical">
              <Form.Item label="助理工作区">
                <Select
                  value={selected?.workspaceId ?? null}
                  disabled={busy}
                  onChange={(next: string) => void changeWorkspace(next)}
                  options={
                    data?.workspaces.map((one) => ({ value: one.id, label: one.name })) ?? []
                  }
                />
              </Form.Item>
            </Form>
          </section>
          <Button onClick={() => setAdvanced(true)}>权限与其他助理设置</Button>
          <section>
            <h3>上下文管理</h3>
            <p>
              本地助理持续使用同一对话，关闭页面后再次进入可继续交谈。当前不会按空闲时长自动重置对话。
            </p>
          </section>
        </div>
      </AppModal>
      <AppModal
        open={advanced}
        title="助理管理"
        width={900}
        footer={null}
        onCancel={() => {
          setAdvanced(false);
          setRetry((one) => one + 1);
        }}
      >
        {advanced && (
          <AssistantCenter
            port={port}
            models={models}
            onOpen={(profile) => {
              setAdvanced(false);
              setSettings(false);
              onOpenRef.current(profile);
            }}
          />
        )}
      </AppModal>
    </div>
  );
}
