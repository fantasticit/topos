import { BackButton } from '@topos/ui/shared/ui/BackButton.js';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';
import { ActionButton } from '@topos/ui/v6.js';
import { Space } from 'antd';
import { AppModal } from './AppOverlay.js';
import { windowEdits } from './window-edit-state.js';

type Action = () => void | Promise<unknown>;
interface Pending {
  action: Action;
  revision: number;
  settle: (accepted: boolean) => void;
}
interface Guard {
  request(action: Action): Promise<boolean>;
  pending: Pending | null;
  busy: boolean;
  error: string;
  cancel(): void;
  leave(): void;
}
const direct = async (action: Action) => {
  await action();
  return true;
};
const Context = createContext<Guard>({
  request: direct,
  pending: null,
  busy: false,
  error: '',
  cancel() {},
  leave() {},
});
const subscribe = (listener: () => void) => windowEdits.subscribe(listener);
const snapshot = () => windowEdits.read().revision;

/** 导航只请求 owner 丢弃；正文和附件不进入平台检查点。 */
export function NavigationGuardProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<Pending | null>(null);
  const pendingRef = useRef<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const [error, setError] = useState('');
  const operationId = useId();
  useEffect(() => {
    const start = () => windowEdits.composition(true);
    const end = () => windowEdits.composition(false);
    document.addEventListener('compositionstart', start, true);
    document.addEventListener('compositionend', end, true);
    return () => {
      document.removeEventListener('compositionstart', start, true);
      document.removeEventListener('compositionend', end, true);
    };
  }, []);
  const execute = useCallback(
    async (action: Action) => {
      if (running.current || windowEdits.locked) {
        return false;
      }
      running.current = true;
      setBusy(true);
      windowEdits.update(operationId, false, 1);
      const release = windowEdits.acquireFreeze();
      try {
        await action();
        return true;
      } catch {
        setError('导航未能完成，请返回编辑后重试。');
        return false;
      } finally {
        windowEdits.update(operationId, false, 0);
        windowEdits.remove(operationId);
        release();
        running.current = false;
        setBusy(false);
      }
    },
    [operationId],
  );
  const request = useCallback(
    (action: Action) => {
      if (running.current || pendingRef.current || windowEdits.locked) {
        return Promise.resolve(false);
      }
      const state = windowEdits.navigationState();
      if (!state.dirty && !state.composing && state.pendingWrites === 0) {
        return execute(action);
      }
      setError('');
      return new Promise<boolean>((settle) => {
        const next = { action, revision: state.revision, settle };
        pendingRef.current = next;
        setPending(next);
      });
    },
    [execute],
  );
  const cancel = () => {
    pendingRef.current?.settle(false);
    pendingRef.current = null;
    setPending(null);
    setError('');
  };
  const leave = () => {
    const current = pendingRef.current;
    if (!current || running.current) {
      return;
    }
    let discarded = false;
    try {
      flushSync(() => {
        discarded = windowEdits.discardNavigation(current.revision);
      });
    } catch {
      setError('内容暂不可丢弃，请返回编辑后重试。');
      return;
    }
    if (!discarded || windowEdits.navigationState().dirty) {
      setError('内容已变化或仍有未完成的操作，请返回编辑后重新离开。');
      return;
    }
    pendingRef.current = null;
    setPending(null);
    setError('');
    void execute(current.action).then(current.settle);
  };
  useEffect(
    () => () => {
      pendingRef.current?.settle(false);
    },
    [],
  );
  return (
    <Context.Provider value={{ request, pending, busy, error, cancel, leave }}>
      {children}
    </Context.Provider>
  );
}
export function useNavigationGuard() {
  return useContext(Context).request;
}

/** 对话框挂在产品 ConfigProvider 内，首焦点始终返回当前编辑。 */
export function NavigationGuardDialog() {
  const guard = useContext(Context);
  useSyncExternalStore(subscribe, snapshot, snapshot);
  const state = windowEdits.navigationState();
  const content = useRef<HTMLDivElement>(null);
  return (
    <AppModal
      title="离开编辑？"
      open={guard.pending !== null || Boolean(guard.error)}
      closable={false}
      onCancel={guard.cancel}
      afterClose={() => windowEdits.focusNavigation()}
      afterOpenChange={(open) => {
        if (open) {
          content.current?.querySelector<HTMLButtonElement>('button')?.focus();
        }
      }}
      footer={null}
    >
      <div ref={content}>
        {guard.pending ? (
          <p>当前有未发送的内容。仍要离开将丢弃这些输入，已发送内容和运行中的任务不受影响。</p>
        ) : null}
        {guard.error ? <p role="alert">{guard.error}</p> : null}
        {state.composing || state.pendingWrites > 0 ? (
          <p role="status">请先完成当前输入或写入，再重新发起离开。</p>
        ) : null}
        {!state.canDiscard ? <p role="status">当前内容不支持直接丢弃，请返回原位置处理。</p> : null}
        <Space>
          <BackButton disabled={guard.busy} onClick={guard.cancel}>
            返回编辑
          </BackButton>
          {guard.pending ? (
            <ActionButton
              danger
              disabled={
                guard.busy || state.composing || state.pendingWrites > 0 || !state.canDiscard
              }
              onClick={guard.leave}
            >
              仍要离开
            </ActionButton>
          ) : null}
        </Space>
      </div>
    </AppModal>
  );
}
