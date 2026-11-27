import { Alert, Dropdown } from 'antd';
import { Button, Input } from '../../illustrated/controls.js';
import { Ellipsis as DotsThree } from '../../icons.js';
import { useState, type ReactNode } from 'react';
import { AppModal } from './AppOverlay.js';

/**
 * 一行文件右侧那枚「更多」。**它不只删除**——删除与重命名是同一枚按钮下的两件事，
 * 所以这个组件不叫 `DeleteFileButton`（那是它此前的名字，而它现在会说谎）。
 *
 * 重命名是**可撤销**的，所以不像删除那样再要一次确认：对话框里改完就提交，
 * 改错了再改回来即可。不给 `onRename` 的调用方菜单里就没有这一项——
 * 摆一条点了没反应的菜单项比没有这条更糟。
 */
export function FileActionsButton(props: {
  name: string;
  workspace: string;
  onDelete: () => Promise<void>;
  onRename?: (name: string) => Promise<void>;
  /** 重命名对话框里的后果说明。调用方比这里更清楚改名会牵动什么。 */
  renameNotice?: ReactNode;
  keepsSnapshot?: boolean;
}) {
  const [task, setTask] = useState<'rename' | 'delete'>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [draft, setDraft] = useState('');
  const base = props.name.slice(props.name.lastIndexOf('/') + 1);
  const run = async (action: () => Promise<void>, failure: string) => {
    if (busy) {
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      await action();
      setTask(undefined);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : failure);
    } finally {
      setBusy(false);
    }
  };
  const close = () => {
    if (!busy) {
      setTask(undefined);
    }
  };
  const renamable = draft.trim() !== '' && draft !== base;
  return (
    <span onClick={(event) => event.stopPropagation()}>
      <Dropdown
        trigger={['click']}
        menu={{
          items: [
            ...(props.onRename === undefined ? [] : [{ key: 'rename', label: '重命名' }]),
            { key: 'delete', label: '删除文件', danger: true },
          ],
          onClick: (item) => {
            setError(undefined);
            setDraft(base);
            setTask(item.key === 'rename' ? 'rename' : 'delete');
          },
        }}
      >
        <Button type="text" aria-label={`文件操作：${props.name}`} icon={<DotsThree size={16} />} />
      </Dropdown>
      <AppModal
        open={task === 'rename'}
        title="重命名"
        okText="保存"
        cancelText="取消"
        okButtonProps={{ disabled: !renamable }}
        confirmLoading={busy}
        closable={!busy}
        cancelButtonProps={{ disabled: busy }}
        mask={{ closable: !busy }}
        keyboard={!busy}
        onOk={() => void run(async () => props.onRename?.(draft.trim()), '重命名失败，请重试。')}
        onCancel={close}
      >
        <Input
          autoFocus
          value={draft}
          aria-label="新的文件名"
          disabled={busy}
          onChange={(event) => setDraft(event.target.value)}
          onPressEnter={() => {
            if (renamable) {
              void run(async () => props.onRename?.(draft.trim()), '重命名失败，请重试。');
            }
          }}
        />
        {props.renameNotice === undefined ? null : (
          <p style={{ margin: '10px 0 0', color: 'hsl(var(--tone-slate))' }}>
            {props.renameNotice}
          </p>
        )}
        {error === undefined || task !== 'rename' ? null : (
          <Alert type="error" showIcon title="无法重命名" description={error} />
        )}
      </AppModal>
      <AppModal
        open={task === 'delete'}
        title="删除文件"
        okText="删除"
        cancelText="取消"
        okButtonProps={{ danger: true }}
        confirmLoading={busy}
        closable={!busy}
        cancelButtonProps={{ disabled: busy }}
        mask={{ closable: !busy }}
        keyboard={!busy}
        onOk={() => void run(props.onDelete, '删除失败，请刷新列表后重试。')}
        onCancel={close}
      >
        <p style={{ overflowWrap: 'anywhere' }}>
          确认删除工作区「{props.workspace}」中的文件「{props.name}」？此操作无法撤销。
        </p>
        {props.keepsSnapshot ? <p>仅删除工作区中的文件，历史快照仍会保留。</p> : null}
        {error === undefined || task !== 'delete' ? null : (
          <Alert type="error" showIcon title="无法删除文件" description={error} />
        )}
      </AppModal>
    </span>
  );
}
