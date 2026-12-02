import { Menu, type MenuProps } from 'antd';
import { saveTextFile } from '@/platform/desktop/desktop-system.js';
import { useState } from 'react';
import { Ellipsis as DotsThree } from '@topos/ui/icons.js';
import {
  ActionButton,
  AnchoredMenu,
  Checkbox,
  DangerConfirmation,
  EditorDialog,
  TextField,
} from '@topos/ui/v6.js';
import { useTaskManagement } from './task-management-context.js';
import { taskCall, taskError, useTaskRuntime } from './TaskRuntime.js';
import styles from './task-pages.module.css';
import { TaskEvidence } from './TaskEvidence.js';

export function TaskActions({
  sessionId,
  title,
  inline = false,
}: {
  sessionId: string;
  inline?: boolean;
  title: string | undefined;
}) {
  const runtime = useTaskRuntime();
  const management = useTaskManagement();
  const [dialog, setDialog] = useState('');
  const [draft, setDraft] = useState('');
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [latestTitle, setLatestTitle] = useState('');
  const [useDefaultExport, setUseDefaultExport] = useState(true);
  const [exported, setExported] = useState(false);
  const [attachments, setAttachments] = useState(true);
  const params = { workspaceId: runtime.workspaceId, sessionId };
  const rename = async (preserveDraft = false) => {
    try {
      const metadata = (await taskCall(runtime, 'session.metadata', params)) as {
        title?: string;
        revision: number;
      };
      setRevision(metadata.revision);
      if (!preserveDraft) {
        setDraft(metadata.title ?? title ?? '');
        setLatestTitle('');
      } else {
        setLatestTitle(metadata.title ?? title ?? '未命名任务');
      }
      setDialog('rename');
      setError('');
    } catch (reason) {
      setError(taskError(reason));
    }
  };
  const operation = async (method: string, extra?: Record<string, unknown>) => {
    try {
      const result = await taskCall(runtime, method, { ...params, ...extra });
      await runtime.refresh();
      return result;
    } catch (reason) {
      setError(taskError(reason));
      throw reason;
    }
  };
  const menu: MenuProps = {
    items: [
      { key: 'rename', label: '重命名' },
      { key: 'export', label: '导出任务文件' },
      { key: 'evidence', label: '查看导入历史记录' },
      { key: 'archive', label: '归档任务' },
      ...(management === undefined
        ? []
        : [
            { key: 'branches', label: '任务分支' },
            { key: 'organization', label: '视图与标签' },
            { key: 'controls', label: '通知与任务控制' },
            { key: 'recovery', label: '恢复中断任务' },
            { key: 'search', label: '搜索任务正文' },
          ]),
    ],
    onClick: ({ key }) => {
      if (['branches', 'organization', 'controls', 'recovery', 'search'].includes(key)) {
        management?.open(key);
      } else if (key === 'rename') {
        void rename();
      } else {
        setDialog(key);
        setError('');
      }
    },
  };
  return (
    <div className={styles.toolbar}>
      {inline ? (
        <Menu {...menu} selectable={false} />
      ) : (
        <AnchoredMenu menu={menu}>
          <ActionButton
            emphasis="icon"
            aria-label="任务操作"
            title="任务操作"
            icon={<DotsThree size={18} />}
          />
        </AnchoredMenu>
      )}
      {exported && dialog === '' ? <p role="status">任务文件已保存到设置中的导出位置。</p> : null}
      {error && dialog === '' ? (
        <div role="alert" className={styles.error}>
          {error}
        </div>
      ) : null}
      <EditorDialog
        open={dialog === 'rename'}
        title="重命名任务"
        onClose={() => setDialog('')}
        disabled={draft.trim() === ''}
        onSubmit={async () => {
          await operation('session.rename', { title: draft, expectedRevision: revision });
        }}
        submitLabel="保存名称"
      >
        <TextField
          label="任务名称"
          maxLength={200}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        {latestTitle ? <p>最新名称：{latestTitle}。您的输入已保留，可核对后保存。</p> : null}
        {error ? (
          <div role="alert">
            {error}
            <ActionButton onClick={() => void rename(true)}>读取最新名称</ActionButton>
          </div>
        ) : null}
      </EditorDialog>
      <EditorDialog
        open={dialog === 'export'}
        title="导出任务文件"
        onClose={() => setDialog('')}
        submitLabel="导出文件"
        onSubmit={async () => {
          setExported(false);
          if (useDefaultExport) {
            const result = (await operation('task.export.save-default', {
              includeAttachments: attachments,
            })) as { state: string };
            if (result.state === 'exported') {
              setExported(true);
              return;
            }
            if (result.state !== 'destination-required') {
              throw new Error('导出结果无法确认，请核对导出位置。');
            }
          }
          const content = (await operation('task.export', {
            includeAttachments: attachments,
          })) as string;
          await saveTextFile(window, 'topos-task.json', content);
        }}
      >
        <p>导出内容包含任务历史正文。旧权限与运行进程不会导出。</p>
        <Checkbox
          checked={useDefaultExport}
          onChange={(event) => setUseDefaultExport(event.target.checked)}
        >
          保存到默认导出位置
        </Checkbox>
        <p>未设置默认位置时，将打开文件保存窗口。</p>
        <Checkbox checked={attachments} onChange={(event) => setAttachments(event.target.checked)}>
          包含附件内容
        </Checkbox>
        {error ? <p role="alert">{error}</p> : null}
      </EditorDialog>
      <DangerConfirmation
        open={dialog === 'archive'}
        title="归档当前任务？"
        onClose={() => setDialog('')}
        confirmLabel="归档任务"
        onConfirm={async () => {
          await operation('session.archive');
        }}
      >
        <p>任务将移至「已归档任务」，可以恢复；已有文件不会删除。正在执行的任务将停止。</p>
        {error ? <p role="alert">{error}</p> : null}
      </DangerConfirmation>
      <EditorDialog
        open={dialog === 'evidence'}
        title="导入历史记录"
        onClose={() => setDialog('')}
        onSubmit={async () => undefined}
        submitLabel="关闭"
      >
        <TaskEvidence sessionId={sessionId} />
      </EditorDialog>
    </div>
  );
}
