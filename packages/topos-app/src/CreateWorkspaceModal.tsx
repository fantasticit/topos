import { useState } from 'react';
import { Button, Input, Modal } from 'antd';
import { X } from 'lucide-react';

import { workspaceIdFromName } from './workspace-id.js';
import styles from './create-workspace.module.css';

export function CreateWorkspaceModal(props: {
  open: boolean;
  onClose: () => void;
  onConfirm: (workspaceId: string) => void;
}) {
  const [name, setName] = useState('');
  const workspaceId = workspaceIdFromName(name);
  const submit = () => {
    if (workspaceId === undefined) {
      return;
    }
    props.onConfirm(workspaceId);
    setName('');
    props.onClose();
  };
  return (
    <Modal open={props.open} footer={null} closable={false} width={440} centered destroyOnHidden>
      <div data-workspace-create-modal="true" className={styles.box}>
        <header className={styles.head}>
          <strong>新建工作空间</strong>
          <Button type="text" aria-label="关闭" icon={<X size={16} />} onClick={props.onClose} />
        </header>
        <p className={styles.hint}>为工作空间命名，本地将自动创建同名文件夹，命名后不可随意更改</p>
        <Input
          data-workspace-name="true"
          value={name}
          placeholder="输入工作空间名称"
          autoFocus
          onChange={(event) => {
            setName(event.target.value);
          }}
          onPressEnter={submit}
        />
        <div className={styles.actions}>
          <Button data-workspace-create-cancel="true" onClick={props.onClose}>
            取消
          </Button>
          <Button
            type="primary"
            data-workspace-create-confirm="true"
            disabled={workspaceId === undefined}
            onClick={submit}
          >
            确认
          </Button>
        </div>
      </div>
    </Modal>
  );
}
