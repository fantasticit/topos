import { describeTaskFailure, TaskUiError } from '../../model/task-error.js';
import { t } from '@/shared/i18n/locale.js';
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Button, Checkbox, Input, Space } from 'antd';
import {
  commitHistory,
  historyMessageFor,
  type HistoryRead,
  type HistoryPreview,
  type HistoryResult,
} from '../../model/history-actions.js';
import { stopForHistory } from '../../model/stop-for-history.js';
import { useTaskRequest } from '../tasks/task-session-context.js';
import { useComposerAddress } from '../composer/composer-address.js';
import type { AgentEnvelope } from '@/platform/host/contracts/client-envelope.js';
import styles from './history-actions.module.css';
interface Editing {
  rowId: string;
  text: string;
}
interface PendingInput extends Editing {
  operationId: string;
  preview: HistoryPreview;
  stage: 'checking' | 'ready';
}
const EditingContext = createContext<{
  editing: Editing | undefined;
  setEditing(value: Editing | undefined): void;
  pending: PendingInput | undefined;
  setPending(value: PendingInput | undefined): void;
}>({ editing: undefined, setEditing: () => {}, pending: undefined, setPending: () => {} });
export function MessageEditingProvider({
  children,
  scopeKey = '',
}: {
  children: ReactNode;
  scopeKey?: string;
}) {
  const owner = useRef({ scopeKey, generation: 0 });
  if (owner.current.scopeKey !== scopeKey) {
    owner.current = { scopeKey, generation: owner.current.generation + 1 };
  }
  const generation = owner.current.generation;
  const [state, setState] = useState<{
    scope: string;
    editing?: Editing | undefined;
    pending?: PendingInput | undefined;
  }>({ scope: scopeKey });
  // 只重置编辑状态，不能用 React key 把包含侧栏的整个应用子树重挂载。
  if (state.scope !== scopeKey) {
    setState({ scope: scopeKey });
  }
  const current = state.scope === scopeKey ? state : undefined;
  return (
    <EditingContext.Provider
      value={{
        editing: current?.editing,
        pending: current?.pending,
        setEditing: (editing) => {
          if (owner.current.generation === generation) {
            setState((s) => ({ ...s, editing }));
          }
        },
        setPending: (pending) => {
          if (owner.current.generation === generation) {
            setState((s) => ({ ...s, pending }));
          }
        },
      }}
    >
      {children}
    </EditingContext.Provider>
  );
}
export const useMessageEditing = () => useContext(EditingContext);
export function HistoryEditableMessage(props: { children: ReactNode }) {
  const root = useRef<HTMLSpanElement>(null);
  const [rowId, setRowId] = useState<string>();
  const { editing } = useMessageEditing();
  useLayoutEffect(() => {
    setRowId(root.current?.closest<HTMLElement>('[data-outline-target]')?.dataset.outlineTarget);
  }, []);
  return (
    <span ref={root}>
      {editing?.rowId === rowId && editing ? (
        <HistoryEditor key={rowId} editing={editing} />
      ) : (
        props.children
      )}
    </span>
  );
}
function HistoryEditor({ editing }: { editing: Editing }) {
  const request = useTaskRequest();
  const { setEditing, setPending } = useMessageEditing();
  const [text, setText] = useState(editing.text);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const attempt = useRef<PendingInput | undefined>(undefined);
  const controller = useRef<AbortController | undefined>(undefined);
  const save = async () => {
    if (!request.session || busy) {
      return;
    }
    const session = request.session;
    if (session.sandboxMode === 'danger-full-access') {
      setError('请将执行权限调整为只读或工作区后再修改并重发。');
      return;
    }
    setBusy(true);
    setError('');
    controller.current = new AbortController();
    try {
      if (session.phase === 'running' && request.runtime.bridge) {
        await stopForHistory(
          request.runtime.bridge,
          session.ref.sessionId,
          controller.current.signal,
        );
      }
      if (!attempt.current) {
        const history = (await request.call('task.history.read', {
          ...session.ref,
        })) as HistoryRead;
        const message = historyMessageFor(session.rows, history, editing.rowId, 'user');
        if (!message) {
          throw new TaskUiError('消息位置已变化，请刷新对话后再试。');
        }
        const preview = (await request.call('task.history.preview', {
          ...session.ref,
          anchor: message.anchor,
          operation: 'edit-last',
        })) as HistoryPreview;
        controller.current.signal.throwIfAborted();
        if (!request.active()) {
          return;
        }
        attempt.current = {
          operationId: crypto.randomUUID(),
          rowId: editing.rowId,
          text,
          preview,
          stage: 'checking',
        };
      }
      const transaction = attempt.current;
      setPending(transaction);
      const known = (await request.call('task.history.operation', {
        operationId: transaction.operationId,
      })) as HistoryResult | null;
      const result =
        known ??
        (await commitHistory(
          request.call,
          session.ref,
          transaction.preview,
          transaction.operationId,
          transaction.text,
        ));
      if (result.status !== 'committed') {
        throw new TaskUiError('操作结果待核对，请保留当前草稿后重试核对。');
      }
      // 此处更新的是按连接和任务隔离的提供器；旧气泡被修订移除后仍能交付回执。
      setPending({ ...transaction, stage: 'ready' });
      setEditing(undefined);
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
    <span className={styles.editor}>
      <Input.TextArea
        aria-label={t('编辑消息')}
        autoFocus
        value={text}
        onChange={(event) => setText(event.target.value)}
        rows={4}
        disabled={busy || attempt.current !== undefined}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) {
            return;
          }
          if (event.key === 'Escape' && !busy) {
            setEditing(undefined);
          }
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            void save();
          }
        }}
      />
      <span className={styles.notice}>
        仅修改对话；含附件的编辑暂不可用。待确认事项和队列未处理时不会修改历史。
      </span>
      <Checkbox disabled>{t('同时恢复文件（当前不可用）')}</Checkbox>
      {error ? <span role="alert">{error}</span> : null}
      <Space>
        <Button
          disabled={busy && attempt.current !== undefined}
          onClick={() => {
            controller.current?.abort();
            setEditing(undefined);
          }}
        >
          {attempt.current ? t('关闭编辑') : t('取消')}
        </Button>
        <Button type="primary" loading={busy} disabled={!text.trim()} onClick={() => void save()}>
          {attempt.current ? t('核对操作结果') : t('修改并重新发送')}
        </Button>
      </Space>
    </span>
  );
}

/** 重发状态由输入区拥有，旧气泡卸载后仍保留同一操作身份与恢复入口。 */
export function HistoryResendStatus() {
  const { pending, setPending, setEditing } = useMessageEditing();
  const { session, call, active } = useTaskRequest();
  const address = useComposerAddress();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const started = useRef(new Set<string>());
  const latest = useRef<() => Promise<void>>(async () => {});
  const retry = async () => {
    if (!pending || !session) {
      return;
    }
    setBusy(true);
    setError('');
    try {
      const known = (await call('task.history.operation', {
        operationId: pending.operationId,
      })) as HistoryResult | null;
      const result =
        known ??
        (await commitHistory(
          call,
          session.ref,
          pending.preview,
          pending.operationId,
          pending.text,
        ));
      if (result.status !== 'committed') {
        throw new TaskUiError('操作尚未确认提交，请继续核对或取消尚未提交的操作。');
      }
      const history = (await call('task.history.read', { ...session.ref })) as HistoryRead;
      const snapshot = (await call('task.history.snapshot', {
        ...session.ref,
        expectedRevision: history.historyRevision,
      })) as { envelope: AgentEnvelope };
      if (!active()) {
        return;
      }
      session.replace(snapshot.envelope, session.rows);
      if (!session.modelProfileId) {
        throw new TaskUiError('修改已保存，请配置模型后重新发送。');
      }
      const receipt = (await call('task.history.resend', {
        operationId: pending.operationId,
        modelProfileId: session.modelProfileId,
        sandboxMode: session.sandboxMode,
      })) as { status: string };
      if (active()) {
        if (receipt.status === 'accepted') {
          setPending(undefined);
        } else {
          setError('输入接收状态仍待核对，请勿重复创建输入。');
        }
      }
    } catch (cause) {
      if (active()) {
        setError(
          await describeTaskFailure(call, cause, t('本次操作未完成，请保留当前输入后重试。')),
        );
      }
    } finally {
      if (active()) {
        setBusy(false);
      }
    }
  };
  latest.current = retry;
  useEffect(() => {
    if (pending?.stage === 'ready' && !started.current.has(pending.operationId)) {
      started.current.add(pending.operationId);
      void latest.current();
    }
  }, [pending]);
  if (!pending) {
    return null;
  }
  return (
    <span className={styles.notice} role="status">
      历史操作已发起，发送状态待核对。
      <Button size="small" loading={busy} onClick={() => void retry()}>
        {t('核对并重发')}
      </Button>
      <Button
        size="small"
        disabled={busy}
        onClick={() => {
          const ticket = address.input?.captureInput();
          if (ticket && address.input?.applyInput(ticket, pending.text)) {
            setError('修改内容已插入当前草稿，尚未发送。');
          }
        }}
      >
        {t('将修改放入草稿')}
      </Button>
      {pending.stage === 'checking' ? (
        <Button
          size="small"
          disabled={busy}
          onClick={() =>
            void call('task.history.cancel', { operationId: pending.operationId }).then(
              (raw) => {
                const result = raw as HistoryResult | null;
                if (result?.status === 'cancelled') {
                  setEditing({ rowId: pending.rowId, text: pending.text });
                  setPending(undefined);
                } else {
                  setError('操作已提交或尚待核对，不能承诺撤销。');
                }
              },
              () => setError('未能确认取消结果，请重试核对。'),
            )
          }
        >
          {t('取消尚未提交的操作')}
        </Button>
      ) : null}
      {error ? <span role="alert">{error}</span> : null}
    </span>
  );
}
