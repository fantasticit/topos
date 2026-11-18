import { useWaitIndicator } from '@topos/ui/shared/ui/use-wait-indicator.js';
import { Button, Input } from '@topos/ui/controls.js';
import { FolderOpen, X } from '@phosphor-icons/react';
import { useRef, useState } from 'react';
import { AppModal } from '../../../shared/ui/AppOverlay.js';

import { pickFolderPath } from '../../../platform/desktop/pick-folder.js';
import { useFolderPicker } from '../../../shared/ui/FolderPickerProvider.js';
import { messageOf } from '../../../shared/lib/report-error.js';
import { workspaceIdFromName, workspaceIdFromPath } from '../model/workspace-id.js';
import styles from './create-workspace.module.css';

export function CreateWorkspaceModal(props: {
  open: boolean;
  onClose: () => void;
  onConfirm: (workspaceId: string, root?: string) => Promise<void> | void;
}) {
  /*
   * **挑目录这件事由装配点交下来**：桌面壳里是原生选择器，浏览器里是问宿主要目录的
   * 那条降级路（`AppWorkspace` 的 `folderPicker`）。没有 provider 时退回原生那一条，
   * 于是单独渲染这个对话框的场合行为与从前逐字相同。
   */
  const provided = useFolderPicker();
  const pickFolder = provided ?? (() => pickFolderPath(window));
  const [name, setName] = useState('');
  const [picking, setPicking] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const workspaceId = workspaceIdFromName(name);
  const busy = picking || submitting;
  const occupied = useRef(false);
  const showSubmitting = useWaitIndicator(submitting);
  const submit = async () => {
    if (workspaceId === undefined || occupied.current) {
      return;
    }
    occupied.current = true;
    setSubmitting(true);
    setError('');
    try {
      await props.onConfirm(workspaceId);
      setName('');
      props.onClose();
    } catch (reason) {
      setError(workspaceFailureMessage(reason));
    } finally {
      occupied.current = false;
      setSubmitting(false);
    }
  };
  const pickExisting = async () => {
    if (occupied.current) {
      return;
    }
    occupied.current = true;
    setPicking(true);
    setError('');
    try {
      const root = await pickFolder();
      const pickedId = root === undefined ? undefined : workspaceIdFromPath(root);
      if (root === undefined || pickedId === undefined) {
        return;
      }
      await props.onConfirm(pickedId, root);
      props.onClose();
    } catch (reason) {
      setError(workspaceFailureMessage(reason));
    } finally {
      occupied.current = false;
      setPicking(false);
    }
  };
  return (
    <AppModal
      open={props.open}
      footer={
        <div className={styles.actions}>
          <Button data-workspace-create-cancel="true" disabled={busy} onClick={props.onClose}>
            取消
          </Button>
          <Button
            type="primary"
            data-workspace-create-confirm="true"
            disabled={workspaceId === undefined || picking}
            aria-disabled={submitting}
            aria-busy={submitting}
            loading={showSubmitting}
            onClick={() => void submit()}
          >
            创建工作区
          </Button>
        </div>
      }
      closable={false}
      width={480}
      centered
      destroyOnHidden
    >
      <div data-workspace-create-modal="true" className={styles.box}>
        <header className={styles.head}>
          <strong>新建工作区</strong>
          <Button
            type="text"
            aria-label="关闭"
            disabled={busy}
            icon={<X size={16} />}
            onClick={props.onClose}
          />
        </header>
        <p className={styles.hint}>将本地目录连接为工作区，AI 可在授权范围内读取文件并执行任务。</p>
        <Button
          htmlType="button"
          className={styles.folderChoice ?? ''}
          data-workspace-pick-folder="true"
          disabled={busy}
          onClick={() => void pickExisting()}
        >
          <span className={styles.choiceIcon}>
            <FolderOpen size={20} />
          </span>
          <span className={styles.choiceCopy}>
            <strong>选择已有目录</strong>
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
            disabled={busy}
            status={error === '' ? '' : 'error'}
            aria-invalid={error === '' ? undefined : true}
            aria-describedby={error === '' ? undefined : 'workspace-create-error'}
            onChange={(event) => {
              setName(event.target.value);
              setError('');
            }}
            onPressEnter={() => void submit()}
          />
          <small>
            {workspaceId === undefined ? '输入名称后即可创建' : '将创建新的本地工作目录'}
          </small>
        </label>
        {error === '' ? null : (
          <p id="workspace-create-error" className={styles.error} role="alert">
            {error}
          </p>
        )}
      </div>
    </AppModal>
  );
}

function workspaceFailureMessage(reason: unknown): string {
  return `无法创建工作区：${messageOf(reason)}。请检查工作区名称和目录权限后重试。`;
}
