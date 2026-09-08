import { Button, Input } from 'antd';
import { useState } from 'react';
import type { ComposerRecipients } from '@/shared/lib/recipient.js';
import styles from './recipient-directory.module.css';

export function RecipientDirectory(props: {
  recipients: ComposerRecipients | undefined;
  label: string | undefined;
}) {
  const [editing, setEditing] = useState(false);
  if (props.recipients === undefined || props.label === undefined) {
    return null;
  }
  const { recipients } = props;
  if (recipients.projectLocked) {
    return (
      <div className={styles.directory}>
        <span>正在修改排队指令，执行目录保持不变。</span>
        <Input
          aria-label="外部任务执行目录"
          value={recipients.project}
          placeholder="当前工作区目录"
          readOnly
        />
      </div>
    );
  }
  return (
    <div className={styles.directory}>
      <span>发送给 {props.label}</span>
      <span className={styles.path}>执行目录：{recipients.project || '当前工作区目录'}</span>
      <Button type="text" size="small" onClick={() => setEditing(!editing)}>
        更改目录
      </Button>
      <Button type="text" size="small" onClick={recipients.onConfigure}>
        配置 Agent
      </Button>
      {editing ? (
        <Input
          aria-label="外部任务执行目录"
          value={recipients.project}
          placeholder="留空使用当前工作区目录，或输入绝对路径"
          onChange={(event) => recipients.onProjectChange(event.target.value)}
        />
      ) : null}
    </div>
  );
}
