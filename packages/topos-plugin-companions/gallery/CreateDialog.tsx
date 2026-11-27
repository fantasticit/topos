import { useState } from 'react';
import { Avatar, Checkbox, Form, Input, Select, Space } from 'antd';
import { EditorDialog } from '@topos/ui/v6.js';

export function CreateDialog({
  kind,
  onClose,
  onCreated,
}: {
  kind: 'partner' | 'group' | null;
  onClose: () => void;
  onCreated: () => void;
}) {
  const [name, setName] = useState('');
  return (
    <EditorDialog
      open={kind !== null}
      title={kind === 'group' ? '新建群聊' : '新建伙伴'}
      onClose={onClose}
      disabled={!name.trim()}
      submitLabel="创建"
      onSubmit={async () => onCreated()}
    >
      <Form layout="vertical">
        <Form.Item label="名称" required>
          <Input
            autoFocus
            aria-label="名称"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={kind === 'group' ? '例如：交付讨论' : '例如：文档助理'}
            maxLength={64}
          />
        </Form.Item>
        {kind === 'group' ? (
          <Form.Item label="参与伙伴">
            <Checkbox.Group
              defaultValue={['reader', 'researcher']}
              options={[
                { value: 'reader', label: '文档助理' },
                { value: 'researcher', label: '研究助理' },
              ]}
            />
          </Form.Item>
        ) : (
          <>
            <Form.Item label="头像">
              <Space>
                <Avatar>{name.trim().slice(0, 1) || '伙'}</Avatar>
                <span>按名称生成</span>
              </Space>
            </Form.Item>
            <Form.Item label="角色定义">
              <Select
                aria-label="角色定义"
                defaultValue="document"
                options={[{ value: 'document', label: '文档协作 · 本机角色' }]}
              />
            </Form.Item>
            <Form.Item label="模型">
              <Select
                aria-label="模型"
                defaultValue="default"
                options={[{ value: 'default', label: '工作区默认模型' }]}
              />
            </Form.Item>
          </>
        )}
        <p>此操作仅创建页面内的预览样例，刷新后恢复。</p>
      </Form>
    </EditorDialog>
  );
}
