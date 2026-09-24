import { useMemo, type ReactNode } from 'react';
import { Button } from 'antd';
import { useDockHeight } from '@/features/conversation/application/index.js';
import { headRequest, runInFlight } from '@/features/conversation/model/index.js';
import {
  AppComposer,
  ComposerAnswer,
  ComposerQueue,
  SubmitError,
  composerFilesOf,
  type ComposerDockProps,
  unreferenceableComposerFileCount,
} from '@/features/conversation/index.js';
import { SummonChip } from '@/features/skill-catalog/index.js';
import type { SummonPort } from '@/features/skill-catalog/application/index.js';
import { cx } from '@/shared/lib/cx.js';
import layout from '@/shared/ui/layout.module.css';
import { externalRuntimeNameOf, shortWorkdirOf } from '../model/binding-identity.js';
import type { ExternalBinding } from '../model/types.js';
import styles from './external-agent.module.css';

const EMPTY_WORKSPACE_FILE_ROWS = [] as const;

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
  const runtime = externalRuntimeNameOf(props.binding.agent, props.recipients?.options);
  const dock = useDockHeight(props.placement === 'transcript');
  const pending = headRequest(props.current?.pendingRequests ?? []);
  const active = runInFlight(props.current?.phase);
  const workspaceFileRows = props.workspaceFiles?.files ?? EMPTY_WORKSPACE_FILE_ROWS;
  const files = useMemo(
    () =>
      composerFilesOf({
        workspaceFiles: workspaceFileRows,
        library: props.library,
        sessionId: props.state.currentSessionId,
      }),
    [workspaceFileRows, props.library, props.state.currentSessionId],
  );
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
      data-composer-dock={props.placement === 'launchpad' ? 'center' : 'bottom'}
    >
      {props.tasks}
      <SubmitError {...(props.submitError ?? { message: props.lastError })} />
      {props.queue ? <ComposerQueue {...props.queue} /> : null}
      {pending ? (
        <section className={styles.composer} aria-label="外部会话输入">
          <div className={styles.actions}>
            <ExternalIdentity summon={props.summon} runtime={runtime} />
            <span>{active ? '执行中，可追加指令' : '继续外部会话'}</span>
          </div>
          <ComposerAnswer
            pending={pending}
            sendShortcut={props.state.composerSendShortcut}
            onAnswer={props.onAnswer}
          />
          <div className={styles.actions}>
            <span
              className={styles.workdir}
              data-external-workdir="true"
              title={props.binding.project}
            >
              {shortWorkdirOf(props.binding.project)}
            </span>
            {active ? <Button onClick={props.onStop}>停止当前执行</Button> : null}
          </div>
        </section>
      ) : (
        <AppComposer
          key={`${props.state.workspaceId}\0${props.state.currentSessionId ?? ''}`}
          externalSession
          history={props.inputHistory}
          workspaceId={props.state.workspaceId}
          sandboxMode={props.state.sandboxMode}
          placement={props.placement}
          composerSendShortcut={props.state.composerSendShortcut}
          stopShortcut={props.state.appShortcuts.stopGeneration}
          pendingPrompt={props.state.pendingPrompt}
          ariaLabel="外部任务指令"
          placeholder="输入任务描述；@ 引用文件"
          files={files}
          {...(props.workspaceFiles === undefined
            ? {}
            : {
                workspaceFiles: {
                  status: props.workspaceFiles.status,
                  truncated: props.workspaceFiles.truncated,
                  unreferenceable: unreferenceableComposerFileCount(workspaceFileRows),
                },
                onOpenFiles: props.workspaceFiles.onOpen,
              })}
          dispatch={props.dispatch}
          busy={active}
          {...(props.petVisible === undefined ? {} : { petVisible: props.petVisible })}
          {...(props.petScale === undefined ? {} : { petScale: props.petScale })}
          onStop={props.onStop}
          onSend={(payload) => {
            if (props.queue?.onCommitEdit(payload.text) !== true) {
              props.onSend(payload);
            }
          }}
          {...(props.actions === undefined
            ? {}
            : {
                onUpload: props.actions.uploadFile,
                onUploadPath: props.actions.uploadFilePath,
              })}
          externalHeader={
            <div className={styles.actions}>
              <ExternalIdentity summon={props.summon} runtime={runtime} />
              <span>{active ? '执行中，可追加指令' : '继续外部会话'}</span>
            </div>
          }
          externalToolbarLeading={
            <span
              className={styles.workdir}
              data-external-workdir="true"
              title={props.binding.project}
            >
              {shortWorkdirOf(props.binding.project)}
            </span>
          }
        />
      )}
    </div>
  );
}
