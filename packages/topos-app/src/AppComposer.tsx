/* eslint-disable max-lines -- 输入、待答与装配状态需保持同一组件文件，后续单独拆分。 */
import { useEffect, useRef, useState } from 'react';

import type { AppAction, AppState } from './app-state.js';
import { ComposerAnswer } from './ComposerAnswer.js';
import { ComposerEditor, type ComposerEditorHandle } from './ComposerEditor.js';
import type { Mention } from './mention.js';
import { ComposerModel } from './ComposerModel.js';
import { ComposerFooter } from './ComposerFooter.js';
import { ComposerAttach } from './ComposerAttach.js';
import { ComposerPlus } from './ComposerPlus.js';
import { uploadAsMention, type UploadFile } from './attachments.js';
import type { PendingRequest, RequestAnswer } from './pending-request.js';
import { SlashPicker } from './SlashPicker.js';
import { MentionPicker } from './MentionPicker.js';
import { useMentionChoices, type MentionChoice } from './ui-mention-sources.js';
import { executeComposerCommand, useComposerCommandChoices } from './ui-composer-commands.js';
import { fileNeedle } from './file-picker.js';
import {
  handleSlashKey,
  slashAtLineStart,
  slashNeedle,
  slashPicks,
  stepActive,
  type SlashPick,
} from './slash-picker.js';
import {
  buildPayload,
  composeSlashCommands,
  modelChoice,
  slashSubmissionOf,
  type SlashCommand,
} from './slash.js';
import type { ListedModel } from './live-state.js';
import { cx } from './cx.js';
import { DEFAULT_COMPOSER_SEND_SHORTCUT, type ComposerSendShortcut } from './composer-shortcut.js';
import { ComposerSendButton as SendButton } from './ComposerSendButton.js';
import { ComposerActions } from './ComposerPluginActions.js';
import type { UiServicesFactory } from '@topos/ui-extension';
import { ComposerShortcutPicker } from './ComposerShortcutPicker.js';
import styles from './app-composer.module.css';

function OptionalShortcutPicker(props: {
  readonly shortcut: ComposerSendShortcut;
  readonly onChange: ((shortcut: ComposerSendShortcut) => void) | undefined;
}) {
  if (props.onChange === undefined) {
    return null;
  }
  return <ComposerShortcutPicker shortcut={props.shortcut} onChange={props.onChange} />;
}

/**
 * 输入框右下角那个圆钮：**在跑就是停止钮，不在跑才是发送钮**。
 *
 * 抽成一个组件是因为**待答那一摆也要它**。此前它内联在输入框那一支里，于是
 * `pending` 一到、界面切到应答面，圆钮整个从屏幕上消失——「还在等你回话」
 * 与「任务已经结束」长得一模一样，而运行其实正挂在宿主那儿。
 *
 * `aria-busy` 不是装饰：忙态此前只写在 `data-composer-send` 与一个转圈的 class 上，
 * 前者是我们自己的钩子、后者是表现层，读屏软件两个都读不出来。
 */
/**
 * **圆钮此刻是停止还是发送**：在跑 + 手上没草稿才是停止。
 *
 * 判据只许有一份：画成什么样与按下去干什么各判一次的话，迟早出现"画着发送、按下去
 * 却中断"。摆在组件外是因为它是一句纯判断，进去只会占掉那份已经顶格的圈复杂度。
 *
 * `run-phase.ts` 当年把"忙态下圆钮 = 发送"判成缺陷，两条顾虑是：圆钮从转圈变回箭头
 * 会让人以为任务做完了；按下去只会**静默**排进队列。手上有草稿时两条都不成立——
 * 屏幕上有字，而排进去这件事现在有排队条说得出口。所以这是把那条裁决**收窄到它真正
 * 管的那一档**（空输入框），不是推翻它：空着时圆钮仍然是停止钮，一字未改。
 */
function stopsRatherThanSends(busy: boolean | undefined, draft: string): boolean {
  return busy === true && draft.trim() === '';
}

/**
 * **有草稿时的停止入口。**
 *
 * 圆钮此刻是发送钮（见上），于是想停掉正在跑的那一轮就只剩「先把自己写的字全删干净」
 * 这一条路——`user-facing-copy.md` 的判据（读完知不知道下一步该做什么）在那里失效。
 * `Esc` 补上它，并写进圆钮的 `aria-keyshortcuts`：本仓在无障碍上的立场不允许一件事
 * 只有一条鼠标路径。
 *
 * **已经被别人处理掉的那一下不算**（`defaultPrevented`）：斜杠菜单与文件菜单开着时
 * `Esc` 是「关掉这个菜单」，那一下不该顺手把运行也停了。
 *
 * 摆在组件外是因为它是一句纯判断，进去只会占掉那份已经顶格的圈复杂度。
 */
function stopOnEscape(
  event: { key: string; defaultPrevented: boolean; preventDefault: () => void },
  busy: boolean,
  onStop: (() => void) | undefined,
): void {
  if (event.key !== 'Escape' || event.defaultPrevented || !busy) {
    return;
  }
  event.preventDefault();
  onStop?.();
}

export function AppComposer(props: {
  readonly uiServices?: UiServicesFactory | undefined;
  readonly sessionId?: string | null | undefined;
  workspaceId: string;
  sandboxMode: AppState['sandboxMode'];
  placement: 'launchpad' | 'transcript' | 'hidden';
  composerSendShortcut?: ComposerSendShortcut;
  onComposerSendShortcutChange?: ((shortcut: ComposerSendShortcut) => void) | undefined;
  workspaces?: readonly { id: string; name: string }[];
  dispatch: (action: AppAction) => void;
  onSend?: (payload: ReturnType<typeof buildPayload>) => void;
  onStop?: () => void;
  onSelectWorkspace?: (workspaceId: string) => void;
  onCreateWorkspace?: (workspaceId: string, root?: string) => void;
  /** 在系统文件管理器里打开某个工作区的文件夹。**不给即菜单里不摆这个入口。** */
  onRevealWorkspace?: (workspaceId: string) => void;
  models?: readonly ListedModel[];
  currentModelId?: string | null;
  onSelectModel?: (profileId: string) => void;
  /**
   * 把一份文件交给宿主，落进工作区的 `uploads/`。
   *
   * **不给即不摆按钮**：摆了就是邀请一次不会发生的交互。上传成功后插一个 `file` chip，
   * 模型据此拿到**精确路径**——「我刚上传了一张图」这种说法它无从下手。
   */
  onUpload?: UploadFile;
  busy?: boolean;
  pending?: PendingRequest;
  onAnswer?: (payload: RequestAnswer) => void;
  /**
   * 别的页面选中、等着插进来的那一份技能标识。**空串即没有。**
   *
   * 走的就是 `+` 号那一档用的同一条路（`placeMention`），不另造一条——另造一条的
   * 后果是两处插芯片的行为慢慢分叉，而分叉不会有任何东西报错。
   */
  pendingReference?: import('./mention.js').Mention | undefined;
  /**
   * 召唤时带进来的那句开场白。**空串即没有。**
   *
   * 与 `pendingReference` 是两个入口而不是一个：那一个插 mention 节点，这一个填裸文本。
   * 复用那一条的结果是开场白变成一枚指向不存在技能的芯片，而不报错。
   */
  pendingPrompt?: string;
  /**
   * 插件贡献的斜杠命令。**不给即一条都没有**，`/` 里那一分区整个不出现。
   *
   * 它是这个包里**唯一**认得命令的地方：命令要在发出去之前被拦下（既不进模型历史，
   * 也不写会话日志），而拦截只发生在提交那一下。转录里那些**历史**消息一律不查这张
   * 表——同一条历史在装 / 不装某插件时必须长得一样（见 `slash.ts` 的 `HISTORY_COMMANDS`）。
   *
   * 与技能撞名的那些在这里被 `composeSlashCommands` 挡掉：技能是用户自己装的，
   * 优先级更高。
   */
  reservedCommandNames?: readonly string[] | undefined;
  commands?: readonly SlashCommand[];
}) {
  const composerSendShortcut = props.composerSendShortcut ?? DEFAULT_COMPOSER_SEND_SHORTCUT;
  const workspaces = props.workspaces ?? [];
  const formRef = useRef<HTMLFormElement>(null);
  const editorRef = useRef<ComposerEditorHandle>(null);
  const [draft, setDraft] = useState('');
  const [localError, setLocalError] = useState<string>();
  const stopsInsteadOfSends = stopsRatherThanSends(props.busy, draft);
  const [plusOpen, setPlusOpen] = useState(false);
  const [slashActive, setSlashActive] = useState(0);
  const [fileActive, setFileActive] = useState(0);
  const needle = slashNeedle(draft);
  const listing = needle !== undefined;
  const extensionCommands = useComposerCommandChoices(
    '',
    props.workspaceId,
    props.sessionId,
    props.uiServices,
    listing,
  );
  const atNeedle = fileNeedle(draft);
  const atListing = atNeedle !== undefined;
  const files = useMentionChoices(atNeedle, props.workspaceId, props.sessionId, props.uiServices);
  useEffect(() => {
    setSlashActive(0);
  }, [needle]);
  useEffect(() => {
    setFileActive(0);
  }, [atNeedle]);
  const dispatchRef = useRef(props.dispatch);
  dispatchRef.current = props.dispatch;
  const pendingReference = props.pendingReference;
  /*
   * **要等编辑器真的挂上。** 它是 `immediatelyRender: false` 的，第一次渲染时
   * `editorRef.current` 还是 `null`——不等的话这一枚芯片静静地落空，而用户看到的是
   * "点了『开发插件』，输入框里什么都没有"。
   */
  const [editorReady, setEditorReady] = useState(false);
  useEffect(() => {
    if (pendingReference === undefined || !editorReady) {
      return;
    }
    /*
     * **推到微任务里再插。** 编辑器的 `setContent` 内部走 `flushSync`，而在
     * effect 里直接调它会撞上 React 的「已经在渲染中」警告。往后挪一拍不改变行为，
     * 只是让它落在渲染之外——用户视角上仍是同一帧。
     */
    queueMicrotask(() => {
      editorRef.current?.insertMention(pendingReference);
      dispatchRef.current({ type: 'compose-reference', reference: undefined });
    });
  }, [pendingReference, editorReady]);
  /*
   * 接住召唤开场白、提交失败原文或队列撤回项。与上面同理：等编辑器真的
   * 挂上（`immediatelyRender: false`）、推到微任务里再填（`setContent` 内部走
   * `flushSync`）、消费掉立刻回报空串（不清的话每次重渲染都再填一遍）。
   *
   * **草稿不在这里另写一遍。** 真正提交出去的是 `draft`（表单里那格 hidden input 与
   * `buildPayload` 读的都是它），而它由编辑器自己的 `onUpdate` 回灌——`setText` 一落
   * 就走那条路。手动再 `setDraft(pendingPrompt)` 一次是**实测出来的死代码**（删掉它
   * 一条用例都不红），而且它在编辑器已经卸载、`setText` 没落地的那一拍会让草稿与屏幕
   * 上的字分家。守住这件事的是那条断言 hidden input 值的用例，不是这一行。
   */
  const pendingPrompt = props.pendingPrompt ?? '';
  useEffect(() => {
    if (pendingPrompt === '' || !editorReady) {
      return;
    }
    queueMicrotask(() => {
      editorRef.current?.setText(pendingPrompt);
      dispatchRef.current({ type: 'compose-prompt', text: '' });
    });
  }, [pendingPrompt, editorReady]);
  /**
   * 粘贴 / 拖进来的文件：上传，成了就插一枚 `file` 芯片。
   *
   * **与回形针那个按钮走同一条 `uploadAsMention`**——粘贴不是第四种附件来源，它就是
   * "用户给了一份文件"。逐个上传、逐个插芯片，某一份失败不拖累其余的（`ComposerAttach`
   * 里那条同样的理由）。
   *
   * 没有上传能力（`onUpload` 没给）时**根本不往下传这个回调**，于是编辑器那边不拦粘贴
   * ——拦下来却没处可上传，用户会以为粘上了。
   */
  const takePastedFiles = (files: readonly File[]): void => {
    const upload = props.onUpload;
    if (upload === undefined) {
      return;
    }
    void (async () => {
      for (const file of files) {
        const mention = await uploadAsMention(file, upload);
        if (mention !== undefined) {
          placeMention(mention);
        }
      }
    })();
  };
  const placeMention = (mention: Mention) => {
    const editor = editorRef.current;
    if (editor === null) {
      return;
    }
    editor.insertMention(mention);
    setDraft(editor.serialized());
    setPlusOpen(false);
  };
  const pickSlash = (item: SlashPick) => {
    if (item.kind === 'command') {
      editorRef.current?.setText(`/${item.id} `);
      return;
    }
    if (item.extension === undefined) {
      return;
    }
    const editor = editorRef.current;
    const before = editor?.serialized();
    setLocalError('');
    void executeComposerCommand(item.extension, props.uiServices)
      .then(() => {
        if (editor !== null && editorRef.current === editor && editor.serialized() === before) {
          editor.dropTrigger();
          setDraft(editor.serialized());
        }
      })
      .catch((error: unknown) =>
        setLocalError(error instanceof Error ? error.message : String(error)),
      );
  };
  if (props.placement === 'hidden') {
    return null;
  }
  if (props.pending !== undefined) {
    return answering(
      { ...props, placement: props.placement, composerSendShortcut },
      workspaces,
      props.pending,
    );
  }
  const commands = composeSlashCommands(props.commands ?? [], [
    ...(props.reservedCommandNames ?? []),
    ...extensionCommands.map((choice) => choice.command.id),
  ]);
  const picks =
    needle === undefined
      ? []
      : slashPicks({
          commands: slashAtLineStart(draft) ? commands : [],
          extensions: extensionCommands,
          needle,
        });
  const pickFile = (file: MentionChoice) => {
    placeMention({ kind: file.kind, id: file.id, label: file.label });
  };
  const handleFileKey = (event: KeyboardEvent): boolean => {
    if (!atListing) {
      return false;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setFileActive(stepActive(fileActive, files.length, event.key === 'ArrowDown' ? 1 : -1));
      return true;
    }
    if (event.key !== 'Enter' || event.shiftKey) {
      return false;
    }
    const file = files[fileActive];
    if (file === undefined) {
      return false;
    }
    event.preventDefault();
    pickFile(file);
    return true;
  };
  return (
    <div
      className={cx(
        styles.stack,
        props.placement === 'launchpad' ? styles.launchpad : styles.transcript,
      )}
    >
      {localError === undefined ? null : (
        <div role="alert" data-composer-extension-error="">
          {localError}
        </div>
      )}
      <form
        ref={formRef}
        className={styles.form}
        // 有草稿时圆钮是发送钮，`Esc` 是这时唯一的停止入口（见 `stopOnEscape`）。
        onKeyDown={(event) => {
          stopOnEscape(event, props.busy === true, props.onStop);
        }}
        data-composer="true"
        data-glass-overflow="visible"
        onSubmit={(event) => {
          event.preventDefault();
          /*
           * **在跑的时候，手上有草稿就发出去**（那一句进队列），空着才是中断。
           *
           * `run-phase.ts` 当年把"忙态下圆钮 = 发送"判成缺陷，两条顾虑是：圆钮从
           * 转圈变回箭头会让人以为任务做完了；按下去只会**静默**排进队列。手上有
           * 草稿时两条都不成立——屏幕上有字，而排进去这件事现在有排队条说得出口。
           * 所以这是把那条裁决收窄到它真正管的那一档（空输入框），不是推翻它。
           */
          if (stopsInsteadOfSends) {
            props.onStop?.();
            return;
          }
          const form = event.currentTarget;
          const fromEditor = editorRef.current?.serialized() ?? '';
          const fromForm = String(new FormData(form).get('text') ?? '');
          const text = fromEditor.trim() === '' ? fromForm : fromEditor;
          if (text.trim() === '') {
            return;
          }
          /*
           * **命令在这一句里被拦下。** 这是全包唯一的落点，理由见 `commands` 那一栏。
           *
           * 认不出来的斜杠输入照原样往下走——静默吞掉一句刚敲完的话是这里最坏的
           * 处置（`repl/commands.ts` 那条铁律的第二半）。
           */
          const submission = slashSubmissionOf(text, commands);
          if (submission.on === 'insert') {
            /*
             * **填进去就完了：不发送、不清空。** 草稿不在这里另写一遍——`setText`
             * 走编辑器自己的 `onUpdate` 回灌 `draft`（与 `pendingPrompt` 那条同一条
             * 实测结论）。
             */
            editorRef.current?.setText(submission.text);
            return;
          }
          props.onSend?.(
            buildPayload({
              workspaceId: props.workspaceId,
              sandboxMode: props.sandboxMode,
              text: submission.text,
              ...modelChoice(props.currentModelId),
            }),
          );
          editorRef.current?.clear();
          setDraft('');
        }}
      >
        <div data-glass-layer="content">
          <div className={styles.body}>
            {atListing ? (
              <MentionPicker
                items={files}
                active={fileActive}
                onHover={setFileActive}
                onPick={pickFile}
              />
            ) : null}
            {listing ? (
              <SlashPicker
                services={props.uiServices}
                items={picks}
                active={slashActive}
                onHover={setSlashActive}
                onPick={pickSlash}
              />
            ) : null}
            <div className={styles.field}>
              <ComposerEditor
                ref={editorRef}
                text={draft}
                onChange={setDraft}
                onReady={() => {
                  setEditorReady(true);
                }}
                {...(props.onUpload === undefined ? {} : { onFiles: takePastedFiles })}
                submitOnEnter={!listing && !atListing && !plusOpen}
                sendShortcut={composerSendShortcut}
                onKey={(event) =>
                  handleFileKey(event) ||
                  handleSlashKey(event, listing, picks, slashActive, setSlashActive, pickSlash)
                }
                onSubmit={() => {
                  formRef.current?.requestSubmit();
                }}
              />
            </div>
            <div className={styles.toolbar}>
              <div className={styles.toolbarLeft} data-composer-tools="left">
                {props.onUpload === undefined ? null : (
                  <ComposerAttach
                    upload={props.onUpload}
                    onAttached={(mention) => {
                      placeMention(mention);
                    }}
                  />
                )}
                <ComposerPlus
                  workspaceId={props.workspaceId}
                  sessionId={props.sessionId}
                  uiServices={props.uiServices}
                  onOpenChange={setPlusOpen}
                />
                {/*
                 * **紧挨着「+」**：那个按钮是"去召唤"，这枚芯片是"现在带着谁"，
                 * 一件事的两半。此前它自成一行夹在工具条与页脚之间，用户要在两处
                 * 各看一眼才知道这次运行是怎么配的。
                 *
                 * 仍然**不进 `[data-composer-footer]`**：那一排两格是常驻的
                 * （工作区、权限），而召唤只有一态才出现，混进去会让格数随会话变，
                 * 而 `composer-team-removed.test.tsx` 把「恰好两格」钉成了规格。
                 * 那条理由否掉的是页脚，不是工具条。
                 *
                 * 没召唤时什么都不渲染（`SummonChip` 自己早返回），工具条不留空档。
                 */}
                <ComposerActions
                  workspaceId={props.workspaceId}
                  sessionId={props.sessionId}
                  placement={props.placement}
                  uiServices={props.uiServices}
                  seat="selection"
                />
              </div>
              <div className={styles.toolbarRight}>
                <ComposerActions
                  workspaceId={props.workspaceId}
                  sessionId={props.sessionId}
                  placement={props.placement}
                  uiServices={props.uiServices}
                />
                <ComposerModel
                  models={props.models ?? []}
                  currentModelId={props.currentModelId ?? null}
                  onSelect={(profileId) => {
                    props.onSelectModel?.(profileId);
                  }}
                  onConfigure={() => {
                    props.dispatch({ type: 'open-settings' });
                  }}
                />
                <SendButton
                  /*
                   * **有草稿就画成发送钮**，与上面 `onSubmit` 那条判据同一个。
                   * 两处若各判一次，迟早出现"画着发送、按下去却中断"。
                   */
                  busy={stopsInsteadOfSends}
                  sendShortcut={composerSendShortcut}
                  onStop={() => {
                    props.onStop?.();
                  }}
                  onSend={() => {
                    formRef.current?.requestSubmit();
                  }}
                />
                <OptionalShortcutPicker
                  shortcut={composerSendShortcut}
                  onChange={props.onComposerSendShortcutChange}
                />
              </div>
            </div>
          </div>
          <ComposerFooter
            workspaceId={props.workspaceId}
            workspaces={workspaces}
            sandboxMode={props.sandboxMode}
            dispatch={props.dispatch}
            onSelectWorkspace={props.onSelectWorkspace}
            onCreateWorkspace={props.onCreateWorkspace}
            onRevealWorkspace={props.onRevealWorkspace}
          />
        </div>
      </form>
    </div>
  );
}

function AnsweringComposer(props: {
  workspaceId: string;
  sandboxMode: AppState['sandboxMode'];
  placement: 'launchpad' | 'transcript';
  workspaces: readonly { id: string; name: string }[];
  dispatch: (action: AppAction) => void;
  models: readonly ListedModel[];
  currentModelId: string | null;
  composerSendShortcut: ComposerSendShortcut;
  pending: PendingRequest;
  /**
   * 这一轮还在跑吗。**待答时它就是 `true`**——`needs-input` 的语义是
   * "还在跑、但在等你"，运行仍挂在宿主那儿。
   */
  busy: boolean;
  onStop: () => void;
  onAnswer?: (payload: RequestAnswer) => void;
  onSelectWorkspace?: (workspaceId: string) => void;
  onCreateWorkspace?: (workspaceId: string, root?: string) => void;
  /** 在系统文件管理器里打开某个工作区的文件夹。**不给即菜单里不摆这个入口。** */
  onRevealWorkspace?: (workspaceId: string) => void;
  onSelectModel?: (profileId: string) => void;
}) {
  return (
    <div
      className={cx(
        styles.stack,
        props.placement === 'launchpad' ? styles.launchpad : styles.transcript,
      )}
    >
      <form
        className={styles.form}
        data-composer="true"
        data-glass-overflow="visible"
        onSubmit={(event) => {
          event.preventDefault();
        }}
      >
        <div data-glass-layer="content">
          <div className={styles.body}>
            <div className={styles.field}>
              <ComposerAnswer
                pending={props.pending}
                sendShortcut={props.composerSendShortcut}
                onAnswer={(payload) => {
                  props.onAnswer?.(payload);
                }}
              />
            </div>
            <div className={styles.toolbar}>
              <div className={styles.toolbarLeft} />
              <div className={styles.toolbarRight}>
                <ComposerModel
                  models={props.models}
                  currentModelId={props.currentModelId}
                  onSelect={(profileId) => {
                    props.onSelectModel?.(profileId);
                  }}
                  onConfigure={() => {
                    props.dispatch({ type: 'open-settings' });
                  }}
                />
                {/*
                 * **不在跑就不摆**：这一摆没有编辑器，圆钮既没得停也没得发，
                 * 摆一个点了没反应的钮比不摆更糟。在跑时它是唯一的逃生口——
                 * 那次运行真的还挂着，只有中断收得了场。
                 */}
                {props.busy ? (
                  <SendButton busy onStop={props.onStop} onSend={() => undefined} />
                ) : null}
              </div>
            </div>
          </div>
          <ComposerFooter
            workspaceId={props.workspaceId}
            workspaces={props.workspaces}
            sandboxMode={props.sandboxMode}
            dispatch={props.dispatch}
            onSelectWorkspace={props.onSelectWorkspace}
            onCreateWorkspace={props.onCreateWorkspace}
            onRevealWorkspace={props.onRevealWorkspace}
          />
        </div>
      </form>
    </div>
  );
}

/**
 * 待答那一支。
 *
 * 抽出来是因为它整支都是**转发**：四个可选回调各带一个"没给就不传这个键"的展开
 * （`exactOptionalPropertyTypes` 下不能传显式 `undefined`），而每一个都给外层
 * `AppComposer` 加一分圈复杂度——加满之后它撞上了上限，而这些分支与输入框本身
 * 的逻辑毫无关系。
 */
function answering(
  props: {
    workspaceId: string;
    sandboxMode: AppState['sandboxMode'];
    /** `hidden` 在调用点之前已经早返回，所以这里只剩两种。 */
    placement: 'launchpad' | 'transcript';
    dispatch: (action: AppAction) => void;
    composerSendShortcut: ComposerSendShortcut;
    models?: readonly ListedModel[];
    currentModelId?: string | null;
    busy?: boolean;
    onStop?: () => void;
    onAnswer?: (payload: RequestAnswer) => void;
    onSelectWorkspace?: (workspaceId: string) => void;
    onCreateWorkspace?: (workspaceId: string, root?: string) => void;
    onRevealWorkspace?: (workspaceId: string) => void;
    onSelectModel?: (profileId: string) => void;
  },
  workspaces: readonly { id: string; name: string }[],
  pending: PendingRequest,
) {
  return (
    <AnsweringComposer
      workspaceId={props.workspaceId}
      sandboxMode={props.sandboxMode}
      placement={props.placement}
      workspaces={workspaces}
      dispatch={props.dispatch}
      models={props.models ?? []}
      currentModelId={props.currentModelId ?? null}
      composerSendShortcut={props.composerSendShortcut}
      pending={pending}
      busy={props.busy === true}
      onStop={() => {
        props.onStop?.();
      }}
      {...(props.onAnswer === undefined ? {} : { onAnswer: props.onAnswer })}
      {...(props.onSelectWorkspace === undefined
        ? {}
        : { onSelectWorkspace: props.onSelectWorkspace })}
      {...(props.onCreateWorkspace === undefined
        ? {}
        : { onCreateWorkspace: props.onCreateWorkspace })}
      {...(props.onRevealWorkspace === undefined
        ? {}
        : { onRevealWorkspace: props.onRevealWorkspace })}
      {...(props.onSelectModel === undefined ? {} : { onSelectModel: props.onSelectModel })}
    />
  );
}
