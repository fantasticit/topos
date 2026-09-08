import { ConfigProvider } from 'antd';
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
/** 当前请求只在输入区作答；更换请求时清空上一份提交状态。 */
export function ComposerRequest() {
  const interaction = useRequestInteraction();
  if (interaction?.pending === undefined) {
    return null;
  }
  return <InlineRequestAnswer key={interaction.pending.id} interaction={interaction} />;
}
