import { SettingsGroup, SettingsStack } from '@topos/ui/v6.js';
import { useState } from 'react';
import { Alert, Button, Input, Modal, Select, Switch, Dropdown } from 'antd';
import {
  Ellipsis,
  ChevronUp as ArrowUp,
  ChevronDown as ArrowDown,
  Trash2,
} from '@topos/ui/icons.js';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import type { HubSource } from '../hub-types.js';
import type { LibraryCall } from './library-client.js';

export interface HubSourcesReply {
  readonly revision: number;
  readonly sources: readonly HubSource[];
  readonly secretsAvailable: boolean;
  readonly secretsReason?: string;
}
export function HubSourceManager(props: {
  readonly settings: HubSourcesReply;
  readonly call: LibraryCall;
  readonly client: PluginSurfaceClient;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}) {
  const [current, setCurrent] = useState(props.settings);
  const [draft, setDraft] = useState<HubSource>();
  const [removing, setRemoving] = useState<HubSource>();
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setMessage(undefined);
    try {
      await action();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '来源操作未完成。请检查配置后重试。');
    } finally {
      setBusy(false);
    }
  };
  const save = async (sources: readonly HubSource[]) => {
    const result = await props.call<HubSourcesReply>('skill.hub.sources.save', {
      sources,
      expectedRevision: current.revision,
    });
    setCurrent({ ...current, ...result });
    props.onSaved();
  };
  const move = (index: number, by: number) => {
    const rows = [...current.sources];
    const [row] = rows.splice(index, 1);
    if (row && index + by >= 0 && index + by < current.sources.length) {
      rows.splice(index + by, 0, row);
      void run(() => save(rows));
    }
  };
  return (
    <>
      <Modal
        open
        title="管理来源"
        width={640}
        centered
        onCancel={props.onClose}
        footer={null}
        closable={!busy}
        mask={{ closable: !busy }}
      >
        <SettingsStack className="skill-hub-manager">
          <div className="skill-hub-source-list">
            <p className="skill-hub-hint">
              来源顺序决定公开技能的展示顺序。停用或删除来源不会删除已安装的本地副本。
            </p>
            {message ? <Alert role="status" description={message} type="info" /> : null}
            {current.sources.map((source, index) => (
              <div className="skill-hub-source-row" key={source.id}>
                <div>
                  <strong>{source.name}</strong>
                  <small>{source.baseUrl}</small>
                </div>
                <Switch
                  aria-label={`启用${source.name}`}
                  checked={source.enabled}
                  disabled={busy}
                  onChange={(enabled) =>
                    void run(() =>
                      save(
                        current.sources.map((one) =>
                          one.id === source.id ? { ...one, enabled } : one,
                        ),
                      ),
                    )
                  }
                />
                <div className="skill-hub-row-actions">
                  <Button
                    size="small"
                    disabled={busy || !source.enabled}
                    onClick={() =>
                      void run(async () => {
                        const result = await props.call<{ error?: { message: string } }>(
                          'skill.hub.test',
                          { sourceId: source.id },
                        );
                        setMessage(result.error?.message ?? `${source.name}连接正常。`);
                      })
                    }
                  >
                    测试连接
                  </Button>
                  <Button
                    size="small"
                    disabled={busy}
                    onClick={() => {
                      setDraft(source);
                      setToken('');
                    }}
                  >
                    编辑
                  </Button>
                  <Dropdown
                    trigger={['click']}
                    menu={{
                      items: [
                        {
                          key: 'up',
                          label: '上移',
                          icon: <ArrowUp size={14} />,
                          disabled: busy || index === 0,
                        },
                        {
                          key: 'down',
                          label: '下移',
                          icon: <ArrowDown size={14} />,
                          disabled: busy || index === current.sources.length - 1,
                        },
                        { type: 'divider' },
                        {
                          key: 'remove',
                          label: '删除来源',
                          icon: <Trash2 size={14} />,
                          danger: true,
                          disabled: busy,
                        },
                      ],
                      onClick: ({ key }) => {
                        if (key === 'remove') {
                          setRemoving(source);
                        } else {
                          move(index, key === 'up' ? -1 : 1);
                        }
                      },
                    }}
                  >
                    <Button
                      size="small"
                      shape="circle"
                      aria-label={`${source.name}的更多操作`}
                      icon={<Ellipsis size={16} />}
                      disabled={busy}
                    />
                  </Dropdown>
                </div>
              </div>
            ))}
          </div>
          {draft === undefined ? (
            <Button
              disabled={busy || current.sources.length >= 20}
              onClick={() =>
                setDraft({
                  id: crypto.randomUUID(),
                  name: '',
                  kind: 'clawhub-compatible',
                  baseUrl: '',
                  enabled: true,
                })
              }
            >
              添加来源
            </Button>
          ) : (
            <form
              className="skill-hub-source-form"
              onSubmit={(event) => {
                event.preventDefault();
                void run(async () => {
                  const url = new URL(draft.baseUrl);
                  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
                  if (
                    (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
                    url.username ||
                    url.password ||
                    url.search ||
                    url.hash
                  ) {
                    throw new Error(
                      '来源地址必须使用 HTTPS，本机地址可使用 HTTP，且不能包含凭证、查询或片段。请修正后保存。',
                    );
                  }
                  const previous = current.sources.find((one) => one.id === draft.id);
                  if (previous?.baseUrl !== draft.baseUrl) {
                    const reply = (await props.client.call('network.authorize', {
                      host: url.host,
                    })) as { authorized?: boolean };
                    if (reply.authorized !== true) {
                      setMessage('网络访问未授权，来源配置尚未保存。');
                      return;
                    }
                  }
                  const exists = current.sources.some((one) => one.id === draft.id);
                  await save(
                    exists
                      ? current.sources.map((one) => (one.id === draft.id ? draft : one))
                      : [...current.sources, draft],
                  );
                  setDraft(undefined);
                  setToken('');
                });
              }}
            >
              <SettingsGroup
                framed={false}
                title={current.sources.some((one) => one.id === draft.id) ? '编辑来源' : '添加来源'}
              >
                <label>
                  名称
                  <Input
                    required
                    maxLength={80}
                    value={draft.name}
                    onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                  />
                </label>
                <label>
                  协议
                  <Select
                    value={draft.kind}
                    disabled={Boolean(draft.hasToken)}
                    onChange={(kind) => setDraft({ ...draft, kind })}
                    options={[
                      { value: 'clawhub-compatible', label: 'ClawHub 兼容' },
                      { value: 'tencent-skillhub', label: '腾讯 SkillHub' },
                    ]}
                  />
                </label>
                <label>
                  基础地址
                  <Input
                    required
                    type="url"
                    disabled={Boolean(draft.hasToken)}
                    value={draft.baseUrl}
                    onChange={(event) => setDraft({ ...draft, baseUrl: event.target.value })}
                  />
                </label>
                <div className="skill-hub-row-actions">
                  <Button htmlType="submit" type="primary" loading={busy}>
                    保存来源
                  </Button>
                  <Button disabled={busy} onClick={() => setDraft(undefined)}>
                    取消编辑
                  </Button>
                </div>
                {draft.kind === 'clawhub-compatible' &&
                current.sources.some((one) => one.id === draft.id) ? (
                  <>
                    <label>
                      访问令牌（可选）
                      <Input.Password
                        autoComplete="new-password"
                        disabled={!current.secretsAvailable || busy}
                        value={token}
                        onChange={(event) => setToken(event.target.value)}
                      />
                    </label>
                    {!current.secretsAvailable ? (
                      <p role="status">{current.secretsReason}</p>
                    ) : (
                      <p className="skill-hub-hint">
                        凭证仅保存在系统凭证存储中。当前{draft.hasToken ? '已配置' : '未配置'}凭证。
                      </p>
                    )}
                    <div className="skill-hub-row-actions">
                      <Button
                        disabled={!current.secretsAvailable || busy || !token}
                        onClick={() =>
                          void run(async () => {
                            const result = await props.call<HubSourcesReply>('skill.hub.secret', {
                              sourceId: draft.id,
                              token,
                              expectedRevision: current.revision,
                            });
                            setToken('');
                            setCurrent({ ...current, ...result });
                            setDraft(result.sources.find((one) => one.id === draft.id));
                            props.onSaved();
                          })
                        }
                      >
                        保存凭证
                      </Button>
                      <Button
                        disabled={!current.secretsAvailable || busy || !draft.hasToken}
                        onClick={() =>
                          void run(async () => {
                            const result = await props.call<HubSourcesReply>('skill.hub.secret', {
                              sourceId: draft.id,
                              token: '',
                              expectedRevision: current.revision,
                            });
                            setToken('');
                            setCurrent({ ...current, ...result });
                            setDraft(result.sources.find((one) => one.id === draft.id));
                            props.onSaved();
                          })
                        }
                      >
                        清除凭证
                      </Button>
                    </div>
                  </>
                ) : null}
              </SettingsGroup>
            </form>
          )}
        </SettingsStack>
      </Modal>
      <Modal
        open={removing !== undefined}
        title={`删除${removing?.name ?? '来源'}？`}
        okText="删除来源"
        okButtonProps={{ danger: true, icon: <Trash2 size={14} /> }}
        cancelText="取消"
        confirmLoading={busy}
        closable={!busy}
        mask={{ closable: !busy }}
        onCancel={() => setRemoving(undefined)}
        onOk={() =>
          run(async () => {
            await save(current.sources.filter((source) => source.id !== removing?.id));
            setRemoving(undefined);
            setDraft(undefined);
            setToken('');
          })
        }
      >
        <p>仅删除来源配置，保留本地已安装技能。</p>
      </Modal>
    </>
  );
}
