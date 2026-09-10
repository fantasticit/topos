import { Button, Tooltip } from 'antd';
import { Folder, Info, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { canPickFolderPath, pickFolderPath } from '@/platform/desktop/pick-folder.js';
import type { ComposerRecipients } from '@/shared/lib/recipient.js';
import { RecipientFolderPicker } from './RecipientFolderPicker.js';
import styles from './recipient-directory.module.css';

export function RecipientDirectory(props: {
  recipients: ComposerRecipients | undefined;
  label: string | undefined;
}) {
  const { recipients } = props;
  const scope = recipients?.scopeKey ?? recipients;
  const current = useRef(scope);
  current.current = scope;
  const available = useRef(true);
  available.current = props.label !== undefined && !recipients?.projectLocked;
  const mounted = useRef(true);
  const [picking, setPicking] = useState(false);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    setPicking(false);
    setOpen(false);
    setError('');
  }, [scope, recipients?.projectLocked]);
  if (recipients === undefined || props.label === undefined) {
    return null;
  }
  const valid = () => mounted.current && current.current === scope && available.current;
  const choose = async () => {
    if (picking || recipients.projectLocked) {
      return;
    }
    setError('');
    if (!canPickFolderPath(window)) {
      setOpen(true);
      return;
    }
    setPicking(true);
    try {
      const selected = await pickFolderPath(window);
      if (valid() && selected !== undefined) {
        recipients.onProjectChange(selected);
      }
    } catch {
      if (valid()) {
        setError('无法打开目录选择器，请重试。');
      }
    } finally {
      if (valid()) {
        setPicking(false);
      }
    }
  };
  const name =
    recipients.project
      .replace(/[\\/]+$/u, '')
      .split(/[\\/]/u)
      .pop() || '执行目录';
  return (
    <>
      <Tooltip
        title={
          recipients.projectLocked
            ? `执行目录已锁定：${recipients.project || '当前工作区目录'}`
            : recipients.project || '使用当前工作区目录'
        }
      >
        <Button
          className={styles.directoryButton ?? ''}
          type="text"
          size="small"
          htmlType="button"
          aria-label="选择执行目录"
          disabled={recipients.projectLocked === true}
          loading={picking}
          icon={<Folder size={16} />}
          onClick={() => void choose()}
        >
          <span className={styles.path}>{recipients.project ? `执行 · ${name}` : name}</span>
        </Button>
      </Tooltip>
      {recipients.project && !recipients.projectLocked ? (
        <Tooltip title="使用当前工作区目录">
          <Button
            type="text"
            size="small"
            htmlType="button"
            aria-label="使用当前工作区目录"
            icon={<RotateCcw size={14} />}
            onClick={() => recipients.onProjectChange('')}
          />
        </Tooltip>
      ) : null}
      <Tooltip title="发送即授权本次任务。新任务在已有提交的 Git 仓库中使用工作树；普通目录和无首次提交的仓库直接执行。后续指令复用任务目录。外部程序操作不逐项审批，执行目录不构成强制沙箱。">
        <span className={styles.permission} tabIndex={0}>
          本次任务授权 <Info size={14} />
        </span>
      </Tooltip>
      {error ? <span role="alert">{error}</span> : null}
      {open ? (
        <RecipientFolderPicker
          initial={recipients.project}
          browse={recipients.browseDirectories}
          onCancel={() => setOpen(false)}
          onSelect={(value) => {
            if (valid() && !recipients.projectLocked) {
              recipients.onProjectChange(value);
            }
            setOpen(false);
          }}
        />
      ) : null}
    </>
  );
}
