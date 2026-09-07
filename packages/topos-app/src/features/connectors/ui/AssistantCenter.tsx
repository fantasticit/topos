import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Button, Empty, Form, Input, Select, Space, Switch, Tag } from 'antd';
import { Bot, Plus, Settings2, ArrowLeft } from 'lucide-react';
import type { AssistantListing, AssistantProfile } from '../model/assistant-types.js';
import type { ConnectorPort } from '../model/connector-port.js';
import { assistantChannelPort } from '../model/assistant-channel-port.js';
import { AppModal } from '@/shared/ui/AppOverlay.js';
import { ConnectorCenter } from './ConnectorCenter.js';
import styles from './connector-center.module.css';

export function AssistantCenter({
  port,
  onOpen,
  models = [],
}: {
  port: ConnectorPort;
  models?: readonly { id: string; displayName: string }[];
  onOpen: (assistant: AssistantProfile) => void;
}) {
  const [data, setData] = useState<AssistantListing>();
  const [editing, setEditing] = useState<AssistantProfile | 'new'>();
  const [channels, setChannels] = useState<AssistantProfile>();
  const [deleting, setDeleting] = useState<AssistantProfile>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [form] = Form.useForm();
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
  const edit = (value: AssistantProfile | 'new') => {
    form.resetFields();
    form.setFieldsValue(
      value === 'new'
        ? {
            workspaceId: data?.workspaces[0]?.id,
            sandboxMode: 'read-only',
            enabled: true,
          }
        : value,
    );
    setEditing(value);
  };
  if (channels !== undefined && scoped !== undefined) {
    return (
      <section className={styles.center}>
        <Button type="text" icon={<ArrowLeft size={16} />} onClick={() => setChannels(undefined)}>
          返回助理
        </Button>
        <div>
          <h2>{channels.name} · 远程通道</h2>
          <p>从第三方消息应用向此助理发送任务，并接收执行结果。工作区与权限由助理设置决定。</p>
        </div>
        <ConnectorCenter port={scoped} />
      </section>
    );
  }
  return (
    <section className={styles.center}>
      <div className={styles.toolbar}>
        <div>
          <h2>助理</h2>
          <p>保留独立对话和工作区设置，也可以通过远程消息通道交办任务。</p>
        </div>
        <Button
          icon={<Plus size={16} />}
          disabled={port.assistants === undefined || !data?.workspaces.length}
          onClick={() => edit('new')}
        >
          新建助理
        </Button>
      </div>
      {error && <Alert type="error" showIcon title={error} />}
      {data?.assistants.length === 0 && (
        <Empty description="创建助理后即可开始对话；请先添加工作区。" />
      )}
      <div className={styles.grid}>
        {data?.assistants.map((one) => (
          <article className={styles.card} key={one.id}>
            <div className={styles.cardHeading}>
              <Bot size={24} />
              <h3>{one.name}</h3>
              <Tag>{one.enabled ? '已启用' : '已停用'}</Tag>
            </div>
            <p>
              {data.workspaces.find((workspace) => workspace.id === one.workspaceId)?.name ??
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
        open={editing !== undefined}
        title="助理设置"
        okText="保存"
        confirmLoading={busy}
        onCancel={() => setEditing(undefined)}
        onOk={() =>
          void operate(async () => {
            const fields = await form.validateFields();
            await port.assistants?.save({ ...(editing === 'new' ? {} : editing), ...fields });
            setEditing(undefined);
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
              options={data?.workspaces.map((one) => ({ value: one.id, label: one.name })) ?? []}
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
