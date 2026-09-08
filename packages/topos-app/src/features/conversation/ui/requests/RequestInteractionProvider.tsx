import { Button, ConfigProvider } from 'antd';
import { createContext, useContext, useRef, useState, type ReactNode } from 'react';
import type { RequestAnswer } from '@/features/conversation/model/requests/pending-request.js';
import type { ComposerSendShortcut } from '@/features/preferences/model/index.js';
import type { PendingRequest } from '@/platform/host/contracts/pending-request.js';
import { ComposerAnswer } from '@/features/conversation/ui/requests/ComposerAnswer.js';
import styles from '@/features/conversation/ui/requests/request-card.module.css';

interface Interaction {
  pending: PendingRequest | undefined;
  onAnswer: (answer: RequestAnswer) => Promise<boolean>;
  sendShortcut?: ComposerSendShortcut | undefined;
}
const RequestInteractionContext = createContext<Interaction | undefined>(undefined);
export function RequestInteractionProvider(props: Interaction & { children: ReactNode }) {
  return (
    <RequestInteractionContext.Provider value={props}>
      {props.children}
    </RequestInteractionContext.Provider>
  );
}
export function useRequestInteraction() {
  return useContext(RequestInteractionContext);
}

export function InlineRequestAnswer(props: { interaction: Interaction }) {
  const [state, setState] = useState<'ready' | 'sending' | 'failed' | 'submitted'>('ready');
  const locked = useRef(false);
  const pending = props.interaction.pending;
  if (pending === undefined) {
    return null;
  }
  const submit = async (answer: RequestAnswer) => {
    if (locked.current) {
      return;
    }
    locked.current = true;
    setState('sending');
    try {
      const ok = await props.interaction.onAnswer(answer);
      setState(ok ? 'submitted' : 'failed');
      locked.current = ok;
    } catch {
      locked.current = false;
      setState('failed');
    }
  };
  return (
    <div className={styles.inline}>
      <fieldset
        className={styles.form}
        disabled={state === 'sending' || state === 'submitted'}
        aria-busy={state === 'sending'}
      >
        <ConfigProvider componentDisabled={state === 'sending' || state === 'submitted'}>
          <ComposerAnswer
            pending={pending}
            {...(props.interaction.sendShortcut === undefined
              ? {}
              : { sendShortcut: props.interaction.sendShortcut })}
            onAnswer={(answer) => {
              void submit(answer);
            }}
          />
        </ConfigProvider>
      </fieldset>
      {state === 'failed' ? (
        <p role="alert" className={styles.feedback}>
          回答未提交成功，已保留当前选择。请重试。
        </p>
      ) : null}
      {state === 'sending' || state === 'submitted' ? (
        <p role="status" className={styles.feedback}>
          {state === 'sending' ? '正在提交…' : '已提交，等待处理结果。'}
        </p>
      ) : null}
    </div>
  );
}
export function RequestWaiting() {
  const interaction = useRequestInteraction();
  const pending = interaction?.pending;
  if (pending === undefined) {
    return null;
  }
  const permission = pending.request.type === 'permission';
  return (
    <div className={styles.waiting} data-request-waiting={pending.id}>
      <span>{permission ? '任务正在等待你的批准' : '任务正在等待你的回答'}</span>
      <Button
        type="text"
        htmlType="button"
        onClick={() => {
          const target = [...document.querySelectorAll<HTMLElement>('[data-request]')].find(
            (node) => node.dataset.request === pending.id,
          );
          target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          target?.focus({ preventScroll: true });
        }}
      >
        {permission ? '回到审批' : '回到提问'}
      </Button>
    </div>
  );
}
