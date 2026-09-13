import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Button, Empty, Form, Input, Select, Space, Switch, Tag } from 'antd';
import { Bot, Plus, Settings2 } from 'lucide-react';
import type { AssistantListing, AssistantProfile } from '../model/assistant-types.js';
import type { ConnectorPort } from '../model/connector-port.js';
import { assistantChannelPort } from '../model/assistant-channel-port.js';
import { AppModal } from '@/shared/ui/AppOverlay.js';
import { AssistantChannels } from './AssistantChannels.js';
import styles from './connector-center.module.css';

export function AssistantCenter({
  port,
  onOpen,
  models = [],
  embedded = false,
}: {
  port: ConnectorPort;
  models?: readonly { id: string; displayName: string }[];
  onOpen: (assistant: AssistantProfile) => void;
  embedded?: boolean;
}) {
  const [data, setData] = useState<AssistantListing>();
  const [editing, setEditing] = useState<AssistantProfile | 'new'>();
  const [connectAfterSave, setConnectAfterSave] = useState(false);
  const [channels, setChannels] = useState<AssistantProfile>();
  const [deleting, setDeleting] = useState<AssistantProfile>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [form] = Form.useForm();
  const assistants = data?.assistants ?? [];
  const assistantWorkspaces = data?.workspaces ?? [];
  const load = useCallback(async () => {
    const next = await port.assistants?.load();
    setData(next);
  }, [port]);
  useEffect(() => {
    void load().catch((cause: unknown) => {
      setError(cause instanceof Error ? cause.message : '助理读取失败，请重试。');
    });
  }, [load]);
  const scoped = useMemo(
    () => (channels === undefined ? undefined : assistantChannelPort(port, channels)),
    [port, channels],
  );
  const operate = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await action();
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '操作未完成，请重试。');
    } finally {
      setBusy(false);
    }
  };
  const edit = (value: AssistantProfile | 'new', connect = false) => {
    setConnectAfterSave(connect);
    form.resetFields();
    form.setFieldsValue(
      value === 'new'
        ? {
            workspaceId: assistantWorkspaces[0]?.id,
            sandboxMode: 'read-only',
            enabled: true,
          }
        : value,
    );
    setEditing(value);
  };
  return (
    <section className={styles.center}>
      <div className={styles.toolbar}>
        {embedded ? (
          <span />
        ) : (
          <div>
            <h2>助理</h2>
            <p>保留独立对话和工作区设置，也可以通过远程消息通道交办任务。</p>
          </div>
        )}
        <Button
          icon={<Plus size={16} />}
          disabled={port.assistants === undefined || assistantWorkspaces.length === 0}
          onClick={() => edit('new')}
        >
          新建助理
        </Button>
      </div>
      {error && <Alert type="error" showIcon title={error} />}
      {data !== undefined && assistants.length === 0 && (
        <Empty
          description={
            assistantWorkspaces.length > 0
              ? '创建助理并选择工作区后，即可绑定微信或飞书，在聊天中交办任务。'
              : '请先在工作区页面添加本地目录，再创建助理并绑定微信或飞书。'
          }
        >
          {assistantWorkspaces.length > 0 && (
            <Button type="primary" onClick={() => edit('new', true)}>
              设置微信 / 飞书助理
            </Button>
          )}
        </Empty>
      )}
      <div className={styles.grid}>
        {assistants.map((one) => (
          <article className={styles.card} key={one.id}>
            <div className={styles.cardHeading}>
              <Bot size={24} />
              <h3>{one.name}</h3>
              <Tag>{one.enabled ? '已启用' : '已停用'}</Tag>
            </div>
            <p>
              {assistantWorkspaces.find((workspace) => workspace.id === one.workspaceId)?.name ??
                '工作区不可用'}
            </p>
            <Space wrap>
              <Button
                type="primary"
                disabled={!one.enabled || busy}
                onClick={() =>
                  void operate(async () => {
                    const opened = await port.assistants?.open(one.id);
                    if (opened !== undefined) {
                      onOpen(opened);
                    }
                  })
                }
              >
                打开对话
              </Button>
              <Button onClick={() => setChannels(one)}>远程通道</Button>
              <Button icon={<Settings2 size={16} />} onClick={() => edit(one)}>
                设置
              </Button>
            </Space>
          </article>
        ))}
      </div>
      <AppModal
        open={channels !== undefined}
        title={`${channels?.name ?? '助理'} · 助理设置`}
        width={900}
        footer={null}
        onCancel={() => setChannels(undefined)}
      >
        {scoped && <AssistantChannels port={scoped} />}
      </AppModal>
      <AppModal
        open={editing !== undefined}
        title="助理设置"
        okText="保存"
        confirmLoading={busy}
        onCancel={() => setEditing(undefined)}
        onOk={() =>
          void operate(async () => {
            const fields = await form.validateFields();
            const saved = await port.assistants?.save({
              ...(editing === 'new' ? {} : editing),
              ...fields,
            });
            setEditing(undefined);
            if (connectAfterSave && saved !== undefined) {
              setChannels(saved);
            }
          })
        }
      >
        {error && <Alert type="error" showIcon title={error} />}
        <Form form={form} layout="vertical">
          <Form.Item
            name="name"
            label="名称"
            rules={[{ required: true, whitespace: true, max: 100 }]}
          >
            <Input />
          </Form.Item>
          <Form.Item name="workspaceId" label="工作区" rules={[{ required: true }]}>
            <Select
              options={assistantWorkspaces.map((one) => ({ value: one.id, label: one.name }))}
            />
          </Form.Item>
          <Form.Item name="sandboxMode" label="权限">
            <Select
              options={[
                { value: 'read-only', label: '只读' },
                { value: 'workspace-write', label: '工作区写入' },
              ]}
            />
          </Form.Item>
          <Form.Item name="modelProfileId" label="模型">
            <Select
              allowClear
              placeholder="使用默认模型"
              options={models.map((one) => ({ value: one.id, label: one.displayName }))}
            />
          </Form.Item>
          <Form.Item name="enabled" label="启用助理" valuePropName="checked">
            <Switch />
          </Form.Item>
        </Form>
        {editing !== undefined && editing !== 'new' && (
          <Button danger onClick={() => setDeleting(editing)}>
            删除助理
          </Button>
        )}
      </AppModal>
      <AppModal
        open={deleting !== undefined}
        title="删除助理"
        okText="删除"
        confirmLoading={busy}
        onCancel={() => setDeleting(undefined)}
        onOk={() =>
          void operate(async () => {
            if (deleting === undefined) {
              return;
            }
            await port.assistants?.remove(deleting.id, deleting.revision);
            setDeleting(undefined);
            setEditing(undefined);
          })
        }
      >
        <p>删除助理设置，已有对话记录保留。请先解除关联的远程通道。</p>
      </AppModal>
    </section>
  );
}
