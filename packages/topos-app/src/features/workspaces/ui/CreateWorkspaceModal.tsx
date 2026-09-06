import { Button, Input } from 'antd';
import { FolderOpen, X } from 'lucide-react';
import { useState } from 'react';
import { AppModal } from '../../../shared/ui/AppOverlay.js';

import { pickFolderPath } from '../../../platform/desktop/pick-folder.js';
import { workspaceIdFromName, workspaceIdFromPath } from '../model/workspace-id.js';
import styles from './create-workspace.module.css';

export function CreateWorkspaceModal(props: {
  open: boolean;
  onClose: () => void;
  onConfirm: (workspaceId: string, root?: string) => void;
}) {
  const [name, setName] = useState('');
  const [picking, setPicking] = useState(false);
  const workspaceId = workspaceIdFromName(name);
  const submit = () => {
    if (workspaceId === undefined) {
      return;
    }
    props.onConfirm(workspaceId);
    setName('');
    props.onClose();
  };
  const pickExisting = async () => {
    setPicking(true);
    try {
      const root = await pickFolderPath(window);
      const pickedId = root === undefined ? undefined : workspaceIdFromPath(root);
      if (root === undefined || pickedId === undefined) {
        return;
      }
      props.onConfirm(pickedId, root);
      props.onClose();
    } finally {
      setPicking(false);
    }
  };
  return (
    <AppModal open={props.open} footer={null} closable={false} width={480} centered destroyOnHidden>
      <div data-workspace-create-modal="true" className={styles.box}>
        <header className={styles.head}>
          <strong>新建工作区</strong>
          <Button type="text" aria-label="关闭" icon={<X size={16} />} onClick={props.onClose} />
        </header>
        <p className={styles.hint}>将本地目录连接为工作区，AI 可在授权范围内读取文件并执行任务。</p>
        <Button
          htmlType="button"
          className={styles.folderChoice ?? ''}
          data-workspace-pick-folder="true"
          disabled={picking}
          onClick={() => void pickExisting()}
        >
          <span className={styles.choiceIcon}>
            <FolderOpen size={20} />
          </span>
          <span className={styles.choiceCopy}>
            <strong>{picking ? '正在打开目录选择器…' : '选择已有目录'}</strong>
            <small>使用已有项目或文件夹，保留原始存储位置</small>
          </span>
          <span className={styles.choiceAction}>选择</span>
        </Button>
        <div className={styles.divider}>
          <span>或创建空工作区</span>
        </div>
        <label className={styles.field}>
          <span>工作区名称</span>
          <Input
            data-workspace-name="true"
            value={name}
            placeholder="例如：产品研发"
            maxLength={64}
            onChange={(event) => {
              setName(event.target.value);
            }}
            onPressEnter={submit}
          />
          <small>
            {workspaceId === undefined ? '输入名称后即可创建' : '将创建新的本地工作目录'}
          </small>
        </label>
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
            创建工作区
          </Button>
        </div>
      </div>
    </AppModal>
  );
}
