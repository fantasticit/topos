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
import { SummonChip } from '@/features/skill-catalog/index.js';
import type { SummonPort } from '@/features/skill-catalog/application/index.js';
import { cx } from '@/shared/lib/cx.js';
import layout from '@/shared/ui/layout.module.css';
import { externalRuntimeNameOf, shortWorkdirOf } from '../model/binding-identity.js';
import type { ExternalBinding } from '../model/types.js';
import styles from './external-agent.module.css';

/**
 * **这条会话此刻带着谁、跑在哪**，一句说完。
 *
 * 召唤那一侧在场时就是那枚芯片（显示名由它自己从目录里取，与主输入区同一个落点——
 * 两处各取一次的话，同一位在两个输入区上会显示成两个名字）；不在场时退到运行时的
 * 名字，那一档的身份本来就只有它。**两条路都不摆 `binding.agent`**：那是档案标识，
 * `rules/user-facing-copy.md` 明令禁止把它当名词抛给用户。
 */
function ExternalIdentity(props: { summon: SummonPort | undefined; runtime: string | undefined }) {
  if (props.summon !== undefined && props.summon.summoned !== null) {
    return (
      <SummonChip
        summon={props.summon}
        {...(props.runtime === undefined ? {} : { runtime: props.runtime })}
      />
    );
  }
  if (props.runtime === undefined) {
    return null;
  }
  return <strong data-external-runtime={props.runtime}>{props.runtime}</strong>;
}

export function ExternalComposer(
  props: Omit<ComposerDockProps, 'thinking'> & { binding: ExternalBinding; tasks?: ReactNode },
) {
  const [text, setText] = useState('');
  const runtime = externalRuntimeNameOf(props.binding.agent, props.recipients?.options);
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
          <ExternalIdentity summon={props.summon} runtime={runtime} />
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
          {/*
           * **工作目录摆短形式，完整路径留在 `title` 上**（D5）。裸绝对路径既占掉
           * 这一排的大半，又把本机账户名摆上了屏。
           */}
          <span
            className={styles.workdir}
            data-external-workdir="true"
            title={props.binding.project}
          >
            {shortWorkdirOf(props.binding.project)}
          </span>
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
