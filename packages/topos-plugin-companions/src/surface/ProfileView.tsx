import { BackButton } from '@topos/ui/shared/ui/BackButton.js';
import { MemoryView } from './MemoryView.js';
import { useEffect, useState } from 'react';
import { Button, Input, Select, Spin, Tabs } from 'antd';
import { SettingsGroup, SettingsRow, DangerConfirmation } from '@topos/ui/v6.js';
import type { Companion } from '../types.js';
import type { CompanionPort } from './port.js';
import styles from './surface.module.css';

export function ProfileView({
  port,
  companion,
  view,
  navigate,
  refreshed,
}: {
  port: CompanionPort;
  companion: Companion;
  view: string;
  navigate: (view: string) => void;
  refreshed: () => Promise<void>;
}) {
  const [name, setName] = useState(companion.name);
  const [model, setModel] = useState(companion.modelProfileId);
  const [models, setModels] = useState<{ value: string; label: string }[]>([]);
  const [confirm, setConfirm] = useState<'paused' | 'archived' | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let current = true;
    void port.models().then(
      (value) => {
        if (current) {
          setModels(value);
        }
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [port]);
  const action = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setNotice('');
    try {
      await work();
      await refreshed();
      setNotice('更改已保存。');
    } catch {
      setNotice('操作未完成，请刷新资料后重试。');
    } finally {
      setBusy(false);
    }
  };
  const modelOptions =
    model && !models.some((one) => one.value === model)
      ? [{ value: model, label: '已配置模型（不可用）', disabled: true }, ...models]
      : models;
  return (
    <div className={styles.scroll ?? ''}>
      <div className={styles.content ?? ''}>
        <BackButton onClick={() => navigate('conversation')}>返回主对话</BackButton>
        <Tabs
          activeKey={view}
          onChange={navigate}
          items={[
            { key: 'profile', label: '资料与能力' },
            { key: 'memory', label: '记忆' },
            { key: 'routines', label: '例行任务' },
            { key: 'connection', label: '连接' },
          ]}
        />
        <Button
          type="text"
          size="small"
          onClick={() =>
            void action(async () => {
              const current = await port.read<Companion>('companions.get', { id: companion.id });
              setName(current.name);
              setModel(current.modelProfileId);
            })
          }
        >
          重新读取资料（放弃未保存更改）
        </Button>
        {notice ? (
          <div role="status" className={styles.notice ?? ''}>
            {notice}
          </div>
        ) : null}
        {view === 'profile' ? (
          <>
            <SettingsGroup title="基本资料">
              <SettingsRow title="名称">
                <Input
                  aria-label="伙伴名称"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  maxLength={64}
                />
              </SettingsRow>
              <SettingsRow title="模型" description="未单独配置时使用工作区默认模型。">
                <Select
                  aria-label="伙伴模型"
                  value={model ?? null}
                  onChange={(value: string) => setModel(value)}
                  options={modelOptions}
                />
              </SettingsRow>
              <SettingsRow title="角色来源" description="创建时复制，后续不自动跟随角色变化。">
                <span>{companion.definition.persona.name}</span>
              </SettingsRow>
            </SettingsGroup>
            <SettingsGroup
              title="角色说明"
              description="当前版本支持查看角色副本，暂不支持修改。"
              framed={false}
            >
              <Input.TextArea
                aria-label="角色说明"
                readOnly
                value={companion.definition.persona.body}
                autoSize={{ minRows: 4, maxRows: 10 }}
              />
            </SettingsGroup>
            <SettingsGroup title="生命周期">
              <SettingsRow title="暂停" description="暂停后保留历史记录，停止接收新任务。">
                <Button
                  disabled={busy || companion.status === 'archived'}
                  onClick={() => {
                    if (companion.status === 'paused') {
                      void action(() =>
                        port.write('companions.set-status', {
                          id: companion.id,
                          status: 'active',
                          expectedRevision: companion.revision,
                        }),
                      );
                    } else {
                      setConfirm('paused');
                    }
                  }}
                >
                  {companion.status === 'paused' ? '恢复伙伴' : '暂停伙伴'}
                </Button>
              </SettingsRow>
              <SettingsRow title="归档" description="移出侧栏，保留已有对话和记忆。">
                <Button
                  danger
                  disabled={busy || companion.status === 'archived'}
                  onClick={() => setConfirm('archived')}
                >
                  归档伙伴
                </Button>
              </SettingsRow>
            </SettingsGroup>
            <Button
              type="primary"
              loading={busy}
              disabled={!name.trim()}
              onClick={() =>
                void action(() =>
                  port.write('companions.update', {
                    id: companion.id,
                    name: name.trim(),
                    expectedRevision: companion.revision,
                    ...(model ? { modelProfileId: model } : {}),
                  }),
                )
              }
            >
              保存更改
            </Button>
          </>
        ) : null}
        {view === 'connection' ? <ConnectionState port={port} /> : null}
        {view === 'memory' ? <MemoryView port={port} companionId={companion.id} /> : null}
        {view === 'routines' ? (
          <ResourceState port={port} companionId={companion.id} resource="automations" />
        ) : null}
        <DangerConfirmation
          open={confirm !== null}
          title={confirm === 'archived' ? '归档伙伴' : '暂停伙伴'}
          confirmLabel="确认"
          onClose={() => setConfirm(null)}
          onConfirm={async () => {
            await port.write('companions.set-status', {
              id: companion.id,
              status: confirm,
              expectedRevision: companion.revision,
            });
            await refreshed();
            setNotice('操作已完成。');
          }}
        >
          此操作会先停止相关在途任务，已有记录将保留。
        </DangerConfirmation>
      </div>
    </div>
  );
}
function ResourceState({
  port,
  companionId,
  resource,
}: {
  port: CompanionPort;
  companionId: string;
  resource: 'memory' | 'automations';
}) {
  const [status, setStatus] = useState('loading');
  useEffect(() => {
    let current = true;
    setStatus('loading');
    void port
      .read<Record<string, { available: boolean }>>('companions.resources', { id: companionId })
      .then(
        (value) => {
          if (current) {
            setStatus(value[resource]?.available ? 'unsupported' : 'unavailable');
          }
        },
        () => {
          if (current) {
            setStatus('failed');
          }
        },
      );
    return () => {
      current = false;
    };
  }, [port, companionId, resource]);
  return status === 'loading' ? (
    <Spin />
  ) : (
    <section className={styles.notice ?? ''} role="status">
      {resourceMessage(status, resource)}
    </section>
  );
}

function resourceMessage(status: string, resource: string) {
  if (status === 'failed') {
    return '资源状态暂时无法读取，请重新打开。';
  }
  if (status === 'unsupported') {
    return '此版本尚未接入资源编辑界面，已有对话仍可使用。';
  }
  return resource === 'memory'
    ? '独立记忆尚未连接，不会读取或修改共享记忆。'
    : '例行任务尚未连接，当前不会创建或执行调度。';
}

function ConnectionState({ port }: { port: CompanionPort }) {
  const [state, setState] = useState<{
    mode: string;
    syncAvailable: boolean;
    remoteAvailable: boolean;
  }>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    void port
      .read<{ mode: string; syncAvailable: boolean; remoteAvailable: boolean }>(
        'companions.connection',
      )
      .then(
        (value) => {
          if (current) {
            setState(value);
          }
        },
        () => {
          if (current) {
            setFailed(true);
          }
        },
      );
    return () => {
      current = false;
    };
  }, [port]);
  if (failed) {
    return <div className={styles.notice}>连接状态暂时无法读取，请重新打开。</div>;
  }
  if (!state) {
    return <Spin />;
  }
  return (
    <SettingsGroup title="本机运行">
      <SettingsRow title="保存范围">
        <span>{state.mode === 'local-only' ? '仅本机' : '当前模式不可用'}</span>
      </SettingsRow>
      <SettingsRow title="跨设备同步" description="当前版本不提供云端同步。">
        <span>{state.syncAvailable ? '此版本不支持' : '未连接'}</span>
      </SettingsRow>
      <SettingsRow title="远程连接" description={state.remoteAvailable ? '此版本不支持' : '未连接'}>
        <Button disabled>创建连接邀请</Button>
      </SettingsRow>
    </SettingsGroup>
  );
}
