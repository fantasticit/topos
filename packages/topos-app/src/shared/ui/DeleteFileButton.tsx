import { Alert, Button, Dropdown } from 'antd';
import { MoreHorizontal } from 'lucide-react';
import { useState } from 'react';
import { AppModal } from '@/shared/ui/AppOverlay.js';

export function DeleteFileButton(props: {
  name: string;
  workspace: string;
  onDelete: () => Promise<void>;
  keepsSnapshot?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const remove = async () => {
    if (busy) {
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      await props.onDelete();
      setOpen(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '删除失败，请刷新列表后重试。');
    } finally {
      setBusy(false);
    }
  };
  return (
    <span onClick={(event) => event.stopPropagation()}>
      <Dropdown
        trigger={['click']}
        menu={{
          items: [{ key: 'delete', label: '删除文件', danger: true }],
          onClick: () => {
            setError(undefined);
            setOpen(true);
          },
        }}
      >
        <Button
          type="text"
          aria-label={`文件操作：${props.name}`}
          icon={<MoreHorizontal size={16} />}
        />
      </Dropdown>
      <AppModal
        open={open}
        title="删除文件"
        okText="删除"
        cancelText="取消"
        okButtonProps={{ danger: true }}
        confirmLoading={busy}
        closable={!busy}
        cancelButtonProps={{ disabled: busy }}
        mask={{ closable: !busy }}
        keyboard={!busy}
        onOk={() => void remove()}
        onCancel={() => {
          if (!busy) {
            setOpen(false);
          }
        }}
      >
        <p style={{ overflowWrap: 'anywhere' }}>
          确认删除工作区「{props.workspace}」中的文件「{props.name}」？此操作无法撤销。
        </p>
        {props.keepsSnapshot ? <p>仅删除工作区中的文件，历史快照仍会保留。</p> : null}
        {error === undefined ? null : (
          <Alert type="error" showIcon title="无法删除文件" description={error} />
        )}
      </AppModal>
    </span>
  );
}
