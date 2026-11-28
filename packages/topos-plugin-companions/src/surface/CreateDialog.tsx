import styles from './avatar-field.module.css';
import { BasicProfileFields } from './BasicProfileFields.js';
import { useState } from 'react';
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
  const [instructions, setInstructions] = useState('');
  const [avatar, setAvatar] = useState<string>();
  return (
    <EditorDialog
      open
      title="新建伙伴"
      onClose={props.onClose}
      rootClassName={styles.dialog!}
      disabled={!name.trim()}
      disabledReason="请先填写伙伴名称"
      submitLabel="创建"
      onSubmit={async () => {
        const one = await props.port.write<Companion>('companions.create', {
          name: name.trim(),
          instructions: instructions.trim(),
          ...(avatar ? { avatar } : {}),
        });
        await props.onCreated(one.conversationId);
      }}
    >
      <BasicProfileFields
        name={name}
        instructions={instructions}
        avatar={avatar}
        autoFocus
        showInstructions={false}
        onName={setName}
        onInstructions={setInstructions}
        onAvatar={setAvatar}
      />
    </EditorDialog>
  );
}
