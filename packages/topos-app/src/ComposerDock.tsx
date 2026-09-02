/**
 * 输入框那一坞：定位（居中 / 贴底 / 不在场）、它旁边那条失败提示、以及输入框本身。
 *
 * 从 `App.tsx` 抽出来是行数逼出来的，但这条线本来就该在：`Shell` 管的是壳（侧栏、
 * 主区、路由），这一块管的是"发一句话"这件事的全部入参，而它一个人就有十几个。
 *
 * **位置在这里决定，不在调用方**：`hidden` 时整坞不渲染，那正是失败提示要换个地方
 * 摆的判据（滚动区顶部），两处若各判一次，迟早出现"提示摆了两份"或"一份都没有"。
 */
import type { ReactElement } from 'react';

import { AppComposer } from './AppComposer.js';
import { ComposerQueue } from './ComposerQueue.js';
import { SubmitError, type SubmitErrorProps } from './SubmitError.js';
import { buildPayload } from './slash.js';
import { cx } from './cx.js';
import { headRequest } from './pending-request.js';
import { runInFlight } from './run-phase.js';
import { sessionFilesOf } from './session-files.js';
import { useDockHeight } from './use-dock-height.js';
import type { AppAction, AppState, LaunchpadAsset } from './app-state.js';
import type { HostActions } from './host-actions.js';
import type { LibraryRow, ListedModel, ListedWorkspace } from './live-state.js';
import type { RequestAnswer } from './pending-request.js';
import type { SlashCommand } from './slash.js';
import type { TeamPicker } from './use-team-picker.js';
import type { SummonPort } from './use-summon.js';
import type { ComposerSendShortcut } from './composer-shortcut.js';
import type { ContextUsage } from './context-usage.js';
import type { SessionQueuePort } from './use-session-queue.js';
import styles from './app-shell.module.css';

export interface ComposerDockProps {
  readonly state: AppState;
  readonly dispatch: (action: AppAction) => void;
  readonly placement: 'launchpad' | 'transcript' | 'hidden';
  readonly assets?: readonly LaunchpadAsset[] | undefined;
  readonly workspaces: readonly ListedWorkspace[];
  readonly library: readonly LibraryRow[];
  readonly models: readonly ListedModel[];
  readonly currentModelId: string | null;
  readonly current: AppState['sessions'][number] | undefined;
  readonly actions?: HostActions | undefined;
  readonly lastError: string;
  readonly submitError?: SubmitErrorProps | undefined;
  readonly teamPicker?: TeamPicker | undefined;
  readonly summon?: SummonPort | undefined;
  /**
   * 插件贡献的斜杠命令。**原样递给 `AppComposer`，这一层不判任何东西**：
   * 撞名过滤与"拦下命令"都只许有一个落点，而那个落点在输入框里（提交那一下）。
   */
  readonly commands?: readonly SlashCommand[] | undefined;
  readonly onSend: (payload: ReturnType<typeof buildPayload>) => void;
  readonly onStop: () => void;
  readonly onAnswer: (payload: RequestAnswer) => void;
  readonly onSelectWorkspace: (workspaceId: string) => void;
  readonly onCreateWorkspace: (workspaceId: string, root?: string) => void;
  readonly onSelectModel: (profileId: string) => void;
  readonly onSaveComposerSendShortcut?: ((shortcut: ComposerSendShortcut) => void) | undefined;
  readonly onLoadContextUsage?: (() => Promise<ContextUsage>) | undefined;
  /**
   * 这条会话还排着的那些话。**不给即整条不渲染**（没连上后台服务、或者还没有当前
   * 会话时就是这一档）。
   */
  readonly queue?: SessionQueuePort | undefined;
}

export function ComposerDock(props: ComposerDockProps): ReactElement | null {
  const { state, placement } = props;
  /*
   * **贴底那一档要把自己的高度报出去**，滚动区按它让位（理由全文在 `use-dock-height.ts`）。
   * 钩子必须无条件调用，因此排在下面那个提前返回之前——居中与不在场两档传 `false`，
   * 它们不盖任何东西。
   */
  const dockRef = useDockHeight(placement === 'transcript');
  if (placement === 'hidden') {
    return null;
  }
  return (
    <div
      ref={dockRef}
      className={cx(styles.dock, placement === 'launchpad' ? styles.dockCenter : styles.dockBottom)}
      data-composer-dock={placement === 'launchpad' ? 'center' : 'bottom'}
    >
      <SubmitError {...(props.submitError ?? { message: props.lastError })} />
      {/*
       * **排在输入框正上方**：它答的是"我刚说的那几句在哪儿"，与输入框是同一件事
       * 的两半。空队列时 `ComposerQueue` 自己返回 null，这里不必再判一次。
       */}
      {props.queue === undefined ? null : <ComposerQueue {...props.queue} />}
      <AppComposer
        workspaceId={state.workspaceId}
        sandboxMode={state.sandboxMode}
        placement={placement}
        // 别处（插件页那个「开发插件」）选中、等着插进来的那一份技能。
        pendingSkill={state.pendingSkill}
        // 召唤一位专家时带进来的那句开场白（目录页那条通栏 / 「试试这样问我」）。
        pendingPrompt={state.pendingPrompt}
        composerSendShortcut={state.composerSendShortcut}
        onComposerSendShortcutChange={(shortcut) => {
          props.dispatch({ type: 'composer-send-shortcut', shortcut });
          props.onSaveComposerSendShortcut?.(shortcut);
        }}
        {...(props.onLoadContextUsage === undefined
          ? {}
          : { onLoadContextUsage: props.onLoadContextUsage })}
        {...(props.assets === undefined ? {} : { assets: props.assets })}
        files={sessionFilesOf(props.library, state.currentSessionId)}
        workspaces={props.workspaces}
        dispatch={props.dispatch}
        onSend={(payload) => {
          if (props.queue?.onCommitEdit(payload.text) === true) {
            return;
          }
          props.onSend(payload);
        }}
        busy={runInFlight(props.current?.phase)}
        /*
         * **相位就是"该重算上下文用量了"的信号**（`ContextUsagePopover` 的 `revision`）。
         * 一轮跑完、或者刚发出一句，用量才真的变了；而服务端那一问要读整份会话日志再
         * 投影一遍，按帧拉会把它变成一个持续的重活。
         */
        {...(props.current?.phase === undefined
          ? {}
          : { contextUsageRevision: props.current.phase })}
        onStop={props.onStop}
        onSelectWorkspace={props.onSelectWorkspace}
        onCreateWorkspace={props.onCreateWorkspace}
        models={props.models}
        currentModelId={props.currentModelId}
        onSelectModel={props.onSelectModel}
        {...(props.actions === undefined ? {} : { onUpload: props.actions.uploadFile })}
        {...(() => {
          // `exactOptionalPropertyTypes` 下可选属性不收显式 `undefined`：
          // 没有待答请求时**不传这个键**，而不是传一个 undefined。
          const pending = headRequest(props.current?.pendingRequests ?? []);
          return pending === undefined ? {} : { pending };
        })()}
        onAnswer={props.onAnswer}
        {...(props.teamPicker === undefined ? {} : { teamPicker: props.teamPicker })}
        {...(props.summon === undefined ? {} : { summon: props.summon })}
        {...(props.commands === undefined ? {} : { commands: props.commands })}
      />
    </div>
  );
}
