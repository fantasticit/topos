import { ComposerToolbarProvider } from './composer-toolbar-context.js';
import { composerModelReady } from './composer-model-readiness.js';
import { thinkingSelectionError } from '@/features/conversation/model/composer/thinking-selection.js';
import { withEnginePermission } from '@/features/conversation/model/composer/engine-permission.js';
import { ComposerAddressScope, useEngineComposerPermission } from './engine-permission-context.js';
import { TaskModelQuotaScope, useTaskModelChoice } from '@/features/models/application/index.js';
/**
 * 输入框那一坞：定位（居中 / 贴底 / 不在场）、它旁边那条失败提示、以及输入框本身。
 *
 * 从 `App.tsx` 抽出来是行数逼出来的，但这条线本来就该在：`Shell` 管的是壳（侧栏、
 * 主区、路由），这一块管的是"发一句话"这件事的全部入参，而它一个人就有十几个。
 *
 * **位置在这里决定，不在调用方**：`hidden` 时整坞不渲染，那正是失败提示要换个地方
 * 摆的判据（滚动区顶部），两处若各判一次，迟早出现"提示摆了两份"或"一份都没有"。
 */
import { useMemo, useRef, useState, type ReactElement } from 'react';

import { useDockHeight } from '@/features/conversation/application/activity/use-dock-height.js';
import type { SessionQueuePort } from '@/features/conversation/application/queue/use-session-queue.js';
import { composerFilesOf } from '@/features/conversation/model/composer/composer-files.js';
import type {
  ComposerAction,
  ComposerState,
  ComposerUploads,
} from '@/features/conversation/model/composer/composer-state.js';
import type { RequestAnswer } from '@/features/conversation/model/requests/pending-request.js';
import { headRequest } from '@/features/conversation/model/requests/pending-request.js';
import { runInFlight } from '@/features/conversation/model/run-phase.js';
import type { UiSession } from '@/features/conversation/model/session.js';
import { SubmitError, type SubmitErrorProps } from '@/features/conversation/ui/SubmitError.js';
import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';
import { ComposerQueue } from '@/features/conversation/ui/queue/ComposerQueue.js';
import type { ComposerSendShortcut } from '@/features/preferences/model/index.js';
import type { SummonPort } from '@/features/launchpad/application/index.js';
import type { MentionPort } from '@/features/mention-sources/index.js';
import { type LaunchpadAsset } from '@/features/launchpad/model/index.js';
import type { WorkspaceFilesPort } from '@/features/workspaces/application/index.js';
import { NO_WORKSPACE_FILES, unreferenceableCount } from '@/features/workspaces/model/index.js';
import type { FileEntry } from '@/features/file-sources/index.js';
import { type ListedModel } from '@/platform/host/contracts/model-listings.js';
import { type ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import { cx } from '@/shared/lib/cx.js';
import type { SlashCommand } from '@/shared/lib/slash.js';
import { buildPayload, modelChoice, type ComposerPayload } from '@/shared/lib/slash.js';
import { usePublishFailureRecovery } from '@/features/conversation/ui/transcript/failure-recovery-context.js';
import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';

const NO_ROWS: readonly GuiRow[] = [];
import styles from '@/shared/ui/layout.module.css';
import type { ComposerActivity } from './ComposerSendButton.js';
import { ComposerThinking } from './ComposerThinking.js';
import { submittedSelection, useEngineThinking } from './engine-thinking.js';
import { HolderNotice, type HolderNoticeActions } from './HolderNotice.js';
import {
  annotationsFor,
  sendHeldBy,
  type ComposerAddress,
  type ComposerEngineFact,
} from './composer-address.js';
import { useComposerModelScope, type StartWithModel } from './use-composer-model-scope.js';
import {
  holderPlaceholderOf,
  type HolderGate,
} from '@/features/conversation/model/composer/holder-gate.js';

/** 提示卡正文的 id：输入区经 `aria-describedby` 指向它。全应用同一时刻只有一个输入坞。 */
const HOLDER_NOTICE_BODY = 'composer-holder-notice-body';

export interface ComposerDockProps {
  readonly activity?: ComposerActivity | undefined;
  readonly beforeComposer?: import('react').ReactNode;
  readonly thinking: { value: string | undefined; onChange: (value: string | undefined) => void };
  /** 这条会话里用户说过的话，输入框里按上下键翻（`inputHistoryOf`）。 */
  readonly retryPrompt?: string | undefined;
  readonly inputHistory?: readonly string[] | undefined;
  readonly state: ComposerState;
  readonly dispatch: (action: ComposerAction) => void;
  readonly placement: 'launchpad' | 'transcript' | 'hidden';
  readonly assets?: readonly LaunchpadAsset[] | undefined;
  readonly workspaces: readonly ListedWorkspace[];
  readonly files: readonly FileEntry[];
  readonly models: readonly ListedModel[];
  readonly currentModelId: string | null;
  readonly current: UiSession | undefined;
  /** 会话历史展示尚在恢复时禁止继续提交，避免越过持久 pending。 */
  readonly materializationPending?: boolean | undefined;
  readonly actions?: ComposerUploads<File> | undefined;
  readonly lastError: string;
  readonly submitError?: SubmitErrorProps | undefined;
  /** 插件经通用 `@` 候选提供者贡献的候选（design §23.22），原样递给 `AppComposer`。 */
  readonly mentions?: MentionPort | undefined;
  readonly summon?: SummonPort | undefined;
  /**
   * 插件贡献的斜杠命令。**原样递给 `AppComposer`，这一层不判任何东西**：
   * 撞名过滤与"拦下命令"都只许有一个落点，而那个落点在输入框里（提交那一下）。
   */
  readonly commands?: readonly SlashCommand[] | undefined;
  readonly onSend: (payload: ReturnType<typeof buildPayload>) => void;
  /** 后台服务是否在线；失败块据它禁用「重试」（U01）。缺省视为在线。 */
  readonly connected?: boolean | undefined;
  /** 本会话的转录行；失败块「重试」据它找回失败那一轮的原指令。 */
  readonly recoveryRows?: readonly GuiRow[] | undefined;
  /** 与后台服务的连接断了：发送键停用，草稿留在原处（说明在正文区顶部横幅里，这里不重复）。 */
  readonly sendOffline?: boolean | undefined;
  /**
   * 输入整块停用（任务在别处被归档或删除，U20）：给出说明那段文字的 id，读屏经它读到原因。
   * 草稿留在原处。
   */
  readonly inputLockedBy?: string | undefined;
  readonly onStop: () => void;
  readonly onAnswer: (payload: RequestAnswer) => void;
  readonly onSelectWorkspace: (workspaceId: string) => void;
  readonly onCreateWorkspace: (workspaceId: string, root?: string) => void;
  readonly onSelectModel: (profileId: string) => void;
  readonly onSaveComposerSendShortcut?: ((shortcut: ComposerSendShortcut) => void) | undefined;
  /** 插件贡献的工具条触发钮（design §23.11），原样交给输入框。 */
  readonly toolbarAddons?: import('react').ReactNode;
  /**
   * 这条会话还排着的那些话。**不给即整条不渲染**（没连上后台服务、或者还没有当前
   * 会话时就是这一档）。
   */
  readonly queue?: SessionQueuePort | undefined;
  /**
   * 用户放进这个工作区的那些文件（`uploads/`），以及"读到哪一步"。
   *
   * **不给即 `@` 里那一组连同它的提示都不出现**（还没连上后台服务、或者还没打开
   * 工作区时就是这一档），与 `summon` / `queue` 同一套待遇。
   */
  readonly workspaceFiles?: WorkspaceFilesPort | undefined;
  /** 归属插件的处境（S-APP-13a/b/c）；缺席即放行。 */
  readonly holder?:
    { readonly gate: HolderGate; readonly actions: HolderNoticeActions } | undefined;
  /** 这条会话的归属插件标识（`session.holder`）；输入框扩展据它判「这一句是不是交给我」。 */
  readonly holderId?: string | undefined;
  /** 插件贡献的框内顶部一行与框内底部一行（composer-addon 槽）。 */
  readonly addonsTop?: import('react').ReactNode;
  readonly addonsBottom?: import('react').ReactNode;
  /**
   * 另开一条会话并选中给定模型、带过输入（会话归属不转让时用）。不给即选择照旧只记在本会话。
   */
  readonly onStartWithModel?: StartWithModel | undefined;
}

/**
 * 「这一句交给谁」与各插件写下的提交附注（design §23.15 v2 修订·偏差 2）。附注按插件分开存，
 * 换作用域即清空；发送时只带交给的那个插件的那一份。
 */
function useComposerAddressState(
  scope: number,
  holder: string | undefined,
  engine: ComposerEngineFact | undefined,
  engineHeld: boolean,
) {
  const input = useRef<import('./composer-address.js').ComposerInputPort | undefined>(undefined);
  const modelMenu = useRef<((filter?: 'vision') => void) | undefined>(undefined);
  // 请求暂停发送的那几块扩展（键是扩展自己的口子，值是所属插件）；随扩展卸下而撤，不随作用域清。
  const [holds, setHolds] = useState<ReadonlyMap<object, string>>(() => new Map());
  const notes = useRef(new Map<string, Readonly<Record<string, unknown>>>());
  const lastScope = useRef(scope);
  if (lastScope.current !== scope) {
    lastScope.current = scope;
    notes.current = new Map();
    input.current = undefined;
  }
  const address = useMemo<ComposerAddress>(
    () => ({
      bindInput(port) {
        if (lastScope.current !== scope) {
          return () => undefined;
        }
        input.current = port;
        return () => {
          if (input.current === port) {
            input.current = undefined;
          }
        };
      },
      input: {
        captureInput: () =>
          lastScope.current === scope ? (input.current?.captureInput() ?? null) : null,
        applyInput: (ticket, text) =>
          lastScope.current === scope && (input.current?.applyInput(ticket, text) ?? false),
        submitInput: (ticket, text) =>
          lastScope.current === scope
            ? (input.current?.submitInput?.(ticket, text) ?? { applied: false, accepted: false })
            : { applied: false, accepted: false },
      },
      bindModelMenu(open) {
        modelMenu.current = open;
        return () => {
          if (modelMenu.current === open) {
            modelMenu.current = undefined;
          }
        };
      },
      openModelMenu(filter) {
        const open = lastScope.current === scope ? modelMenu.current : undefined;
        open?.(filter);
        return open !== undefined;
      },
      modelMenuAvailable: () => lastScope.current === scope && modelMenu.current !== undefined,
      holdSend(token, owner, held) {
        setHolds((current) => {
          if (held === (current.get(token) === owner)) {
            return current;
          }
          const next = new Map(current);
          if (held) {
            next.set(token, owner);
          } else {
            next.delete(token);
          }
          return next;
        });
      },
      ...(holder === undefined ? {} : { holder }),
      // 引擎事实由 `useComposerModelScope` 按内容定身份，这里不会每帧换新。
      ...(engine === undefined ? {} : { engine }),
      ...(engineHeld ? { engineHeld } : {}),
      annotate(owner, value) {
        if (lastScope.current !== scope) {
          return;
        }
        if (value === null) {
          notes.current.delete(owner);
        } else {
          notes.current.set(owner, value);
        }
      },
    }),
    [holder, scope, engine, engineHeld],
  );
  return { address, notes, sendHeld: sendHeldBy(holds, address) };
}

function lockOf(gate: HolderGate | undefined): 'input' | 'send' | undefined {
  if (gate === undefined || gate.kind === 'open') {
    return undefined;
  }
  return gate.kind === 'blocked' ? 'input' : 'send';
}

export function ComposerDock(props: ComposerDockProps): ReactElement | null {
  const { state, placement } = props;
  const taskModel = useTaskModelChoice(state.workspaceId, state.currentSessionId);
  const composerKey = useComposerScopeKey(state.workspaceId, state.currentSessionId);
  /*
   * `@` 的候选按输入记住：每个工作区文件都要跑一遍正则，而输入区随根组件每帧重渲，
   * 文件与产物表在绝大多数帧上都没变。
   */
  const workspaceFileRows = (props.workspaceFiles ?? NO_WORKSPACE_FILES).files;
  const files = useMemo(
    () =>
      composerFilesOf({
        workspaceFiles: workspaceFileRows,
        files: props.files,
        sessionId: state.currentSessionId,
      }),
    [workspaceFileRows, props.files, state.currentSessionId],
  );
  const unreferenceable = useMemo(
    () => unreferenceableCount(workspaceFileRows),
    [workspaceFileRows],
  );
  /*
   * **贴底那一档要把自己的高度报出去**，滚动区按它让位（理由全文在 `use-dock-height.ts`）。
   * 钩子必须无条件调用，因此排在下面那个提前返回之前——居中与不在场两档传 `false`，
   * 它们不盖任何东西。
   */
  const dockRef = useDockHeight(placement === 'transcript');
  const { thinking } = props;
  const model = props.models.find((item) => item.id === props.currentModelId);
  const choice = useComposerModelScope({
    taskModel,
    current: props.current,
    holderId: props.holderId,
    onStartWithModel: props.onStartWithModel,
  });
  const { address, notes, sendHeld } = useComposerAddressState(
    composerKey,
    props.holderId,
    choice.engine,
    choice.engineHeld,
  );
  // 组与引擎行都不读主模型的思考档位。
  const mainModelChosen = choice.selection?.kind !== 'group' && choice.selection?.kind !== 'engine';
  const thinkingError = mainModelChosen
    ? thinkingSelectionError(model?.thinking, thinking.value, model?.thinkingInvalid)
    : undefined;
  // 选中引擎行时底栏换成四档、提交带 `permission`；没选即 `undefined`，两处都照旧。
  const enginePermission = useEngineComposerPermission(composerKey, address.engine);
  // 引擎行自报思考档名时，工具条上同一个思考档位控件改用它们（U12）。
  const engineThinking = useEngineThinking(composerKey, address.engine);
  const send = (payload: ComposerPayload) => {
    const images =
      payload.imageAttachmentPaths ??
      (props.queue?.editing?.hasImageAttachments === true ? [] : undefined);
    if (props.queue?.onCommitEdit(payload.text, images) === true) {
      return;
    }
    const annotations = annotationsFor(address, notes.current);
    const modelSelection = submittedSelection(
      choice.selection,
      payload.thinkingValue,
      engineThinking,
    );
    props.onSend({
      ...withEnginePermission(payload, enginePermission),
      ...(annotations === undefined ? {} : { annotations }),
      ...(modelSelection === undefined ? {} : { modelSelection }),
      inputId: crypto.randomUUID(),
    });
    notes.current = new Map();
  };
  // 失败块的「重试」走同一条提交路径，带上此刻的模型选择与权限档（U01）。
  usePublishFailureRecovery({
    connected: props.connected !== false,
    rows: props.recoveryRows ?? NO_ROWS,
    openSettings: (section) =>
      props.dispatch({
        type: 'open-settings',
        pane: 'model',
        ...(section === undefined ? {} : { section }),
      }),
    send: async (text) => {
      await Promise.resolve(
        send(
          buildPayload({
            workspaceId: state.workspaceId,
            sandboxMode: state.sandboxMode,
            text,
            ...modelChoice(props.currentModelId),
            ...(thinking.value === undefined ? {} : { thinkingValue: thinking.value }),
          }),
        ),
      );
    },
    openModelMenu: () => address.openModelMenu?.() === true,
  });
  if (placement === 'hidden') {
    return null;
  }
  return (
    <div
      ref={dockRef}
      className={cx(styles.dock, placement === 'launchpad' ? styles.dockCenter : styles.dockBottom)}
      data-composer-dock={placement === 'launchpad' ? 'center' : 'bottom'}
    >
      <ComposerAddressScope address={address} enginePermission={enginePermission}>
        <SubmitError
          {...(props.submitError ?? { message: props.lastError })}
          onChooseImageModel={() => {
            props.submitError?.onDismiss?.();
            if (address.openModelMenu?.('vision') !== true) {
              props.dispatch({ type: 'open-settings', pane: 'model' });
            }
          }}
        />
        {props.beforeComposer}
        {props.holder === undefined ? null : (
          <HolderNotice
            gate={props.holder.gate}
            bodyId={HOLDER_NOTICE_BODY}
            actions={props.holder.actions}
          />
        )}
        {/*
         * **排在输入框正上方**：它答的是"我刚说的那几句在哪儿"，与输入框是同一件事
         * 的两半。空队列时 `ComposerQueue` 自己返回 null，这里不必再判一次。
         */}
        {props.queue === undefined ? null : <ComposerQueue {...props.queue} />}
        <ComposerToolbarProvider>
          <TaskModelQuotaScope value={choice.scope}>
            <AppComposer
              modelReady={composerModelReady(
                props.models,
                props.currentModelId,
                choice.selection,
                Boolean(props.queue?.editing),
              )}
              modelSwitch={choice.modelSwitch}
              retryPrompt={canRestoreRun(props.current) ? props.retryPrompt : undefined}
              draftKey={JSON.stringify([state.workspaceId, state.currentSessionId])}
              history={props.inputHistory}
              {...(props.inputLockedBy === undefined
                ? lockProps(props.holder?.gate, sendHeld || props.sendOffline === true)
                : { lock: 'input' as const, lockDescription: props.inputLockedBy })}
              workspaceId={state.workspaceId}
              sandboxMode={state.sandboxMode}
              placement={placement}
              // 召唤一位专家时带进来的那句开场白（目录页那条通栏 / 「试试这样问我」）。
              pendingPrompt={state.pendingPrompt}
              composerSendShortcut={state.composerSendShortcut}
              stopShortcut={state.appShortcuts.stopGeneration}
              onComposerSendShortcutChange={(shortcut) => {
                props.dispatch({ type: 'composer-send-shortcut', shortcut });
                props.onSaveComposerSendShortcut?.(shortcut);
              }}
              toolbarAddons={props.toolbarAddons}
              {...(props.assets === undefined ? {} : { assets: props.assets })}
              /*
               * **两类候选合成一张表，会话过滤只作用于产物那一半。**
               *
               * 这里从前只写 `sessionFilesOf(...)`——于是 `@` 的候选完全等于"这条会话产出
               * 过的东西"，用户放进 `uploads/` 的文件（无论是手动放的还是从回形针传的）
               * 一份都挑不到。合并规则与"为什么工作区文件不许过那道门"在
               * `workspace-files.ts` 的文件头上。
               */
              files={files}
              {...(props.workspaceFiles === undefined
                ? {}
                : {
                    workspaceFiles: {
                      status: props.workspaceFiles.status,
                      truncated: props.workspaceFiles.truncated,
                      // 上面那次 `composerFilesOf` 把这几份滤掉了，这里数的是同一批
                      // （同一个判据函数），好让提示条说得出"少了几份、为什么"。
                      unreferenceable,
                    },
                    // **传的是那个稳定的回调本身**，不是整个 port：port 每次状态更新都换身份，
                    // 而输入框那侧拿它当依赖去决定"要不要再问一次"。
                    onOpenFiles: props.workspaceFiles.onOpen,
                    onSearchFiles: props.workspaceFiles.onSearch,
                  })}
              workspaces={props.workspaces}
              dispatch={props.dispatch}
              onSend={send}
              addonsTop={props.addonsTop}
              addonsBottom={props.addonsBottom}
              busy={runInFlight(props.current?.phase)}
              steerable={props.current?.steerable === true}
              activity={props.activity}
              onStop={props.onStop}
              onSelectWorkspace={props.onSelectWorkspace}
              onCreateWorkspace={props.onCreateWorkspace}
              models={props.models}
              currentModelId={props.currentModelId}
              sendBlockedReason={
                props.materializationPending === true
                  ? '正在恢复这条会话的展示信息，完成后可继续发送。'
                  : thinkingError
              }
              thinkingValue={
                model?.thinking === undefined || model.thinking.kind === 'fixed'
                  ? undefined
                  : thinking.value
              }
              thinkingControl={
                mainModelChosen ? (
                  <ComposerThinking
                    config={model?.thinking}
                    invalid={model?.thinkingInvalid}
                    {...thinking}
                    onConfigure={() => props.dispatch({ type: 'open-settings', pane: 'model' })}
                  />
                ) : (
                  engineThinking && (
                    <ComposerThinking
                      {...engineThinking}
                      onConfigure={() => props.dispatch({ type: 'open-settings', pane: 'model' })}
                    />
                  )
                )
              }
              onSelectModel={props.onSelectModel}
              {
                /*
                 * 两条上传路一起给。**走路径那条由界面自己判有没有原生对话框**——宿主这一侧
                 * 两条都在，而"这个环境弹不弹得出系统文件框"只有页面知道（见 `pick-upload.ts`
                 * 的三级降级）。在这里按环境挑一条的话，浏览器里跑的开发服会拿到一个点下去
                 * 什么都不发生的按钮。
                 */ ...(props.actions === undefined
                  ? {}
                  : {
                      onUpload: props.actions.uploadFile,
                      onUploadPath: props.actions.uploadFilePath,
                    })
              }
              {...(() => {
                /*
                 * `exactOptionalPropertyTypes` 下可选属性不收显式 `undefined`：
                 * 没有待答请求时**不传这个键**，而不是传一个 undefined。
                 *
                 * **外部接入会话不再例外**。提问的主通道确实是原来的外部消息会话，但外部那条
                 * 会断（收件端缺回复上下文时适配器直接抛 `waiting-user`，问题根本没送出去），
                 * 而 `awaitConnectorRun` 没有超时——两条通道都关上，这一轮就永久挂着。
                 * 两条都开不会让人答两遍：`answerRequest` 只认第一次。
                 */
                const pending = headRequest(props.current?.pendingRequests ?? []);
                return pending === undefined ? {} : { pending };
              })()}
              onAnswer={props.onAnswer}
              {...(props.mentions === undefined ? {} : { mentions: props.mentions })}
              {...(props.summon === undefined ? {} : { summon: props.summon })}
              {...(props.commands === undefined ? {} : { commands: props.commands })}
            />
          </TaskModelQuotaScope>
        </ComposerToolbarProvider>
      </ComposerAddressScope>
    </div>
  );
}

/** 首次补齐工作区不换作用域；真正离开后刷新绑定，编辑器保留并按键恢复草稿。 */
function useComposerScopeKey(workspaceId: string, sessionId: string | null): number {
  const scope = useRef({ workspaceId, sessionId, key: 0 });
  const previous = scope.current;
  const changed =
    previous.sessionId !== sessionId ||
    (previous.workspaceId !== '' && previous.workspaceId !== workspaceId);
  scope.current = { workspaceId, sessionId, key: previous.key + (changed ? 1 : 0) };
  return scope.current.key;
}

/**
 * 输入区收不收：归属插件的处境优先（带提示卡与占位句）；其次是这一句交给的插件请求暂停发送
 * （恢复态，原因由它自己的扩展说出，这里只禁用发送、保留草稿）。
 */
function lockProps(gate: HolderGate | undefined, sendHeld: boolean) {
  const lock = lockOf(gate);
  if (lock === undefined || gate === undefined) {
    return sendHeld ? { lock: 'send' as const } : {};
  }
  const placeholder = holderPlaceholderOf(gate);
  return {
    lock,
    lockDescription: HOLDER_NOTICE_BODY,
    ...(placeholder === undefined ? {} : { placeholder }),
  };
}

function canRestoreRun(session: UiSession | undefined): boolean {
  return session?.phase === 'error' || session?.runOutcome === 'failed';
}
