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
  reject: (reason: unknown) => void;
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

/** 导航由正文 owner 决定保留或丢弃；检查点只记录编辑事实。 */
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
      return new Promise<boolean>((settle, reject) => {
        const next = { action, revision: state.revision, settle, reject };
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
    const preserve = windowEdits.navigationState().canPreserve;
    try {
      flushSync(() => {
        discarded = windowEdits.discardNavigation(current.revision, preserve);
      });
    } catch {
      setError('内容暂不可丢弃，请返回编辑后重试。');
      return;
    }
    if (!discarded || (!preserve && windowEdits.navigationState().dirty)) {
      setError('内容已变化或仍有未完成的操作，请返回编辑后重新离开。');
      return;
    }
    pendingRef.current = null;
    setPending(null);
    setError('');
    void execute(current.action).then(current.settle, current.reject);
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
          <p>
            {state.canPreserve
              ? '当前有未发送的内容。离开后将按会话保留草稿，可返回继续编辑。'
              : '当前有未保存的编辑。离开将丢弃这些输入，已保存内容不受影响。'}
          </p>
        ) : null}
        {guard.error ? <p role="alert">{guard.error}</p> : null}
        {state.composing || state.pendingWrites > 0 ? (
          <p role="status">请先完成当前输入或写入，再重新发起离开。</p>
        ) : null}
        {!state.canDiscard && !state.canPreserve ? (
          <p role="status">当前内容不支持直接丢弃，请返回原位置处理。</p>
        ) : null}
        <Space>
          <BackButton disabled={guard.busy} onClick={guard.cancel}>
            返回编辑
          </BackButton>
          {guard.pending ? (
            <ActionButton
              danger={!state.canPreserve}
              disabled={
                guard.busy ||
                state.composing ||
                state.pendingWrites > 0 ||
                (!state.canDiscard && !state.canPreserve)
              }
              onClick={guard.leave}
            >
              {state.canPreserve ? '保留草稿并离开' : '仍要离开'}
            </ActionButton>
          ) : null}
        </Space>
      </div>
    </AppModal>
  );
}
