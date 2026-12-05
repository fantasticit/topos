import { COPIED_MS } from '@/shared/lib/clipboard.js';
import { Check } from '@topos/ui/icons.js';
import { describeTaskFailure } from '../../model/task-error.js';
import { t } from '@/shared/i18n/locale.js';
import { messageImageBlob } from './message-image.js';
import { MarkdownBody } from '@/shared/ui/MarkdownBody.js';
import { Button, Checkbox, Radio, Space, Spin } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { AppModal } from '@/shared/ui/AppOverlay.js';
import type { HistoryRead, MessageAnchor } from '../../model/history-actions.js';
import { useTaskRequest } from '../tasks/task-session-context.js';
import styles from './history-actions.module.css';

export function MessageImageExport(props: { anchor: MessageAnchor; onClose(): void }) {
  const request = useTaskRequest();
  const { call, active: isCurrent } = request;
  const workspaceId = request.session?.ref.workspaceId;
  const sessionId = request.session?.ref.sessionId;
  const paper = useRef<HTMLDivElement>(null);
  const [content, setContent] = useState<{
    text: string;
    question?: string;
    attachments: unknown[];
  }>();
  // 缺省带上这条回答对应的提问：导出图里提问在上、回答在下，两者一眼分得清（2026-12-02 用户反馈）。
  const [includeQuestion, setIncludeQuestion] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [copiedOptions, setCopiedOptions] = useState<{
    includeQuestion: boolean;
    title: boolean;
  }>();
  const [title, setTitle] = useState(true);
  const [busy, setBusy] = useState(false);
  const copied =
    copiedOptions?.includeQuestion === includeQuestion && copiedOptions?.title === title;
  useEffect(() => {
    if (copiedOptions === undefined) {
      return undefined;
    }
    const timer = setTimeout(() => setCopiedOptions(undefined), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copiedOptions]);
  useEffect(() => {
    let active = true;
    if (!workspaceId || !sessionId) {
      return undefined;
    }
    void Promise.all([
      call('task.history.export-content', { workspaceId, sessionId, anchor: props.anchor }),
      call('task.history.read', { workspaceId, sessionId }),
    ]).then(
      (value) => {
        if (active && isCurrent()) {
          const [exported, raw] = value;
          const history = raw as HistoryRead;
          if (history.historyRevision !== props.anchor.historyRevision) {
            setError('对话已更新，请关闭后重新选择消息。');
            return;
          }
          const question = [...history.messages]
            .reverse()
            .find((item) => item.role === 'user' && item.anchor.seq < props.anchor.seq)?.text;
          setContent({
            ...(exported as { text: string; attachments: unknown[] }),
            ...(question === undefined ? {} : { question }),
          });
        }
      },
      async (cause) => {
        if (active) {
          setError(
            await describeTaskFailure(call, cause, t('本次操作未完成，请保留当前输入后重试。')),
          );
        }
      },
    );
    return () => {
      active = false;
    };
  }, [props.anchor, call, isCurrent, workspaceId, sessionId]);
  const taskTitle =
    request.session?.sessions.find(
      (item) => item.sessionId === sessionId && item.workspaceId === workspaceId,
    )?.preview || t('任务对话');
  const question = includeQuestion ? content?.question : undefined;
  const exportImage = async (copy: boolean) => {
    if (paper.current === null) {
      return;
    }
    setBusy(true);
    setCopiedOptions(undefined);
    setError('');
    try {
      const blob = await messageImageBlob(paper.current);
      if (copy) {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        setCopiedOptions({ includeQuestion, title });
      } else {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = '任务对话.png';
        link.click();
        URL.revokeObjectURL(url);
        setNotice('图片已交给浏览器下载。');
      }
    } catch (cause) {
      setError(await describeTaskFailure(call, cause, t('本次操作未完成，请保留当前输入后重试。')));
    } finally {
      setBusy(false);
    }
  };
  return (
    <AppModal
      open
      title={t('导出对话图片')}
      width={640}
      onCancel={props.onClose}
      footer={
        <Space>
          <Button onClick={props.onClose}>{t('关闭')}</Button>
          <Button loading={busy} disabled={!content} onClick={() => void exportImage(false)}>
            保存图片
          </Button>
          <Button
            type="primary"
            aria-label={copied ? t('图片已复制') : t('复制图片')}
            loading={busy}
            disabled={
              !content ||
              typeof ClipboardItem === 'undefined' ||
              navigator.clipboard?.write === undefined
            }
            onClick={() => void exportImage(true)}
          >
            <span className={styles.copyLabel} data-copied={copied}>
              <Check size={16} aria-hidden="true" />
              <span>{t('复制图片')}</span>
            </span>
          </Button>
        </Space>
      }
    >
      <Radio.Group
        value={question !== undefined}
        onChange={(event) => {
          setCopiedOptions(undefined);
          setIncludeQuestion(event.target.value as boolean);
        }}
        options={[
          { value: false, label: '仅回答' },
          { value: true, label: '包含提问', disabled: content?.question === undefined },
        ]}
      />
      <Checkbox
        checked={title}
        onChange={(e) => {
          setCopiedOptions(undefined);
          setTitle(e.target.checked);
        }}
      >
        包含标题
      </Checkbox>
      <p className={styles.notice}>
        {t('导出当前正文预览；外部图片与附件不包含，在线分享未连接。')}
      </p>
      {error ? <p role="alert">{error}</p> : null}
      {content ? (
        <div className={styles.paper} ref={paper}>
          {title ? <MarkdownBody live={false} text={taskTitle} /> : null}
          {question === undefined ? null : (
            <div className={styles.exportAsk} data-export-question>
              <div className={styles.exportBubble}>{question}</div>
            </div>
          )}
          <div data-export-answer>
            <MarkdownBody live={false} text={content.text} />
          </div>
        </div>
      ) : (
        <Spin />
      )}
      <p role="status">{notice}</p>
    </AppModal>
  );
}
