import { useState } from 'react';
import { Checkbox, Form, Select } from 'antd';
import { EditorDialog } from '@topos/ui/v6.js';
import type { Companion, Conversation, Message } from '../types.js';
import type { CompanionPort } from './port.js';

export function TransferDialog(props: {
  port: CompanionPort;
  source: Message;
  companions: Companion[];
  onClose: () => void;
  onOpen: (conversation: Conversation) => void;
}) {
  const [receiver, setReceiver] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const sender = props.companions.find((one) => one.id === props.source.senderId);
  return (
    <EditorDialog
      open
      title="转交给伙伴"
      onClose={props.onClose}
      disabled={!receiver || !confirmed || !sender}
      submitLabel="确认转交"
      onSubmit={async () => {
        if (!sender) {
          return;
        }
        const conversation = await props.port.write<Conversation>('conversations.create', {
          kind: 'direct',
          participantIds: [sender.id, receiver],
        });
        await props.port.write('handoff.accept', {
          companionId: receiver,
          conversationId: conversation.id,
          text: props.source.text,
          sourceRef: props.source.id,
          confirmTransfer: true,
        });
        props.onOpen(conversation);
      }}
    >
      <Form layout="vertical">
        <p>发起伙伴：{sender?.name}</p>
        <Form.Item label="接收伙伴">
          <Select
            aria-label="接收伙伴"
            value={receiver || null}
            onChange={(value: string) => setReceiver(value)}
            options={props.companions
              .filter((one) => one.id !== sender?.id && one.status === 'active')
              .map((one) => ({ value: one.id, label: one.name }))}
          />
        </Form.Item>
        <blockquote>{props.source.text}</blockquote>
        <Checkbox checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)}>
          我已检查内容，仅允许本次转交
        </Checkbox>
        <p>接收伙伴只回复一次，不会自动继续转交。</p>
      </Form>
    </EditorDialog>
  );
}
