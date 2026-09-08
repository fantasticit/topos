import { Alert, Button, Form, Input, List, Modal, Space, Tag } from 'antd';
import { useEffect, useState } from 'react';

import type { AgentProfile, AgentRuntime, LocalAgentProvider } from '../agent-profile.js';
import type { CollaborationService, LocalAgentView } from './model.js';

interface AgentDialogsProps {
  readonly mode: 'custom' | 'local' | 'remote' | undefined;
  readonly workspaceId: string;
  readonly service: CollaborationService;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}

interface AgentFields {
  readonly id: string;
  readonly displayName: string;
  readonly description: string;
  readonly instructions: string;
  readonly tools?: string;
  readonly agentCardUrl?: string;
  readonly bearerTokenEnv?: string;
}

const DEFAULT_TOOLS = 'Read, Glob, Grep, Bash, PowerShell';

function profileOf(fields: AgentFields, runtime: AgentRuntime): AgentProfile {
  return {
    id: fields.id.trim(),
    displayName: fields.displayName.trim(),
    description: fields.description.trim(),
    instructions: fields.instructions.trim(),
    expert: fields.id.trim(),
    tools: (fields.tools ?? DEFAULT_TOOLS)
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
    runtime,
  };
}

function LocalDiscovery(props: AgentDialogsProps) {
  const [items, setItems] = useState<readonly LocalAgentView[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState<string>();
  useEffect(() => {
    if (props.mode !== 'local') {
      return;
    }
    setError('');
    setLoading(true);
    void props.service
      .discoverLocal(props.workspaceId)
      .then(setItems)
      .catch((reason: unknown) =>
        setError(reason instanceof Error ? reason.message : String(reason)),
      )
      .finally(() => setLoading(false));
  }, [props.mode, props.service, props.workspaceId]);
  const add = async (item: LocalAgentView) => {
    setSaving(item.provider);
    try {
      await props.service.saveAgent(
        props.workspaceId,
        profileOf(
          {
            id: `local-${item.provider}`,
            displayName: item.displayName,
            description: `通过本机 ${item.displayName} 执行协作任务`,
            instructions: '严格按工作项要求执行，完成后报告改动、验证结果与剩余风险。',
          },
          {
            kind: 'local-cli',
            provider: item.provider as LocalAgentProvider,
            command: item.command,
            version: item.version,
          },
        ),
      );
      props.onSaved();
      props.onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSaving(undefined);
    }
  };
  return (
    <Modal
      open={props.mode === 'local'}
      title="发现本机 Agent"
      footer={null}
      onCancel={props.onClose}
    >
      {error !== '' ? <Alert type="error" showIcon message={error} /> : null}
      <p>仅检查命令与版本，不会启动 Agent、读取登录信息或授予工作空间权限。</p>
      <List
        loading={loading}
        dataSource={[...items]}
        locale={{ emptyText: '未发现 Claude Code 或 Codex CLI' }}
        renderItem={(item) => (
          <List.Item
            actions={[
              <Button
                key="add"
                type="primary"
                loading={saving === item.provider}
                onClick={() => void add(item)}
              >
                添加
              </Button>,
            ]}
          >
            <List.Item.Meta
              title={item.displayName}
              description={`${item.command} · ${item.version}`}
            />
          </List.Item>
        )}
      />
    </Modal>
  );
}

function AgentFormDialog(props: AgentDialogsProps) {
  const [form] = Form.useForm<AgentFields>();
  const [error, setError] = useState('');
  const [verified, setVerified] = useState('');
  const remote = props.mode === 'remote';
  const save = async () => {
    setError('');
    try {
      const fields = await form.validateFields();
      const runtime: AgentRuntime = remote
        ? {
            kind: 'a2a',
            agentCardUrl: fields.agentCardUrl?.trim() ?? '',
            ...(fields.bearerTokenEnv?.trim()
              ? { bearerTokenEnv: fields.bearerTokenEnv.trim() }
              : {}),
          }
        : { kind: 'topos' };
      if (remote) {
        const card = await props.service.probeRemote(
          props.workspaceId,
          fields.agentCardUrl?.trim() ?? '',
          fields.bearerTokenEnv?.trim() || undefined,
        );
        setVerified(`${card.name} · ${card.endpoint}`);
      }
      await props.service.saveAgent(props.workspaceId, profileOf(fields, runtime));
      form.resetFields();
      props.onSaved();
      props.onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };
  return (
    <Modal
      open={props.mode === 'custom' || remote}
      title={remote ? '接入远程 Agent' : '自定义 Agent'}
      okText={remote ? '验证并添加' : '保存 Agent'}
      cancelText="取消"
      onOk={() => void save()}
      onCancel={props.onClose}
      destroyOnHidden
    >
      <Form form={form} layout="vertical" initialValues={{ tools: DEFAULT_TOOLS }}>
        <Space.Compact block>
          <Form.Item
            name="displayName"
            label="名称"
            rules={[{ required: true }]}
            style={{ flex: 1 }}
          >
            <Input placeholder="例如：代码评审" />
          </Form.Item>
          <Form.Item name="id" label="标识" rules={[{ required: true }]} style={{ flex: 1 }}>
            <Input placeholder="code-reviewer" />
          </Form.Item>
        </Space.Compact>
        <Form.Item name="description" label="职责" rules={[{ required: true }]}>
          <Input placeholder="一句话说明它负责什么" />
        </Form.Item>
        <Form.Item name="instructions" label="工作约定" rules={[{ required: true }]}>
          <Input.TextArea rows={4} placeholder="执行方式、输出格式与验收要求" />
        </Form.Item>
        <Form.Item name="tools" label="可用工具">
          <Input placeholder={DEFAULT_TOOLS} />
        </Form.Item>
        {remote ? (
          <>
            <Form.Item name="agentCardUrl" label="Agent Card 地址" rules={[{ required: true }]}>
              <Input placeholder="https://…/.well-known/agent-card.json" />
            </Form.Item>
            <Form.Item name="bearerTokenEnv" label="令牌环境变量（可选）">
              <Input placeholder="REMOTE_AGENT_TOKEN" />
            </Form.Item>
          </>
        ) : null}
      </Form>
      {verified !== '' ? <Tag color="success">已验证 {verified}</Tag> : null}
      {error !== '' ? <Alert type="error" showIcon message={error} /> : null}
    </Modal>
  );
}

export function AgentDialogs(props: AgentDialogsProps) {
  return (
    <>
      <LocalDiscovery {...props} />
      <AgentFormDialog {...props} />
    </>
  );
}
