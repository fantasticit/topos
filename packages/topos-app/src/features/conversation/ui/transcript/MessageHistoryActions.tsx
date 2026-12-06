import { describeTaskFailure, TaskUiError } from '../../model/task-error.js';
import { t } from '@/shared/i18n/locale.js';
import { Button, Dropdown, Checkbox, Input, Space } from 'antd';
import {
  Ellipsis as DotsThree,
  GitBranch,
  Image,
  PenLine as PencilSimple,
  Trash2 as Trash,
  RotateCcw as ArrowCounterClockwise,
} from '@topos/ui/icons.js';
import { useLayoutEffect, useRef, useState } from 'react';
import { AppModal } from '@/shared/ui/AppOverlay.js';
import { useTaskRequest } from '../tasks/task-session-context.js';
import {
  commitHistory,
  historyMessageFor,
  readHistoryFor,
  type HistoryPreview,
  type HistoryOperation,
  type MessageAnchor,
} from '../../model/history-actions.js';
import { useMessageEditing } from './HistoryEditor.js';
import type { AgentEnvelope } from '@/platform/host/contracts/client-envelope.js';
import { MessageImageExport } from './MessageImageExport.js';
import styles from './history-actions.module.css';
import actionStyles from './app-transcript.module.css';
export function MessageHistoryActions({ role }: { role: 'user' | 'assistant' }) {
  const request = useTaskRequest();
  const { setEditing } = useMessageEditing();
  const root = useRef<HTMLSpanElement>(null);
  const [operation, setOperation] = useState<HistoryOperation>();
  const [preview, setPreview] = useState<HistoryPreview>();
  const [sourceText, setSourceText] = useState('');
  const [image, setImage] = useState<MessageAnchor>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const requestId = useRef('');
  const [rowId, setRowId] = useState('');
  useLayoutEffect(() => {
    setRowId(
      root.current?.closest<HTMLElement>('[data-outline-target]')?.dataset.outlineTarget ?? '',
    );
  }, []);
  if (request.session === undefined || request.session.ref.sessionId === '') {
    return null;
  }
  const session = request.session;
  const choose = async (key: string) => {
    setError('');
    setBusy(true);
    try {
      const rowId =
        root.current?.closest<HTMLElement>('[data-outline-target]')?.dataset.outlineTarget ?? '';
      const history = await readHistoryFor(request.call, session.ref, session.rows);
      if (!request.active()) {
        return;
      }
      const message = historyMessageFor(session.rows, history, rowId, role);
      if (message === undefined) {
        throw new TaskUiError('消息位置暂不可确认，请等待当前轮结束后重新打开任务。');
      }
      if (key === 'image') {
        setImage(message.anchor);
        return;
      }
      if (key === 'edit-last') {
        setEditing({ rowId, text: message.text });
        return;
      }
      setSourceText(message.text);
      setOperation(key as HistoryOperation);
      setPreview(undefined);
      requestId.current = crypto.randomUUID();
      const result = (await request.call('task.history.preview', {
        ...session.ref,
        anchor: message.anchor,
        operation: key,
      })) as HistoryPreview;
      if (request.active()) {
        setPreview(result);
      }
    } catch (cause) {
      if (request.active()) {
        setError(
          await describeTaskFailure(
            request.call,
            cause,
            t('本次操作未完成，请保留当前输入后重试。'),
          ),
        );
      }
    } finally {
      if (request.active()) {
        setBusy(false);
      }
    }
  };
  const commit = async () => {
    if (preview === undefined) {
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await commitHistory(request.call, session.ref, preview, requestId.current);
      if (!request.active()) {
        return;
      }
      if (result.status !== 'committed') {
        throw new TaskUiError('操作结果待核对，请关闭后重新读取任务状态。');
      }
      await request.runtime.refresh();
      if (!request.active()) {
        return;
      }
      if (result.newRef !== undefined) {
        request.runtime.open(
          result.newRef.workspaceId,
          result.newRef.sessionId,
          result.draft?.text,
        );
      } else {
        const snapshot = (await request.call('task.history.snapshot', {
          ...session.ref,
          expectedRevision: result.historyRevision,
        })) as { envelope: AgentEnvelope };
        if (request.active()) {
          session.replace(snapshot.envelope, session.rows);
        }
      }
      setOperation(undefined);
    } catch (cause) {
      if (request.active()) {
        setError(
          await describeTaskFailure(
            request.call,
            cause,
            t('本次操作未完成，请保留当前输入后重试。'),
          ),
        );
      }
    } finally {
      if (request.active()) {
        setBusy(false);
      }
    }
  };
  return (
    <span ref={root} className={styles.actions}>
      {role === 'user' && session.rows.filter((row) => row.role === 'user').at(-1)?.id === rowId ? (
        <Button
          type="text"
          className={actionStyles.actionButton ?? ''}
          aria-label="编辑消息"
          icon={<PencilSimple size={14} />}
          onClick={() => void choose('edit-last')}
        />
      ) : null}
      <Dropdown
        trigger={['click']}
        // 菜单一打开就预读历史，选中某一项时多半已经读好；失败留给选中时如实报告。
        onOpenChange={(open) => {
          if (open) {
            readHistoryFor(request.call, session.ref, session.rows).catch(() => undefined);
          }
        }}
        menu={{
          items: [
            ...(role === 'assistant'
              ? [{ key: 'image', label: t('复制为图片'), icon: <Image /> }]
              : []),
            { key: 'fork', label: t('从这里分叉'), icon: <GitBranch /> },
            ...(role === 'user'
              ? [{ key: 'rewind', label: t('回退到这里'), icon: <ArrowCounterClockwise /> }]
              : []),
            {
              key: 'delete-message',
              label: role === 'user' ? t('删除消息') : t('删除这轮回答'),
              danger: true,
              icon: <Trash />,
            },
          ],
          onClick: ({ key }) => void choose(key),
        }}
      >
        <Button
          type="text"
          className={actionStyles.actionButton ?? ''}
          aria-label={t('消息操作')}
          loading={busy}
          icon={<DotsThree />}
        />
      </Dropdown>
      {error && operation === undefined ? (
        <span role="alert" className={styles.notice}>
          {error}
        </span>
      ) : null}
      <AppModal
        open={operation !== undefined}
        title={
          (
            {
              fork: t('从这里创建分支'),
              rewind: t('回退对话'),
              'delete-message': t('删除消息'),
            } as Record<string, string>
          )[operation ?? ''] ?? t('消息操作')
        }
        width={560}
        onCancel={() => !busy && setOperation(undefined)}
        footer={
          <Space>
            <Button disabled={busy} onClick={() => setOperation(undefined)}>
              取消
            </Button>
            <Button
              type="primary"
              danger={operation !== 'fork'}
              loading={busy}
              disabled={preview === undefined}
              onClick={() => void commit()}
            >
              确认
              {
                (
                  { fork: t('创建'), rewind: t('回退'), 'delete-message': t('删除') } as Record<
                    string,
                    string
                  >
                )[operation ?? '']
              }
            </Button>
          </Space>
        }
      >
        {error ? <p role="alert">{error}</p> : null}
        {preview ? (
          <>
            <p>
              {operation === 'fork'
                ? '原任务保持不变，新分支使用独立任务记录。'
                : `本次操作将使 ${preview.removedSeqs.length} 条历史记录退出对话与后续模型上下文。`}
            </p>
            <p className={styles.notice}>{sourceText}</p>
            {operation === 'fork' ? (
              <>
                <p className={styles.notice}>
                  {role === 'user'
                    ? '复制这条提问之前的对话，并将提问放入新分支草稿。'
                    : '复制到当前回答所属轮次结束，不预填新的提问。'}
                </p>
                {preview.draft ? (
                  <Input.TextArea
                    rows={3}
                    readOnly
                    value={preview.draft.text}
                    aria-label="新分支草稿"
                  />
                ) : null}
              </>
            ) : (
              <Checkbox disabled>{t('同时恢复文件（当前不可用）')}</Checkbox>
            )}
          </>
        ) : (
          <p role="status">正在核对影响范围……</p>
        )}
      </AppModal>
      {image ? <MessageImageExport anchor={image} onClose={() => setImage(undefined)} /> : null}
    </span>
  );
}
