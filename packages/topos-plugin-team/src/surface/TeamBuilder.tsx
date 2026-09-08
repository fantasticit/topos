import { Alert, Form, Input, Modal, Select, Switch } from 'antd';
import { useState } from 'react';

import type { TeamDraft } from './model.js';

export interface AgentChoice {
  readonly id: string;
  readonly name: string;
  readonly canCoordinate: boolean;
}

interface TeamFields {
  readonly name: string;
  readonly displayName: string;
  readonly description: string;
  readonly charter: string;
  readonly leader: string;
  readonly members: readonly string[];
  readonly writable: boolean;
}

export function TeamBuilder(props: {
  readonly open: boolean;
  readonly agents: readonly AgentChoice[];
  readonly onClose: () => void;
  readonly onSave: (draft: TeamDraft) => Promise<void>;
}) {
  const [form] = Form.useForm<TeamFields>();
  const [error, setError] = useState('');
  const save = async () => {
    setError('');
    try {
      const fields = await form.validateFields();
      await props.onSave({
        name: fields.name.trim(),
        displayName: fields.displayName.trim(),
        description: fields.description.trim(),
        charter: fields.charter.trim(),
        leader: fields.leader,
        members: fields.members
          .filter((id) => id !== fields.leader)
          .map((id) => ({
            name: props.agents.find((agent) => agent.id === id)?.name ?? id,
            expert: id,
            writable: fields.writable,
          })),
      });
      form.resetFields();
      props.onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };
  const options = props.agents.map((agent) => ({ label: agent.name, value: agent.id }));
  const coordinatorOptions = props.agents
    .filter((agent) => agent.canCoordinate)
    .map((agent) => ({ label: agent.name, value: agent.id }));
  return (
    <Modal
      open={props.open}
      title="组建 Agent 小队"
      okText="保存小队"
      cancelText="取消"
      width={640}
      onOk={() => void save()}
      onCancel={props.onClose}
      destroyOnHidden
    >
      <Form form={form} layout="vertical" initialValues={{ writable: false }}>
        <Form.Item name="displayName" label="小队名称" rules={[{ required: true }]}>
          <Input placeholder="例如：产品交付小队" />
        </Form.Item>
        <Form.Item name="name" label="小队标识" rules={[{ required: true }]}>
          <Input placeholder="product-delivery" />
        </Form.Item>
        <Form.Item name="description" label="职责" rules={[{ required: true }]}>
          <Input placeholder="一句话说明这个小队负责什么" />
        </Form.Item>
        <Form.Item name="charter" label="目标与验收标准" rules={[{ required: true }]}>
          <Input.TextArea rows={4} />
        </Form.Item>
        <Form.Item name="leader" label="主协调 Agent" rules={[{ required: true }]}>
          <Select options={coordinatorOptions} placeholder="选择唯一的主协调 Agent" />
        </Form.Item>
        <Alert
          type="info"
          showIcon
          message="主协调 Agent 使用 Topos 运行时；本机与远程 Agent 可作为执行成员。"
        />
        <Form.Item name="members" label="成员" rules={[{ required: true }]}>
          <Select mode="multiple" options={options} placeholder="选择参与协作的 Agent" />
        </Form.Item>
        <Form.Item name="writable" label="成员可修改工作空间" valuePropName="checked">
          <Switch />
        </Form.Item>
      </Form>
      {error !== '' ? <Alert type="error" showIcon message={error} /> : null}
    </Modal>
  );
}
