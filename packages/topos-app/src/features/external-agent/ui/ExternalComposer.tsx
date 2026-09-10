import { useEffect, useState, type ReactNode } from 'react';
import { Button, Input } from 'antd';
import { useDockHeight } from '@/features/conversation/application/index.js';
import { headRequest, runInFlight } from '@/features/conversation/model/index.js';
import {
  ComposerAnswer,
  ComposerQueue,
  SubmitError,
  type ComposerDockProps,
} from '@/features/conversation/index.js';
import { shortcutMatches } from '@/features/preferences/model/index.js';
import { cx } from '@/shared/lib/cx.js';
import layout from '@/shared/ui/layout.module.css';
import type { ExternalBinding } from '../model/types.js';
import styles from './external-agent.module.css';

export function ExternalComposer(
  props: Omit<ComposerDockProps, 'thinking'> & { binding: ExternalBinding; tasks?: ReactNode },
) {
  const [text, setText] = useState('');
  const dock = useDockHeight(props.placement === 'transcript');
  const pending = headRequest(props.current?.pendingRequests ?? []);
  const active = runInFlight(props.current?.phase);
  useEffect(() => {
    setText(props.state.pendingPrompt ?? '');
  }, [props.state.pendingPrompt, props.state.currentSessionId]);
  const submit = () => {
    if (!text.trim()) {
      return;
    }
    if (props.queue?.onCommitEdit(text) !== true) {
      props.onSend({
        text,
        workspaceId: props.state.workspaceId,
        sandboxMode: props.state.sandboxMode,
      });
    }
    setText('');
    props.dispatch({ type: 'compose-prompt', text: '', keepRoute: true });
  };
  if (props.placement === 'hidden') {
    return null;
  }
  return (
    <div
      ref={dock}
      className={cx(
        layout.dock,
        props.placement === 'launchpad' ? layout.dockCenter : layout.dockBottom,
      )}
    >
      {props.tasks}
      <SubmitError {...(props.submitError ?? { message: props.lastError })} />
      {props.queue ? <ComposerQueue {...props.queue} /> : null}
      <section className={styles.composer} aria-label="外部会话输入">
        <div className={styles.actions}>
          <strong>{props.binding.agent}</strong>
          <span>{active ? '执行中，可追加指令' : '继续外部会话'}</span>
        </div>
        {pending ? (
          <ComposerAnswer
            pending={pending}
            sendShortcut={props.state.composerSendShortcut}
            onAnswer={props.onAnswer}
          />
        ) : (
          <Input.TextArea
            aria-label="外部任务指令"
            value={text}
            autoSize={{ minRows: 3, maxRows: 8 }}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.key === 'Enter' &&
                !event.shiftKey &&
                !event.nativeEvent.isComposing &&
                (props.state.composerSendShortcut === 'enter'
                  ? !event.ctrlKey && !event.metaKey
                  : event.ctrlKey || event.metaKey)
              ) {
                event.preventDefault();
                submit();
              }
              if (shortcutMatches(props.state.appShortcuts.stopGeneration, event)) {
                event.preventDefault();
                props.onStop();
              }
            }}
          />
        )}
        <div className={styles.actions}>
          <span className={styles.permission}>{props.binding.project}</span>
          {active ? <Button onClick={props.onStop}>停止当前执行</Button> : null}
          {!pending ? (
            <Button type="primary" disabled={!text.trim()} onClick={submit}>
              {active ? '追加指令' : '发送'}
            </Button>
          ) : null}
        </div>
      </section>
    </div>
  );
}
