import { useState } from 'react';
import { DotsThree } from '@phosphor-icons/react';
import {
  ActionButton,
  AnchoredMenu,
  Checkbox,
  DangerConfirmation,
  EditorDialog,
  TextField,
} from '@topos/ui/v6.js';
import { taskCall, taskError, useTaskRuntime } from './TaskRuntime.js';
import styles from './task-pages.module.css';
import { TaskEvidence } from './TaskEvidence.js';

function saveFile(content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'topos-task.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function TaskActions({
  sessionId,
  title,
}: {
  sessionId: string;
  title: string | undefined;
}) {
  const runtime = useTaskRuntime();
  const [dialog, setDialog] = useState('');
  const [draft, setDraft] = useState('');
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [latestTitle, setLatestTitle] = useState('');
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
  return (
    <div className={styles.toolbar}>
      <AnchoredMenu
        menu={{
          items: [
            { key: 'rename', label: '重命名' },
            { key: 'export', label: '导出任务文件' },
            { key: 'evidence', label: '查看导入历史记录' },
            { key: 'archive', label: '归档任务' },
          ],
          onClick: ({ key }) => {
            if (key === 'rename') {
              void rename();
            } else {
              setDialog(key);
              setError('');
            }
          },
        }}
      >
        <ActionButton emphasis="icon" aria-label="任务操作" icon={<DotsThree />} />
      </AnchoredMenu>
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
          const content = (await operation('task.export', {
            includeAttachments: attachments,
          })) as string;
          saveFile(content);
        }}
      >
        <p>导出内容包含任务历史正文。旧权限与运行进程不会导出。</p>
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
export function TaskActionsForSession(props: {
  sessionId: string | null;
  current: { title?: string | undefined; preview?: string | undefined } | undefined;
}) {
  return props.sessionId === null ? null : (
    <TaskActions
      key={props.sessionId}
      sessionId={props.sessionId}
      title={props.current?.title ?? props.current?.preview}
    />
  );
}
