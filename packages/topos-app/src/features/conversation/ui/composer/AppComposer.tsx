import { ComposerSurface, ComposerToolbar } from '@topos/ui/composer.js';
import { usePromptRecommendation } from './use-prompt-recommendation.js';
import { useComposerInputPort } from './use-composer-input-port.js';
import { ModelRequiredNotice } from './ModelRequiredNotice.js';
import {
  ComposerToolbarSlot,
  ComposerActionSlot,
  ComposerReplacementSlot,
  useComposerToolbar,
} from './composer-toolbar-context.js';
import { useSessionIdentity } from '../session-presentation-context.js';
import {
  composerModelGate,
  composerSendUnavailable,
  composerSendRefusal,
} from './composer-model-readiness.js';
import { useContentActions } from './use-content-actions.js';
import { ComposerWorkspace } from './ComposerWorkspace.js';
import { useComposerDraft } from './use-composer-draft.js';
import { cursorChangesRender, draftChangesRender } from './composer-render-gate.js';
import { useWindowDraft } from '@/shared/ui/use-window-draft.js';
import { ComposerBeam } from '@/features/conversation/ui/composer/ComposerBeam.js';
import { canRestoreFailedPrompt, RestoreFailedPrompt } from './RestoreFailedPrompt.js';
import { AttachmentUploadStatus } from './AttachmentUploadStatus.js';
import { useAttachmentUploads } from './use-attachment-uploads.js';
import { FailedUploads, SendOrWait, useUploadSendGate } from './ComposerUploadGate.js';
import { useComposerDrop } from './use-composer-drop.js';
import { ComposerDropOverlay, FolderRefusal } from './ComposerDrop.js';
import {
  ComposerRequest,
  useRequestInteraction,
} from '@/features/conversation/ui/requests/RequestInteractionProvider.js';
/* eslint-disable max-lines -- 输入、待答与装配状态需保持同一组件文件，后续单独拆分。 */
import { EXPERT_PACKAGE_SUMMON_PROVIDER } from '@topos/core/protocol';
import { DEFAULT_APP_SHORTCUTS, shortcutMatches } from '@/features/preferences/model/index.js';
import { Alert } from 'antd';
import { DocumentOverlay } from '@topos/ui/shared/ui/DocumentOverlay.js';
import { useCallback, useEffect, useRef, useState } from 'react';

import {
  appendAttachments,
  imageAttachmentPaths,
  splitDraftAttachments,
} from '@/features/conversation/model/attachments/attachment-text.js';
import { AttachmentCards } from '@/features/conversation/ui/attachments/AttachmentCards.js';
import { uploadAsMention } from '@/features/conversation/application/composer/attachment-upload.js';
import {
  type UploadFile,
  type UploadFilePath,
} from '@/features/conversation/model/composer/attachments.js';
import type {
  ComposerAction,
  ComposerState,
} from '@/features/conversation/model/composer/composer-state.js';
import { type RequestAnswer } from '@/features/conversation/model/requests/pending-request.js';
import { ComposerAttach } from '@/features/conversation/ui/composer/ComposerAttach.js';
import { dormantFooterOf } from './DormantMentionNotes.js';
import { useComposerAddress } from './composer-address.js';
import { composerRouting } from './composer-engine.js';
import { draftTaker, modelChooser } from './composer-model-choice.js';
import type { ComposerModelSwitch } from './use-composer-model-scope.js';
import type { ModelSelection } from '@topos/ui/features/models/model/model-selection.js';
import { useTaskModelScope } from '@/features/models/application/index.js';
import {
  ComposerEditor,
  type ComposerEditorHandle,
} from '@/features/conversation/ui/composer/ComposerEditor.js';
import { ComposerFooter } from '@/features/conversation/ui/composer/ComposerFooter.js';
import { ComposerPlus } from '@/features/conversation/ui/composer/ComposerPlus.js';
import {
  ComposerSendButton as SendButton,
  type ComposerActivity,
} from '@/features/conversation/ui/composer/ComposerSendButton.js';
import { SlashPicker } from '@/features/conversation/ui/composer/SlashPicker.js';
import { ComposerDeliveryMenu } from '@/features/conversation/ui/composer/ComposerDeliveryMenu.js';
import {
  deliveryField,
  deliveryOfKey,
  type ComposerDelivery,
} from '@/features/conversation/model/composer/composer-delivery.js';
import styles from '@/features/conversation/ui/composer/app-composer.module.css';
import { useComposerToolbarFit } from '@/features/conversation/ui/composer/use-composer-toolbar-fit.js';
import { ComposerAnswer } from '@/features/conversation/ui/requests/ComposerAnswer.js';
import { ComposerModel } from '@/features/models/index.js';
import {
  DEFAULT_COMPOSER_SEND_SHORTCUT,
  type ComposerSendShortcut,
} from '@/features/preferences/model/index.js';
import type { SummonPort } from '@/features/launchpad/application/index.js';
import { SummonChip, handleSlashKey } from '@/features/launchpad/index.js';
import {
  listedExperts,
  slashAtLineStart,
  slashEffectOf,
  slashNeedle,
  slashPicks,
  type LaunchpadAsset,
  type SlashPick,
} from '@/features/launchpad/model/index.js';
import {
  matchingMentions,
  mentionHintOf,
  type MentionCandidate,
  type MentionPort,
  type MentionSection,
} from '@/features/mention-sources/index.js';
import { FilePicker, type WorkspaceFilesHint } from '@/features/workspaces/index.js';
import { type ListedModel } from '@/platform/host/contracts/model-listings.js';
import { type PendingRequest } from '@/platform/host/contracts/pending-request.js';
import { cx } from '@/shared/lib/cx.js';
import { fileNeedle, matchingFiles, type ComposerFile } from '@/shared/lib/file-picker.js';
import type { Mention } from '@/shared/lib/mention.js';
import {
  buildPayload,
  composeSlashCommands,
  modelChoice,
  slashSubmissionOf,
  type SlashCommand,
} from '@/shared/lib/slash.js';

/**
 * 一次**没传上的**上传，摆在输入框正上方。
 *
 * 为什么非摆不可：什么都不说的话，用户看到的是"选了文件、没有芯片、没有报错"
 * ——他会再点一次，然后再一次。
 *
 * 宿主拒绝时给出的原因（文件无法读取、落点撞车、分块中断等）在这里展示。
 * 消息原样透传，不在这里改写：那句话是宿主专门写给用户的，
 * 换成一句通用话等于把唯一有用的部分删掉（`SkillInstaller` 同一条裁决）。
 *
 * **不随下一次成功自动收走**：前一份失败后再传成功，那条警告仍然挂着，
 * 因为前一份确实没传上。用户读完可自行关闭。
 *
 * **可关掉**：读完了就该能收走，否则它一直挡在输入框上方。
 */
function AttachRefusal(props: { readonly message: string; readonly onDismiss: () => void }) {
  if (props.message === '') {
    return null;
  }
  return (
    <Alert
      type="warning"
      showIcon
      closable
      data-attach-refused={props.message}
      title={props.message}
      data-selectable
      onClose={props.onDismiss}
    />
  );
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
 * 输入框里按下回车时记下这一次的发送方式（U08）：带 `⌥` 即排队。只记不拦——发不发仍由
 * 编辑器的发送键判据决定，所以永远交回 `false`。
 */
function noteDeliveryKey(
  event: KeyboardEvent,
  steerable: boolean,
  delivery: { current: ComposerDelivery | undefined },
): boolean {
  if (event.key === 'Enter') {
    delivery.current = deliveryOfKey(steerable, event.altKey);
  }
  return false;
}

/** 提交时取走这一次定下的方式（没定即默认那一种），并清掉以免带到下一次。 */
function takeDelivery(
  delivery: { current: ComposerDelivery | undefined },
  steerable: boolean,
): ComposerDelivery {
  const taken = delivery.current ?? deliveryOfKey(steerable, false);
  delivery.current = undefined;
  return taken;
}

/** 发送方式菜单只在运行中、有草稿且没收起输入时出现。 */
function offersDelivery(busy: boolean | undefined, stops: boolean, locked: boolean): boolean {
  return busy === true && !stops && !locked;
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
 * **输入法组字中的那一下也不算**：拼音候选开着时 `Esc` 是「取消候选」，编辑器不拦它，
 * 事件照样冒泡到这里。WebKit 在组字中报 `keyCode 229`，部分时序下 `isComposing` 为假，
 * 所以两样都认（与全局快捷键层 `use-app-shortcuts.ts` 同一条排除）。
 *
 * 摆在组件外是因为它是一句纯判断，进去只会占掉那份已经顶格的圈复杂度。
 */
function stopOnShortcut(
  event: Pick<
    KeyboardEvent,
    | 'key'
    | 'code'
    | 'ctrlKey'
    | 'metaKey'
    | 'altKey'
    | 'shiftKey'
    | 'defaultPrevented'
    | 'preventDefault'
  > & { readonly nativeEvent: Pick<KeyboardEvent, 'isComposing' | 'keyCode'> },
  busy: boolean,
  binding: string,
  onStop: (() => void) | undefined,
): void {
  if (
    event.defaultPrevented ||
    event.nativeEvent.isComposing ||
    event.nativeEvent.keyCode === 229 ||
    !busy ||
    !shortcutMatches(binding, {
      ...event,
      code: event.code || event.key,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      altKey: event.altKey,
      shiftKey: event.shiftKey,
    })
  ) {
    return;
  }
  event.preventDefault();
  onStop?.();
}

/**
 * 选择器打开的那一下去问一次工作区文件。
 *
 * 与 `stopOnShortcut` 同一个理由摆在组件外：它是一句纯判断，进去只会占掉那份已经顶格的
 * 圈复杂度。
 */
function askForWorkspaceFiles(atListing: boolean, onOpen: (() => void) | undefined): void {
  if (atListing) {
    onOpen?.();
  }
}

/** `exactOptionalPropertyTypes` 下可选属性不收显式 `undefined`：没有就**不传这个键**。 */
function workspaceFilesProps(hint: WorkspaceFilesHint | undefined): {
  workspaceFiles?: WorkspaceFilesHint;
} {
  return hint === undefined ? {} : { workspaceFiles: hint };
}

/** `exactOptionalPropertyTypes` 下不把缺席的无障碍名称显式传成 `undefined`。 */
function composerAriaLabelProps(label: string | undefined): { ariaLabel?: string } {
  return label === undefined ? {} : { ariaLabel: label };
}

/** 插件贡献的 `@` 候选，按整张表的序号排成一条线（键盘上下走的就是它）。 */
function flatMentions(sections: readonly MentionSection[]): readonly MentionCandidate[] {
  return sections.flatMap((section) => section.candidates);
}

function pickerMentionOf(
  mentions: readonly MentionCandidate[],
  files: readonly ComposerFile[],
  active: number,
): Mention | undefined {
  const candidate = mentions[active];
  if (candidate !== undefined) {
    return { kind: 'expert', id: candidate.id, label: candidate.label };
  }
  const file = files[active - mentions.length];
  return file === undefined ? undefined : { kind: 'file', id: file.id, label: file.name };
}

/** 占位句：有候选的来源声明了提示词时把它嵌进去（「@ 引用<提示>或文件」）。 */
function composerPlaceholder(hint: string | undefined): string {
  return hint === undefined
    ? '输入任务描述；@ 引用文件，/ 调用命令'
    : `输入任务描述；@ 引用${hint}或文件，/ 调用命令`;
}

function SendRefusal({ message }: { message: string | undefined }) {
  return message === undefined ? null : <Alert type="warning" showIcon title={message} />;
}

function sendDisabled(
  stops: boolean,
  reason: string | undefined,
  uploading: boolean,
  locked = false,
): boolean {
  return !stops && (locked || reason !== undefined || uploading);
}

/** 输入区整块收起（归属插件缺席）：`inert` 让它不可聚焦、不可输入，草稿留在原处。 */
function lockAttributes(lock: 'input' | 'send' | undefined) {
  if (lock === undefined) {
    return {};
  }
  return lock === 'input'
    ? { inert: true, 'aria-disabled': true, 'data-composer-lock': lock }
    : { 'data-composer-lock': lock };
}

function lockDescribedBy(lock: 'input' | 'send' | undefined, description: string | undefined) {
  return lock === undefined || description === undefined ? {} : { 'aria-describedby': description };
}

function OptionalSummonChip(props: { summon: SummonPort | undefined }) {
  if (props.summon === undefined) {
    return null;
  }
  return <SummonChip summon={props.summon} />;
}

/** Esc 关闭的候选只在光标前内容改变后重新打开。 */
function activeFileNeedle(cursorText: string, dismissedAt: string | undefined) {
  return cursorText === dismissedAt ? undefined : fileNeedle(cursorText);
}

/** 固定身份已由顶栏说明，运行上下文控件不重复呈现。 */
function TaskContextOnly({ children }: { children: import('react').ReactNode }) {
  return useSessionIdentity() ? null : <>{children}</>;
}

function identityPlaceholder(
  identity: ReturnType<typeof useSessionIdentity>,
  history: readonly string[] | undefined,
) {
  if (!identity) {
    return undefined;
  }
  return (history?.length ?? 0) === 0 ? `你好，${identity.name}！` : '继续聊一聊…';
}

export function AppComposer(props: {
  /** 这条会话里用户说过的话；原样交给编辑器，上下键翻（`composer-history.ts`）。 */
  history?: readonly string[] | undefined;
  retryPrompt?: string | undefined;
  thinkingControl?: import('react').ReactNode;
  thinkingValue?: string | undefined;
  sendBlockedReason?: string | undefined;
  modelReady?: boolean | undefined;
  /** 模型选择要不要另开会话、以及怎么开（输入坞给出）；不给即选择只记在本会话。 */
  modelSwitch?: ComposerModelSwitch | undefined;
  draftKey?: string;
  workspaceId: string;
  sandboxMode: ComposerState['sandboxMode'];
  placement: 'launchpad' | 'transcript' | 'hidden';
  composerSendShortcut?: ComposerSendShortcut;
  stopShortcut?: string;
  onComposerSendShortcutChange?: ((shortcut: ComposerSendShortcut) => void) | undefined;
  /**
   * 插件贡献的工具条触发钮（`composer-addon` 槽、`popover` 布局，design §23.11）。
   * 由组合根按插件目录装配；输入框只负责把它们放在模型选择之前，不认识它们是什么。
   */
  toolbarAddons?: import('react').ReactNode;
  assets?: readonly LaunchpadAsset[];
  workspaces?: readonly { id: string; name: string }[];
  /**
   * `@` 的候选，**两类合成的一张表**（`workspace-files.ts` 的 `composerFilesOf`）：
   * 用户放进工作区的文件在前，本会话产物在后。这一层不再自己算——算两遍必然漂移。
   */
  files?: readonly ComposerFile[];
  /**
   * 工作区那一组的处境：还在读 / 读不出来 / 没列全。**不给即那条提示不摆**
   * （宿主没接这条能力时就是这一档）。
   */
  workspaceFiles?: WorkspaceFilesHint | undefined;
  /**
   * `@` 选择器被打开的那一下。**每一次都该重新问一遍宿主**：用户是在文件管理器里
   * 放的文件，应用这一侧没有任何事件会知道，缓存等于把缺陷保留一半
   * （理由全文在 `use-workspace-files.ts`）。
   */
  onOpenFiles?: () => void;
  /** `@` 的针变了（含刚打开时的空针）：去整个工作区检索，结果经 `files` 回来。 */
  onSearchFiles?: (query: string) => void;
  dispatch: (action: ComposerAction) => void;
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
  onUpload?: UploadFile<File>;
  /**
   * 把一条**本机路径**交给宿主，由它自己去读（桌面端那条）。
   *
   * 与 `onUpload` 并存而不是替掉它：粘贴与拖放拿到的本来就是 `File`，说不出自己在
   * 盘上的位置，那两条只能走内容。**不给即这个环境只有内容那条**。
   */
  onUploadPath?: UploadFilePath;
  busy?: boolean;
  /** 这一轮收插话（U08）：运行中送出的这一句默认并入本轮；不收即默认排队。 */
  steerable?: boolean;
  activity?: ComposerActivity | undefined;
  pending?: PendingRequest;
  onAnswer?: (payload: RequestAnswer) => void;
  /**
   * 插件经通用候选来源贡献给 `@` 或 `/` 的候选（design §23.22）。不给即没有对应分区；
   * 列表每次打开时 `refresh` 一次（插件那一侧的名单会在会话中途变）。
   */
  mentions?: MentionPort;
  /**
   * 召唤。**不给即 `/` 里那两分区、`+` 里那两档与下方那枚芯片全都不出现。**
   *
   * 与普通文本候选不同：这一档是一次真的状态变更（落在宿主的会话召唤字段上）。
   */
  summon?: SummonPort;
  /**
   * 召唤时带进来的那句开场白。**空串即没有。**
   *
   * 它填的是用户可继续编辑的裸文本。
   */
  pendingPrompt?: string;
  /**
   * 插件贡献的斜杠命令。**不给即一条都没有**，`/` 里那一分区整个不出现。
   *
   * 它是这个包里**唯一**认得命令的地方：命令要在发出去之前被拦下（既不进模型历史，
   * 也不写会话日志），而拦截只发生在提交那一下。转录里那些**历史**消息一律不查这张
   * 表——同一条历史在装 / 不装某插件时必须长得一样（见 `slash.ts` 的 `HISTORY_COMMANDS`）。
   *
   * 与运行时保留名撞名的命令会被 `composeSlashCommands` 挡掉。
   */
  commands?: readonly SlashCommand[];
  ariaLabel?: string;
  placeholder?: string;
  /**
   * 归属插件缺席 / 未就绪时收起输入（S-APP-13a/b/c）：`input` 整块不可用（草稿保留、不可聚焦），
   * `send` 只禁用发送（草稿可编辑；这一句交给的插件请求暂停发送时也是这一档）。
   * `lockDescription` 是提示卡正文的 id，读屏经它读到原因。
   */
  lock?: 'input' | 'send' | undefined;
  lockDescription?: string | undefined;
  /** 插件贡献的框内顶部一行与框内底部一行（composer-addon 槽，design §23.15 v2 修订·偏差 2）。 */
  addonsTop?: import('react').ReactNode;
  addonsBottom?: import('react').ReactNode;
}) {
  const identity = useSessionIdentity();
  const composerSendShortcut = props.composerSendShortcut ?? DEFAULT_COMPOSER_SEND_SHORTCUT;
  const workspaces = props.workspaces ?? [];
  const formRef = useRef<HTMLFormElement>(null);
  const editorRef = useRef<ComposerEditorHandle>(null);
  const submissions = useRef(0);
  // 这一次送出用哪种方式（U08）：按键或菜单定下，提交时取走；没定即默认那一种。
  const deliveryRef = useRef<ComposerDelivery | undefined>(undefined);
  const steerable = Boolean(props.steerable);
  const { replacing } = useComposerToolbar();
  const toolbarRef = useComposerToolbarFit();
  const {
    draft,
    setDraft,
    attachments,
    setAttachments,
    addAttachment: attachToDraft,
    readDraft,
  } = useComposerDraft(props.draftKey);
  const draftWithAttachments = appendAttachments(draft, attachments);
  const restoreAttachments = useCallback(
    (text: string) => {
      const restored = splitDraftAttachments(text);
      setAttachments(restored.attachments);
      return restored.body;
    },
    [setAttachments],
  );
  // 上传完成时用户可能已切到别的会话：附件按发起时的会话键落下（见 `useComposerDraft`）。
  const addAttachment = (mention: Mention) => {
    if (attachToDraft(mention)) {
      editorRef.current?.noteDraftEdit();
    }
  };
  const [cursorText, setCursorText] = useState('');
  const [attemptedSend, setAttemptedSend] = useState(false);
  useEffect(() => setAttemptedSend(false), [props.draftKey]);
  const [dismissedAt, setDismissedAt] = useState<string>();
  /*
   * 光标前文本的最新值住在 ref 里；只有清单开合或针变了才写进状态、重渲染
   * （判据在 `composer-render-gate.ts`）。
   */
  const cursorRef = useRef('');
  const noteCursor = (text: string) => {
    const previous = cursorRef.current;
    cursorRef.current = text;
    if (cursorChangesRender(previous, text, dismissedAt)) {
      setCursorText(text);
    }
  };
  const blocked = props.sendBlockedReason;
  const locked = props.lock !== undefined;
  const address = useComposerAddress();
  useComposerInputPort({
    address,
    attachments,
    editor: editorRef,
    form: formRef,
    submissions,
    locked,
    replacing,
    canSubmit: props.onSend !== undefined,
  });
  // 这一句交给插件（选了引擎行，或这条会话归插件处理）时不要求主模型；
  // 但模型优先绑定的会话不收起模型与权限控件（判据在 `composer-engine.ts`）。
  const { addressed, collapsed } = composerRouting(address);
  const modelGate = composerModelGate(
    props.modelReady,
    addressed,
    blocked,
    props.models,
    collapsed,
  );
  const chooseModel = modelChooser(
    props.modelSwitch,
    useTaskModelScope()?.onChange,
    draftTaker({
      editor: editorRef,
      read: readDraft,
      setDraft,
      setAttachments,
    }),
  );
  const stopsInsteadOfSends = stopsRatherThanSends(props.busy, draftWithAttachments);
  const [plusOpen, setPlusOpen] = useState(false);
  /**
   * 界面自己拦下来的那次上传，以及为什么。
   *
   * **两条入口共用这一处**（回形针按钮、粘贴 / 拖放）：它们拦的是同一件事，摆两处
   * 提示只会让同一句话在屏幕上出现两遍。空串即没有——它不是"上传成功"，是"没什么
   * 要说的"。
   */
  const [attachRefusal, setAttachRefusal] = useState('');
  const contentActions = useContentActions(editorRef, props.onOpenFiles, setAttachRefusal);
  const { uploads, failures, run: runUpload } = useAttachmentUploads(props.draftKey);
  const sendGate = useUploadSendGate({
    uploading: uploads.length,
    failed: failures.length,
    submit: () => formRef.current?.requestSubmit(),
  });
  useWindowDraft(
    draftWithAttachments,
    uploads.length,
    {
      preserve: preserveDraft(props.draftKey),
      focus: () => editorRef.current?.focus(),
      active: () => formRef.current !== null && formRef.current.closest('[hidden]') === null,
      discard: () => {
        if (!editorRef.current) {
          throw new Error('编辑器尚未就绪，请返回编辑后重试。');
        }
        editorRef.current.setText('', true);
        setDraft('');
        setAttachments([]);
      },
    },
    draftCheckpoint(props.draftKey),
  );
  const [slashSelected, setSlashSelected] = useState<SlashPick>();
  const [fileActive, setFileActive] = useState(0);
  const needle = slashNeedle(cursorText);
  const listing = needle !== undefined;
  const atNeedle = activeFileNeedle(cursorText, dismissedAt);
  const atListing = atNeedle !== undefined;
  useEffect(() => {
    setSlashSelected(undefined);
  }, [needle]);
  useEffect(() => {
    setFileActive(0);
  }, [atNeedle]);
  /*
   * **选择器一打开就去问一次工作区里有什么文件。**
   *
   * 只吃 `atListing` 的上升沿（`atNeedle` 每敲一个字都变，`atListing` 不变），所以
   * 边打字边过滤不会一直重问。
   *
   * **`onOpenFiles` 也在依赖里，这一条是有意的**：启动那一刻工作区标识还是空的，
   * 那时的 `onOpenFiles` 什么都不做；标识落下来之后它换一个身份，于是这里补问一次。
   * 少了它，用户在开场那一秒按下 `@`，选择器会一直空着而没有任何一处说得出为什么。
   * 它由 `useCallback` 稳住（`use-workspace-files.ts`），不会每渲染一次问一次。
   */
  const onOpenFiles = props.onOpenFiles;
  useEffect(() => {
    askForWorkspaceFiles(atListing, onOpenFiles);
  }, [atListing, onOpenFiles]);
  /* 针每变一次就交给工作区检索（合并连续按键与丢弃过期应答在检索那一侧）。 */
  const onSearchFiles = props.onSearchFiles;
  useEffect(() => {
    if (atNeedle !== undefined) {
      onSearchFiles?.(atNeedle);
    }
  }, [atNeedle, onSearchFiles]);
  /*
   * 清单要露面之前先把召唤目录取回来：模型可以在会话中途装上一个新的专家包，而一份开场
   * 缓存里没有它——用户刚让它装完，`/` 里却找不到。用 ref 拿它是因为它每次渲染都是新函数，
   * 进依赖数组会变成每渲染一次取一次。
   */
  const openSummon = props.summon?.onOpen;
  const openSummonRef = useRef(openSummon);
  openSummonRef.current = openSummon;
  useEffect(() => {
    if (listing) {
      openSummonRef.current?.();
    }
  }, [listing]);
  const refreshSlashSources = props.mentions?.refresh;
  const refreshSlashSourcesRef = useRef(refreshSlashSources);
  refreshSlashSourcesRef.current = refreshSlashSources;
  useEffect(() => {
    if (listing) {
      refreshSlashSourcesRef.current?.();
    }
  }, [listing]);
  /* `@` 列表露面时把插件贡献的候选重取一次，理由同上。 */
  const refreshMentions = props.mentions?.refresh;
  const refreshMentionsRef = useRef(refreshMentions);
  refreshMentionsRef.current = refreshMentions;
  useEffect(() => {
    if (atListing) {
      refreshMentionsRef.current?.();
    }
  }, [atListing]);
  /* 用 ref 拿 `dispatch`，避免待填文本 effect 因函数身份变化重复执行。 */
  const dispatchRef = useRef(props.dispatch);
  dispatchRef.current = props.dispatch;
  /*
   * **要等编辑器真的挂上。** 它是 `immediatelyRender: false` 的，第一次渲染时
   * `editorRef.current` 还是 `null`——不等的话这一枚芯片静静地落空，而用户看到的是
   * "点了『开发插件』，输入框里什么都没有"。
   */
  const [editorReady, setEditorReady] = useState(false);
  const recommendation = usePromptRecommendation({
    editor: editorRef,
    ready: editorReady,
    draft: draftWithAttachments,
    locked,
    replacing,
    busy: props.busy,
    placeholder: props.placeholder,
  });
  /*
   * 接住召唤开场白、提交失败原文或队列撤回项。与上面同理：等编辑器真的
   * 挂上（`immediatelyRender: false`）、推到微任务里再填（`setContent` 内部走
   * `flushSync`）、消费掉立刻回报空串（不清的话每次重渲染都再填一遍）。
   *
   * **正文不在这里另写一遍。** 编辑器自己的 `onUpdate` 回灌正文——`setText` 一落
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
      // 整份草稿已替换，只有附件时正文不变也应退出历史浏览。
      editorRef.current?.noteDraftEdit();
      editorRef.current?.setText(restoreAttachments(pendingPrompt), true);
      dispatchRef.current({ type: 'compose-prompt', text: '' });
    });
  }, [pendingPrompt, editorReady, restoreAttachments]);
  /**
   * 粘贴 / 拖进来的文件：上传成功后进入附件区。
   *
   * **与回形针那个按钮走同一条 `uploadAsMention`**——粘贴不是第四种附件来源，它就是
   * "用户给了一份文件"。逐个上传、逐个加入，某一份失败不拖累其余的（`ComposerAttach`
   * 里那条同样的理由）。
   *
   * 没有上传能力（`onUpload` 没给）时**根本不往下传这个回调**，于是编辑器那边不拦粘贴
   * ——拦下来却没处可上传，用户会以为粘上了。
   *
   * **这一条与回形针那个按钮共用分块上传**：拖入大文件时也不一次读取整份内容。
   */
  const takePastedFiles = (files: readonly File[]): void => {
    const upload = props.onUpload;
    if (upload === undefined) {
      return;
    }
    void (async () => {
      for (const file of files) {
        await runUpload(
          {
            name: file.name,
            total: file.size,
            start: (feedback) => uploadAsMention(file, upload, feedback),
          },
          addAttachment,
        );
      }
    })();
  };
  const [folderRefused, setFolderRefused] = useState(false);
  const drop = useComposerDrop({
    form: formRef,
    canUpload: props.onUpload !== undefined,
    onFiles: takePastedFiles,
    onFolder: () => setFolderRefused(true),
  });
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
    /*
     * **召唤这一支不走 mention。**
     *
     * 可引用资产选中后插入结构化 mention 文本，模型可看可不看；召唤是真的状态变更——
     * 它决定装不装那位专家（或那一组）的正文、进不进随包扩展。全都在装配那一刻定死，
     * 一段文本改变不了它们。顺手把它改成 mention 的效果是「用户选了，
     * 界面上有个漂亮的芯片，而运行时一切照旧」，且不报错。
     *
     * **分流判据来自 `slashEffectOf`，不在这里再写一遍 `kind` 比对**：多一种 kind
     * 而这里漏认的话，它会静静地落进 mention 那一支——正是上面那句话描述的东西。
     *
     * 草稿要自己收：`insertMention` 那条路顺带把 `/xxx` 换成了节点，这一条没有。
     */
    const effect = slashEffectOf(item);
    if (effect.on === 'mention') {
      placeMention({ kind: effect.kind, id: item.id, label: item.id });
      return;
    }
    /*
     * **命令选中只是补全，不是执行。** 填一行 `/<名字> ` 进去，让用户接着敲参数；
     * 真正的拦截在提交那一下（`slashSubmissionOf`），全包只有那一个落点。
     *
     * 末尾那个空格不是排版：`slashNeedle` 一见空白就收清单，于是选完这一下清单
     * 自己关掉、回车也恢复成换行——否则清单会挂在屏幕上，而针还是 `/deploy`。
     */
    if (effect.on === 'command') {
      editorRef.current?.setText(`/${item.id} `);
      return;
    }
    props.summon?.onSummon?.({
      provider: item.provider ?? EXPERT_PACKAGE_SUMMON_PROVIDER,
      id: item.id,
    });
    /*
     * **只吃掉那根针，不清空草稿。**
     *
     * 这里从前是 `clear()`：在 `/` 只认得整条草稿开头的年代，草稿本来就只有那根针，
     * 清空与吃针恰好等价。`/` 一旦能在正文后面起针，那一行就变成**删掉用户已经写好
     * 的正文**——他选了一位专家，屏幕上那段话没了，而没有一处说得出为什么。
     */
    const editor = editorRef.current;
    editor?.dropTrigger();
    setDraft(editor?.serialized() ?? '');
  };
  if (props.placement === 'hidden') {
    return null;
  }
  if (props.pending !== undefined) {
    return answering(
      {
        ...props,
        placement: props.placement,
        composerSendShortcut,
        onModelChange: chooseModel,
      },
      workspaces,
      props.pending,
    );
  }
  const files = matchingFiles(props.files ?? [], atNeedle ?? '');
  const mentionSections = matchingMentions(props.mentions?.sections ?? [], atNeedle ?? '');
  const mentions = flatMentions(mentionSections);
  const experts = listedExperts(props.assets ?? []);
  /*
   * **这一份算一次，清单与提交路径都吃它。** 两处各算一次的后果是"清单上没有这条
   * 命令，敲下去却被它拦了"。保留名已经由 Host 按激活插件和工作区统一裁决。
   */
  const commands = composeSlashCommands(props.commands ?? [], []);
  const picks =
    needle === undefined
      ? []
      : slashPicks({
          /*
           * **命令只在行首那一次列出来。**
           *
           * 它是在提交那一下被拦的，而 `resolveSlash` 要求整行以 `/` 开头——
           * `adsds /deploy` 是一句普通消息，会原样发给模型。列出来的话，用户选中它
           * 走 `setText('/<名字> ')`，**把整条草稿换掉**：前面写的字没了，而屏幕上
           * 没有一处说明为什么。
           *
           * 裁的是**这一次列什么**，不是 `commands` 本身——提交路径仍然吃同一份产物
           * （见上面那条「清单与提交路径吃同一份」的理由）。
           */
          commands: slashAtLineStart(draft) ? commands : [],
          experts,
          summonExperts: props.summon?.experts ?? [],
          summonGroups: props.summon?.groups ?? [],
          extensions: (props.mentions?.slashSections ?? []).flatMap((section) =>
            section.mentionKind === undefined
              ? []
              : [
                  {
                    owner: section.owner,
                    source: section.source,
                    title: section.title,
                    mentionKind: section.mentionKind,
                    placement: section.placement,
                    candidates: section.candidates,
                  },
                ],
          ),
          needle,
        });
  // 异步来源可插入到命令之前；按候选身份保留高亮，避免下标指向另一项。
  const selectedIndex = picks.findIndex(
    (item) =>
      item.kind === slashSelected?.kind &&
      item.id === slashSelected.id &&
      item.sectionKey === slashSelected.sectionKey &&
      item.provider === slashSelected.provider,
  );
  const slashActive = selectedIndex < 0 ? 0 : selectedIndex;
  const setSlashActive = (index: number) => {
    setSlashSelected(picks[index]);
  };
  const pickFile = (file: ComposerFile) => {
    placeMention({ kind: 'file', id: file.id, label: file.name });
  };
  const pickCandidate = (candidate: MentionCandidate) => {
    placeMention({ kind: 'expert', id: candidate.id, label: candidate.label });
  };
  const handleFileKey = (event: KeyboardEvent): boolean => {
    if (!atListing) {
      return false;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      setDismissedAt(cursorRef.current);
      return true;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const last = Math.max(0, mentions.length + files.length - 1);
      setFileActive(Math.min(last, Math.max(0, fileActive + (event.key === 'ArrowDown' ? 1 : -1))));
      return true;
    }
    if (!['Enter', 'Tab'].includes(event.key) || event.shiftKey) {
      return false;
    }
    const mention = pickerMentionOf(mentions, files, fileActive);
    if (mention === undefined) {
      return false;
    }
    event.preventDefault();
    placeMention(mention);
    return true;
  };
  return (
    <>
      <div
        className={cx(
          styles.stack,
          props.placement === 'launchpad' ? styles.launchpad : styles.transcript,
        )}
        {...lockAttributes(props.lock)}
      >
        <form
          ref={formRef}
          className={styles.form}
          {...lockDescribedBy(props.lock, props.lockDescription)}
          // 有草稿时圆钮是发送钮，停止快捷键是这时的停止入口（见 `stopOnShortcut`）。
          onKeyDown={(event) => {
            stopOnShortcut(
              event,
              props.busy === true,
              props.stopShortcut ?? DEFAULT_APP_SHORTCUTS.stopGeneration,
              props.onStop,
            );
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
            // 只有在传的附件也算有内容：点发送进「等待附件」（U14）。
            if (attachments.length + uploads.length === 0 && text.trim() === '') {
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
            if (sendDisabled(false, modelGate.reason, false, locked)) {
              setAttemptedSend(true);
              return;
            }
            // 附件还在传：先等它们就绪再投递；有没传上的：这次不发（U14）。
            if (sendGate.hold()) {
              return;
            }
            const imagePaths = imageAttachmentPaths(attachments);
            const delivery = takeDelivery(deliveryRef, steerable);
            props.onSend?.(
              buildPayload({
                workspaceId: props.workspaceId,
                sandboxMode: props.sandboxMode,
                text: appendAttachments(submission.text, attachments),
                ...(imagePaths.length === 0 || addressed
                  ? {}
                  : { imageAttachmentPaths: imagePaths }),
                ...modelChoice(props.currentModelId),
                ...(props.thinkingValue === undefined
                  ? {}
                  : { thinkingValue: props.thinkingValue }),
                ...deliveryField(Boolean(props.busy), delivery),
              }),
            );
            setAttemptedSend(false);
            submissions.current++;
            setAttachments([]);
            editorRef.current?.noteDraftEdit();
            editorRef.current?.clear();
            setDraft(editorRef.current?.serialized() ?? '');
          }}
        >
          <ComposerReplacementSlot />
          <div data-glass-layer="content" hidden={replacing} inert={replacing}>
            <ComposerBeam busy={props.busy === true} disabled={locked}>
              <ComposerSurface>
                <DocumentOverlay anchor={formRef} open={atListing}>
                  <FilePicker
                    mentions={mentionSections}
                    files={files}
                    active={fileActive}
                    canUpload={props.onUpload !== undefined}
                    {...workspaceFilesProps(props.workspaceFiles)}
                    onPickMention={pickCandidate}
                    onHover={setFileActive}
                    onPick={pickFile}
                    footer={dormantFooterOf(props.mentions?.dormant, () =>
                      props.dispatch({ type: 'route', route: 'plugins' }),
                    )}
                  />
                </DocumentOverlay>
                <DocumentOverlay anchor={formRef} open={listing}>
                  <SlashPicker
                    items={picks}
                    readImage={props.mentions?.readImage}
                    cachedImage={props.mentions?.cachedImage}
                    invalidateImage={props.mentions?.invalidateImage}
                    active={slashActive}
                    onHover={setSlashActive}
                    onPick={pickSlash}
                  />
                </DocumentOverlay>

                <ModelRequiredNotice
                  required={modelGate.required}
                  attempted={attemptedSend}
                  configured={modelGate.configured}
                  onConfigure={() => props.dispatch({ type: 'open-settings', pane: 'model' })}
                />
                <SendRefusal
                  message={composerSendRefusal(
                    blocked,
                    attemptedSend,
                    modelGate.required,
                    draft,
                    attachments.length,
                  )}
                />
                <RestoreFailedPrompt
                  prompt={props.retryPrompt}
                  available={canRestoreFailedPrompt(
                    draftWithAttachments,
                    uploads.length,
                    locked || props.busy === true,
                  )}
                  onRestore={(text) => {
                    const editor = editorRef.current;
                    if (editor !== null) {
                      editor.noteDraftEdit();
                      editor.setText(restoreAttachments(text), true);
                      editor.focus();
                    }
                  }}
                />
                <AttachRefusal
                  message={attachRefusal}
                  onDismiss={() => {
                    setAttachRefusal('');
                  }}
                />
                <FolderRefusal shown={folderRefused} onDismiss={() => setFolderRefused(false)} />
                <ComposerDropOverlay dragging={drop.dragging} />
                {props.addonsTop}
                <div className={styles.field}>
                  <FailedUploads failures={failures} blocked={sendGate.blocked} />
                  <AttachmentCards
                    attachments={attachments}
                    onRemove={(id) => {
                      setAttachments((current) =>
                        current.filter((attachment) => attachment.id !== id),
                      );
                      editorRef.current?.noteDraftEdit();
                      editorRef.current?.focus();
                    }}
                  />
                  <ComposerEditor
                    scopeKey={props.draftKey}
                    ref={editorRef}
                    text={draft}
                    history={props.history}
                    historyDraft={{
                      capture: (text) => appendAttachments(text, attachments),
                      restore: restoreAttachments,
                    }}
                    {...composerAriaLabelProps(props.ariaLabel)}
                    placeholder={
                      props.placeholder ??
                      recommendation.text ??
                      identityPlaceholder(identity, props.history) ??
                      composerPlaceholder(mentionHintOf(props.mentions?.sections ?? []))
                    }
                    // 键入只在输入框长相会变时重渲染（`composer-render-gate.ts`）。
                    onChange={(text) => {
                      setDraft(text, draftChangesRender);
                    }}
                    onCursorText={noteCursor}
                    onReady={() => {
                      setEditorReady(true);
                    }}
                    {...(props.onUpload === undefined ? {} : { onFiles: takePastedFiles })}
                    foldLongPaste
                    // 已点发送、在等附件：草稿只读，「取消」恢复（U14）。
                    editable={!sendGate.waiting}
                    submitOnEnter={!listing && !atListing && !plusOpen}
                    sendShortcut={composerSendShortcut}
                    onKey={(event) =>
                      noteDeliveryKey(event, steerable, deliveryRef) ||
                      handleFileKey(event) ||
                      recommendation.onKey(event) ||
                      handleSlashKey(event, listing, picks, slashActive, setSlashActive, pickSlash)
                    }
                    onSubmit={() => {
                      formRef.current?.requestSubmit();
                    }}
                  />
                </div>
                <AttachmentUploadStatus uploads={uploads} />
                <ComposerToolbar
                  ref={toolbarRef}
                  className={styles.toolbar!}
                  leftClassName={styles.toolbarLeft!}
                  rightClassName={styles.toolbarRight!}
                  left={
                    <>
                      <ComposerPlus
                        {...contentActions}
                        extensions={props.mentions?.slashSections}
                        readImage={props.mentions?.readImage}
                        cachedImage={props.mentions?.cachedImage}
                        invalidateImage={props.mentions?.invalidateImage}
                        onOpenSources={props.mentions?.refresh}
                        onPickExtension={placeMention}
                        renderAttachment={(close) => (
                          <>
                            {props.onUpload === undefined ? null : (
                              <ComposerAttach
                                menu
                                upload={props.onUpload}
                                uploadPath={props.onUploadPath}
                                uploading={uploads.length > 0}
                                run={runUpload}
                                onAttached={(mention) => {
                                  addAttachment(mention);
                                  close();
                                }}
                              />
                            )}
                          </>
                        )}
                        {...(props.summon === undefined ? {} : { summon: props.summon })}
                        onOpenChange={setPlusOpen}
                      />
                      <ComposerWorkspace
                        workspaceId={props.workspaceId}
                        workspaces={workspaces}
                        onSelect={(workspaceId) => {
                          props.dispatch({ type: 'workspace', workspaceId });
                          props.onSelectWorkspace?.(workspaceId);
                        }}
                        onCreate={props.onCreateWorkspace}
                        onReveal={props.onRevealWorkspace}
                      />

                      <ComposerFooter
                        external={collapsed}
                        workspaceId={props.workspaceId}
                        workspaces={workspaces}
                        sandboxMode={props.sandboxMode}
                        dispatch={props.dispatch}
                        onSelectWorkspace={props.onSelectWorkspace}
                        onCreateWorkspace={props.onCreateWorkspace}
                        onRevealWorkspace={props.onRevealWorkspace}
                      />
                      {/*
                       * **紧挨着「+」**：那个按钮是"去召唤"，这枚芯片是"现在带着谁"，
                       * 一件事的两半。此前它自成一行夹在工具条与页脚之间，用户要在两处
                       * 各看一眼才知道这次运行是怎么配的。
                       *
                       * 召唤芯片不进 `[data-composer-footer]`：那一组只装常驻的工作区与权限，
                       * 而召唤只有一态才出现。二者如今都在工具条左侧，但仍各守自己的语义组。
                       *
                       * 没召唤时什么都不渲染（`SummonChip` 自己早返回），工具条不留空档。
                       */}
                      <TaskContextOnly>
                        <OptionalSummonChip summon={props.summon} />
                      </TaskContextOnly>
                    </>
                  }
                  right={
                    <>
                      <NativeControls external={modelGate.external}>
                        <ComposerModel
                          bindOpen={address.bindModelMenu}
                          onChange={chooseModel}
                          models={props.models ?? []}
                          currentModelId={props.currentModelId ?? null}
                          onSelect={(profileId) => {
                            props.onSelectModel?.(profileId);
                          }}
                          onConfigure={() => {
                            props.dispatch({ type: 'open-settings', pane: 'model' });
                          }}
                        />
                        {/* 思考档位常驻在模型按钮右侧（U12），不再藏进模型菜单。 */}
                        {props.thinkingControl}
                      </NativeControls>
                      <ComposerToolbarSlot />
                      <ComposerActionSlot />
                      {/* 运行中且有草稿才有这道选择（U08）；空闲或草稿为空时与现状一致。 */}
                      <ComposerDeliveryMenu
                        offered={offersDelivery(props.busy, stopsInsteadOfSends, locked)}
                        steerable={steerable}
                        sendShortcut={composerSendShortcut}
                        onPick={(delivery) => {
                          deliveryRef.current = delivery;
                          setAttemptedSend(true);
                          formRef.current?.requestSubmit();
                        }}
                        onReturnFocus={() => {
                          editorRef.current?.focus('selection');
                        }}
                      />
                      <SendOrWait gate={sendGate}>
                        <SendButton
                          /*
                           * **有草稿就画成发送钮**，与上面 `onSubmit` 那条判据同一个。
                           * 两处若各判一次，迟早出现"画着发送、按下去却中断"。
                           */
                          busy={stopsInsteadOfSends}
                          activity={props.activity}
                          // 模型缺失交由提交校验反馈，按钮仍能触发提示并保留草稿。
                          // 上传中不再禁用：点下去进「等待附件」（U14）。
                          disabled={sendDisabled(stopsInsteadOfSends, blocked, false, locked)}
                          unavailable={composerSendUnavailable(
                            stopsInsteadOfSends,
                            attachments.length + uploads.length,
                            draft,
                            modelGate.reason,
                          )}
                          sendShortcut={composerSendShortcut}
                          onStop={() => {
                            props.onStop?.();
                          }}
                          onSend={() => {
                            deliveryRef.current = undefined;
                            setAttemptedSend(true);
                            formRef.current?.requestSubmit();
                          }}
                        />
                      </SendOrWait>
                    </>
                  }
                />
                {props.addonsBottom}
              </ComposerSurface>
            </ComposerBeam>
          </div>
        </form>
        <div className={styles.contextRow} data-composer-context="true">
          <div className={styles.contextTools}>{props.toolbarAddons}</div>
        </div>
      </div>
    </>
  );
}

function NativeControls(props: { external: boolean; children: import('react').ReactNode }) {
  return props.external ? null : <>{props.children}</>;
}

function AnsweringComposer(props: {
  toolbarAddons?: import('react').ReactNode;
  thinkingControl?: import('react').ReactNode;
  thinkingValue?: string | undefined;
  workspaceId: string;
  sandboxMode: ComposerState['sandboxMode'];
  placement: 'launchpad' | 'transcript';
  workspaces: readonly { id: string; name: string }[];
  dispatch: (action: ComposerAction) => void;
  models: readonly ListedModel[];
  currentModelId: string | null;
  composerSendShortcut: ComposerSendShortcut;
  pending: PendingRequest;
  /**
   * 这一轮还在跑吗。**待答时它就是 `true`**——`needs-input` 的语义是
   * "还在跑、但在等你"，运行仍挂在宿主那儿。
   */
  busy: boolean;
  activity?: ComposerActivity | undefined;
  onStop: () => void;
  onAnswer?: (payload: RequestAnswer) => void;
  onSelectWorkspace?: (workspaceId: string) => void;
  onCreateWorkspace?: (workspaceId: string, root?: string) => void;
  /** 在系统文件管理器里打开某个工作区的文件夹。**不给即菜单里不摆这个入口。** */
  onRevealWorkspace?: (workspaceId: string) => void;
  onSelectModel?: (profileId: string) => void;
  onModelChange?: ((selection: ModelSelection) => void) | undefined;
}) {
  const interaction = useRequestInteraction();
  const toolbarRef = useComposerToolbarFit();
  const address = useComposerAddress();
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
          <ComposerBeam busy={props.busy}>
            <ComposerSurface>
              <div className={styles.field}>
                {interaction?.pending?.id === props.pending.id ? (
                  <ComposerRequest />
                ) : (
                  <ComposerAnswer
                    pending={props.pending}
                    sendShortcut={props.composerSendShortcut}
                    onAnswer={(payload) => {
                      props.onAnswer?.(payload);
                    }}
                  />
                )}
              </div>
              <ComposerToolbar
                ref={toolbarRef}
                className={styles.toolbar!}
                leftClassName={styles.toolbarLeft!}
                rightClassName={styles.toolbarRight!}
                left={
                  <>
                    <ComposerFooter
                      workspaceId={props.workspaceId}
                      workspaces={props.workspaces}
                      sandboxMode={props.sandboxMode}
                      dispatch={props.dispatch}
                      onSelectWorkspace={props.onSelectWorkspace}
                      onCreateWorkspace={props.onCreateWorkspace}
                      onRevealWorkspace={props.onRevealWorkspace}
                    />
                  </>
                }
                right={
                  <>
                    <ComposerModel
                      bindOpen={address.bindModelMenu}
                      onChange={props.onModelChange}
                      models={props.models}
                      currentModelId={props.currentModelId}
                      onSelect={(profileId) => {
                        props.onSelectModel?.(profileId);
                      }}
                      onConfigure={() => {
                        props.dispatch({ type: 'open-settings', pane: 'model' });
                      }}
                    />
                    {props.thinkingControl}
                    {/*
                     * **不在跑就不摆**：这一摆没有编辑器，圆钮既没得停也没得发，
                     * 摆一个点了没反应的钮比不摆更糟。在跑时它是唯一的逃生口——
                     * 那次运行真的还挂着，只有中断收得了场。
                     */}
                    <ComposerToolbarSlot />
                    {props.busy ? (
                      <SendButton
                        busy
                        activity={props.activity}
                        onStop={props.onStop}
                        onSend={() => undefined}
                      />
                    ) : null}
                  </>
                }
              />
            </ComposerSurface>
          </ComposerBeam>
        </div>
      </form>
      {props.toolbarAddons}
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
    toolbarAddons?: import('react').ReactNode;
    workspaceId: string;
    sandboxMode: ComposerState['sandboxMode'];
    /** `hidden` 在调用点之前已经早返回，所以这里只剩两种。 */
    placement: 'launchpad' | 'transcript';
    dispatch: (action: ComposerAction) => void;
    composerSendShortcut: ComposerSendShortcut;
    models?: readonly ListedModel[];
    currentModelId?: string | null;
    thinkingControl?: import('react').ReactNode;
    thinkingValue?: string | undefined;
    busy?: boolean;
    activity?: ComposerActivity | undefined;
    onStop?: () => void;
    onAnswer?: (payload: RequestAnswer) => void;
    onSelectWorkspace?: (workspaceId: string) => void;
    onCreateWorkspace?: (workspaceId: string, root?: string) => void;
    onRevealWorkspace?: (workspaceId: string) => void;
    onSelectModel?: (profileId: string) => void;
    onModelChange?: ((selection: ModelSelection) => void) | undefined;
  },
  workspaces: readonly { id: string; name: string }[],
  pending: PendingRequest,
) {
  return (
    <AnsweringComposer
      toolbarAddons={props.toolbarAddons}
      workspaceId={props.workspaceId}
      sandboxMode={props.sandboxMode}
      placement={props.placement}
      workspaces={workspaces}
      dispatch={props.dispatch}
      models={props.models ?? []}
      currentModelId={props.currentModelId ?? null}
      thinkingControl={props.thinkingControl}
      thinkingValue={props.thinkingValue}
      composerSendShortcut={props.composerSendShortcut}
      pending={pending}
      busy={props.busy === true}
      activity={props.activity}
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
      onModelChange={props.onModelChange}
    />
  );
}

function preserveDraft(key: string | undefined) {
  return key === undefined ? undefined : () => undefined;
}
function draftCheckpoint(key: string | undefined) {
  return key === undefined ? undefined : `composer:${key}`;
}
