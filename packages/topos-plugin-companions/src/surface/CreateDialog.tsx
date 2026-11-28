import { useState } from 'react';
import { Form, Input } from 'antd';
import { EditorDialog } from '@topos/ui/v6.js';
import type { Companion } from '../types.js';
import type { CompanionPort } from './port.js';

/** 名称即可创建，沿用默认角色与模型；身份细节在持续对话中逐步形成。 */
export function CreateDialog(props: {
  port: CompanionPort;
  onClose: () => void;
  onCreated: (id: string) => Promise<void>;
}) {
  const [name, setName] = useState('');
  return (
    <EditorDialog
      open
      title="新建伙伴"
      onClose={props.onClose}
      disabled={!name.trim()}
      submitLabel="创建"
      onSubmit={async () => {
        const one = await props.port.write<Companion>('companions.create', { name: name.trim() });
        await props.onCreated(one.conversationId);
      }}
    >
      <Form layout="vertical">
        <Form.Item label="名称" required>
          <Input
            autoFocus
            aria-label="伙伴名称"
            value={name}
            maxLength={64}
            onChange={(event) => setName(event.target.value)}
          />
        </Form.Item>
      </Form>
    </EditorDialog>
  );
}
