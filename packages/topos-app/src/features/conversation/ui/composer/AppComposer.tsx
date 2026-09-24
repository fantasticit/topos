import {
  ComposerRequest,
  useRequestInteraction,
} from '@/features/conversation/ui/requests/RequestInteractionProvider.js';
/* eslint-disable max-lines -- 输入、待答与装配状态需保持同一组件文件，后续单独拆分。 */
import { DEFAULT_APP_SHORTCUTS, shortcutMatches } from '@/features/preferences/model/index.js';
import { Alert } from 'antd';
import { DocumentOverlay } from '@topos/ui/shared/ui/DocumentOverlay.js';
import { useEffect, useRef, useState } from 'react';

import { uploadAsMention } from '@/features/conversation/application/composer/attachment-upload.js';
import {
  settleAttach,
  type UploadFile,
  type UploadFilePath,
} from '@/features/conversation/model/composer/attachments.js';
import type {
  ComposerAction,
  ComposerState,
} from '@/features/conversation/model/composer/composer-state.js';
import type { ContextUsage } from '@/features/conversation/model/composer/context-usage.js';
import { type RequestAnswer } from '@/features/conversation/model/requests/pending-request.js';
import type { UiSession } from '@/features/conversation/model/session.js';
import type { DesktopPetChoice } from '@/features/preferences/model/index.js';
import { ComposerAttach } from '@/features/conversation/ui/composer/ComposerAttach.js';
import { DesktopPet } from '@/features/conversation/ui/composer/DesktopPet.js';
import { RecipientOptions } from './RecipientOptions.js';
import { ExternalGrantRow } from './ExternalGrantRow.js';
import { serializeMention } from '@/shared/lib/mention.js';
import {
  recipientChoices,
  recipientBlockedReason,
  recipientOf,
  recipientBody,
  type ComposerRecipients,
  type ComposerRecipient,
} from '@/shared/lib/recipient.js';
import {
  ComposerEditor,
  type ComposerEditorHandle,
} from '@/features/conversation/ui/composer/ComposerEditor.js';
import { ComposerFooter } from '@/features/conversation/ui/composer/ComposerFooter.js';
import { ComposerPlus } from '@/features/conversation/ui/composer/ComposerPlus.js';
import { ComposerSendButton as SendButton } from '@/features/conversation/ui/composer/ComposerSendButton.js';
import { ComposerShortcutPicker } from '@/features/conversation/ui/composer/ComposerShortcutPicker.js';
import { ContextUsagePopover } from '@/features/conversation/ui/composer/ContextUsagePopover.js';
import { SlashPicker } from '@/features/conversation/ui/composer/SlashPicker.js';
import styles from '@/features/conversation/ui/composer/app-composer.module.css';
import { ComposerAnswer } from '@/features/conversation/ui/requests/ComposerAnswer.js';
import { ComposerModel } from '@/features/models/index.js';
import {
  DEFAULT_COMPOSER_SEND_SHORTCUT,
  type ComposerSendShortcut,
} from '@/features/preferences/model/index.js';
import type { SummonPort, TeamPicker } from '@/features/skill-catalog/application/index.js';
import { SummonChip, handleSlashKey } from '@/features/skill-catalog/index.js';
import {
  listedExperts,
  listedSkills,
  rosterOf,
  slashAtLineStart,
  slashEffectOf,
  slashNeedle,
  slashPicks,
  stepActive,
  type LaunchpadAsset,
  type SlashPick,
} from '@/features/skill-catalog/model/index.js';
import {
  FilePicker,
  type TeamAgentChoice,
  type WorkspaceFilesHint,
} from '@/features/workspaces/index.js';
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
  >,
  busy: boolean,
  binding: string,
  onStop: (() => void) | undefined,
): void {
  if (
    event.defaultPrevented ||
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

/** 当前会话已召唤小队中可被继续点名的执行成员；主协调者不在候选中。 */
function teamAgentsOf(
  summon: SummonPort | undefined,
  needle: string | undefined,
): readonly TeamAgentChoice[] {
  if (summon?.summoned?.kind !== 'team') {
    return [];
  }
  const team = summon.teams.find((one) => one.id === summon.summoned?.id);
  if (team === undefined) {
    return [];
  }
  const query = (needle ?? '').trim().toLocaleLowerCase();
  return rosterOf(team)
    .filter((person) => !person.lead)
    .filter((person) => {
      const displayName = person.displayName ?? person.profession ?? person.id;
      return query === '' || `${displayName} ${person.id}`.toLocaleLowerCase().includes(query);
    })
    .map((person) => ({
      id: person.expert ?? person.id,
      displayName: person.displayName ?? person.profession ?? person.id,
      ...(person.avatar === undefined ? {} : { avatar: person.avatar }),
      ...(person.execution === undefined ? {} : { execution: person.execution }),
    }));
}

function pickerMentionOf(
  agents: readonly TeamAgentChoice[],
  files: readonly ComposerFile[],
  active: number,
): Mention | undefined {
  const agent = agents[active];
  if (agent !== undefined) {
    return { kind: 'expert', id: agent.id, label: agent.displayName };
  }
  const file = files[active - agents.length];
  return file === undefined ? undefined : { kind: 'file', id: file.id, label: file.name };
}

function composerPlaceholder(hasTeamAgents: boolean): string {
  return hasTeamAgents
    ? '输入任务描述；@ 引用小队成员或文件，/ 调用技能与 Agent'
    : '输入任务描述；@ 引用文件，/ 调用技能与 Agent';
}

function SendRefusal({ message }: { message: string | undefined }) {
  return message === undefined ? null : <Alert type="warning" showIcon title={message} />;
}

function sendDisabled(stops: boolean, reason: string | undefined, uploading: boolean): boolean {
  return !stops && (reason !== undefined || uploading);
}

function HiddenInExternalSession(props: {
  external: boolean;
  children: import('react').ReactNode;
}) {
  return props.external ? null : <>{props.children}</>;
}

function ExternalSessionSlot(props: {
  external: boolean;
  externalContent: import('react').ReactNode;
  children: import('react').ReactNode;
}) {
  return props.external ? props.externalContent : <>{props.children}</>;
}

function OptionalSummonChip(props: { external: boolean; summon: SummonPort | undefined }) {
  if (props.external || props.summon === undefined) {
    return null;
  }
  return <SummonChip summon={props.summon} />;
}

/** Esc 关闭的候选只在光标前内容改变后重新打开。 */
function activeFileNeedle(cursorText: string, dismissedAt: string | undefined) {
  return cursorText === dismissedAt ? undefined : fileNeedle(cursorText);
}

function AttachmentUploadStatus(props: { readonly names: readonly string[] }) {
  if (props.names.length === 0) {
    return null;
  }
  return (
    <div className={styles.uploading} role="status" data-attachment-uploading="">
      正在上传「{props.names[0]}」
    </div>
  );
}

function desktopPetPhase(
  phase: UiSession['phase'] | undefined,
  busy: boolean | undefined,
): UiSession['phase'] {
  return phase ?? (busy === true ? 'running' : 'idle');
}

function DesktopPetSlot(props: {
  readonly visible: boolean | undefined;
  readonly phase: UiSession['phase'] | undefined;
  readonly busy: boolean | undefined;
  readonly pet: DesktopPetChoice | undefined;
  readonly scale: number | undefined;
}) {
  return props.visible === false ? null : (
    <DesktopPet
      phase={desktopPetPhase(props.phase, props.busy)}
      pet={props.pet}
      scale={props.scale}
    />
  );
}

export function AppComposer(props: {
  /** 这条会话里用户说过的话；原样交给编辑器，上下键翻（`composer-history.ts`）。 */
  history?: readonly string[] | undefined;
  recipients?: ComposerRecipients | undefined;
  thinkingControl?: import('react').ReactNode;
  thinkingValue?: string | undefined;
  sendBlockedReason?: string | undefined;
  workspaceId: string;
  sandboxMode: ComposerState['sandboxMode'];
  placement: 'launchpad' | 'transcript' | 'hidden';
  composerSendShortcut?: ComposerSendShortcut;
  stopShortcut?: string;
  onComposerSendShortcutChange?: ((shortcut: ComposerSendShortcut) => void) | undefined;
  onLoadContextUsage?: (() => Promise<ContextUsage>) | undefined;
  /** 「该重算上下文用量了」的信号，今天是会话相位（理由见 `ContextUsagePopover`）。 */
  contextUsageRevision?: string | number | undefined;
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
  /** 驱动桌宠的会话阶段；外部会话没给时退回 busy 两态。 */
  petPhase?: UiSession['phase'] | undefined;
  /** 设置里可以把桌宠完全收起；缺省显示以兼容独立使用输入框的页面。 */
  petVisible?: boolean | undefined;
  pet?: DesktopPetChoice | undefined;
  petScale?: number | undefined;
  pending?: PendingRequest;
  onAnswer?: (payload: RequestAnswer) => void;
  /**
   * 团队。**不给即 `/` 里那一分区整个不出现**——摆一个点了没反应的入口比不摆更糟。
   *
   * 它不是 mention：选中发的是一次真的状态变更（走 `summon.select`，见下面的
   * `summon`），而 mention 只是往编辑器里插一段文本。两者在这一层长得像，语义完全不同。
   *
   * **它只管"能选什么"**：选中之后落到哪儿由 `summon` 那一份说了算——界面上
   * 「这一段带着谁」只有一份真相，两份必然漂移（`use-team-picker.ts` 的头注释里
   * 有两个实测形态，两边都零报错）。因此 `onPickTeam` 缺席时这一分区也不摆。
   *
   * **只剩 `/` 这一条路**：`+` 号里那一档与页脚那一格都撤了（`composer-team-removed.test.tsx`）。
   */
  teamPicker?: TeamPicker;
  /**
   * 召唤。**不给即 `/` 里那两分区、`+` 里那两档与下方那枚芯片全都不出现。**
   *
   * 它与 `teamPicker` 是同一类东西（一次真的状态变更，落在宿主同一个字段上、互斥），
   * 与技能 / 专家配置卡那两档不是：那两档走 `placeMention`，往编辑器里插一段文本。
   */
  summon?: SummonPort;
  /**
   * 别的页面选中、等着插进来的那一份技能标识。**空串即没有。**
   *
   * 走的就是 `+` 号那一档用的同一条路（`placeMention`），不另造一条——另造一条的
   * 后果是两处插芯片的行为慢慢分叉，而分叉不会有任何东西报错。
   */
  pendingSkill?: string;
  /**
   * 召唤时带进来的那句开场白。**空串即没有。**
   *
   * 与 `pendingSkill` 是两个入口而不是一个：那一个插 mention 节点，这一个填裸文本。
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
  commands?: readonly SlashCommand[];
  /** 固定到外部运行时的会话：保留文件能力，收起只对主模型生效的装配项。 */
  externalSession?: boolean;
  externalHeader?: import('react').ReactNode;
  externalToolbarLeading?: import('react').ReactNode;
  ariaLabel?: string;
  placeholder?: string;
}) {
  const composerSendShortcut = props.composerSendShortcut ?? DEFAULT_COMPOSER_SEND_SHORTCUT;
  const externalSession = props.externalSession === true;
  const workspaces = props.workspaces ?? [];
  const formRef = useRef<HTMLFormElement>(null);
  const editorRef = useRef<ComposerEditorHandle>(null);
  const [draft, setDraft] = useState('');
  const initializedRecipient = useRef(false);
  const [cursorText, setCursorText] = useState('');
  const [dismissedAt, setDismissedAt] = useState<string>();
  const recipient = recipientOf(draft);
  const blocked = recipientBlockedReason(props.sendBlockedReason, recipient);
  const stopsInsteadOfSends = stopsRatherThanSends(props.busy, recipientBody(draft));
  const [plusOpen, setPlusOpen] = useState(false);
  /**
   * 界面自己拦下来的那次上传，以及为什么。
   *
   * **两条入口共用这一处**（回形针按钮、粘贴 / 拖放）：它们拦的是同一件事，摆两处
   * 提示只会让同一句话在屏幕上出现两遍。空串即没有——它不是"上传成功"，是"没什么
   * 要说的"。
   */
  const [attachRefusal, setAttachRefusal] = useState('');
  const [uploadingNames, setUploadingNames] = useState<string[]>([]);
  const [slashActive, setSlashActive] = useState(0);
  const [fileActive, setFileActive] = useState(0);
  const needle = externalSession ? undefined : slashNeedle(cursorText);
  const listing = needle !== undefined;
  const atNeedle = activeFileNeedle(cursorText, dismissedAt);
  const atListing = atNeedle !== undefined;
  const openRecipients = props.recipients?.onOpen;
  useEffect(() => {
    if (atListing) {
      openRecipients?.();
    }
  }, [atListing, openRecipients]);
  useEffect(() => {
    setSlashActive(0);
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
  /*
   * 清单要露面之前先把团队那一份取回来。
   *
   * **不在这里另存一份团队清单**：走 `useTeamPicker` 的 `onOpenTeams`，那是唯一
   * 出处，两份状态必然漂移。用 ref 拿它是因为它每次渲染都是新函数，进依赖数组会
   * 变成每渲染一次取一次。
   */
  const openTeams = props.teamPicker?.onOpenTeams;
  const openTeamsRef = useRef(openTeams);
  openTeamsRef.current = openTeams;
  /*
   * 召唤目录同理，且理由一字不差：模型可以在会话中途装上一个新的专家包，而一份开场
   * 缓存里没有它——用户刚让它装完，`/` 里却找不到。
   */
  const openSummon = props.summon?.onOpen;
  const openSummonRef = useRef(openSummon);
  openSummonRef.current = openSummon;
  useEffect(() => {
    if (listing) {
      openTeamsRef.current?.();
      openSummonRef.current?.();
    }
  }, [listing]);
  /*
   * 接住别处选中的那一份技能。
   *
   * **消费掉之后立刻回报**（发一个空串回去），否则每次重渲染都会再插一枚芯片——
   * 同一份技能被装载好几遍，而模型那边只会觉得这段指令重复得莫名其妙。
   *
   * 用 ref 拿 `dispatch` 是因为它每次渲染都是新函数，进依赖数组会变成每渲染一次
   * 插一枚（与上面那个 `openTeamsRef` 同一条理由）。
   */
  const dispatchRef = useRef(props.dispatch);
  dispatchRef.current = props.dispatch;
  const pendingSkill = props.pendingSkill ?? '';
  /*
   * **要等编辑器真的挂上。** 它是 `immediatelyRender: false` 的，第一次渲染时
   * `editorRef.current` 还是 `null`——不等的话这一枚芯片静静地落空，而用户看到的是
   * "点了『开发插件』，输入框里什么都没有"。
   */
  const [editorReady, setEditorReady] = useState(false);
  const initialRecipient = props.recipients?.initial;
  useEffect(() => {
    if (
      initializedRecipient.current ||
      !editorReady ||
      initialRecipient === undefined ||
      editorRef.current === null
    ) {
      return;
    }
    initializedRecipient.current = true;
    queueMicrotask(() => editorRef.current?.setRecipient({ kind: 'agent', ...initialRecipient }));
  }, [editorReady, initialRecipient]);
  useEffect(() => {
    if (pendingSkill === '' || !editorReady) {
      return;
    }
    /*
     * **推到微任务里再插。** 编辑器的 `setContent` 内部走 `flushSync`，而在
     * effect 里直接调它会撞上 React 的「已经在渲染中」警告。往后挪一拍不改变行为，
     * 只是让它落在渲染之外——用户视角上仍是同一帧。
     */
    queueMicrotask(() => {
      editorRef.current?.insertMention({ kind: 'skill', id: pendingSkill, label: pendingSkill });
      dispatchRef.current({ type: 'compose-skill', skill: '' });
    });
  }, [pendingSkill, editorReady]);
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
      // 预填可能携带文件引用；按既有 mention 文法还原为可编辑芯片。
      editorRef.current?.setText(pendingPrompt, true);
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
        const finish = trackUpload(file.name);
        try {
          settleAttach(await uploadAsMention(file, upload), placeMention, setAttachRefusal);
        } finally {
          finish();
        }
      }
    })();
  };
  const trackUpload = (name: string): (() => void) => {
    setUploadingNames((current) => [...current, name]);
    return () => {
      setUploadingNames((current) => {
        const index = current.indexOf(name);
        return index === -1 ? current : current.filter((_, at) => at !== index);
      });
    };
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
  const pickTeam = props.teamPicker?.onPickTeam;
  const pickSlash = (item: SlashPick) => {
    /*
     * **团队与召唤这两支不走 mention。**
     *
     * 技能与专家配置卡选中后插一段 `@skill{x}` 文本，模型可看可不看；团队与召唤是
     * 真的状态变更——带不带团队决定这次运行装不装黑板、装不装编排权闸门、系统提示词
     * 里有没有团章；召唤决定装不装那位专家的正文、进不进他那几份技能。全都在装配
     * 那一刻定死，一段文本改变不了它们。顺手把它改成 mention 的效果是「用户选了，
     * 界面上有个漂亮的芯片，而运行时一切照旧」，且不报错。
     *
     * **分流判据来自 `slashEffectOf`，不在这里再写一遍 `kind` 比对**：多一种 kind
     * 而这里漏认的话，它会静静地落进 mention 那一支——正是上面那句话描述的东西。
     *
     * 草稿要自己收：`insertMention` 那条路顺带把 `/xxx` 换成了节点，这两条没有。
     */
    const effect = slashEffectOf(item.kind);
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
    if (effect.on === 'team') {
      pickTeam?.(item.id);
    } else {
      props.summon?.onSummon?.({ kind: effect.kind, id: item.id });
    }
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
        external: pendingExternalRecipient(draft, props.recipients),
      },
      workspaces,
      props.pending,
    );
  }
  const files = matchingFiles(props.files ?? [], atNeedle ?? '');
  const teamAgents = teamAgentsOf(props.summon, atNeedle);
  const recipients = recipientChoices(props.recipients, atNeedle);
  const skills = listedSkills(props.assets ?? []);
  const experts = listedExperts(props.assets ?? []);
  /*
   * **这一份算一次，清单与提交路径都吃它。** 两处各算一次的后果是"清单上没有这条
   * 命令，敲下去却被它拦了"——而两边的技能名单本来就来自同一个 `props.assets`，
   * 分头算只会制造漂移的机会。
   */
  const commands = composeSlashCommands(
    props.commands ?? [],
    skills.map((asset) => asset.id),
  );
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
          skills,
          experts,
          // **选不动就不列**：`onPickTeam` 缺席时那几行点下去什么都不会发生。
          teams: pickTeam === undefined ? [] : (props.teamPicker?.teamChoices ?? []),
          summonExperts: props.summon?.experts ?? [],
          summonTeams: props.summon?.teams ?? [],
          needle,
        });
  const pickFile = (file: ComposerFile) => {
    placeMention({ kind: 'file', id: file.id, label: file.name });
  };
  const pickAgent = (agent: TeamAgentChoice) => {
    placeMention({ kind: 'expert', id: agent.id, label: agent.displayName });
  };
  const pickRecipient = (option: ComposerRecipient) => {
    if (option.unavailableReason !== undefined) {
      return;
    }
    editorRef.current?.setRecipient(
      option.id === '' ? undefined : { kind: 'agent', id: option.id, label: option.label },
    );
  };
  const handleFileKey = (event: KeyboardEvent): boolean => {
    if (!atListing) {
      return false;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      setDismissedAt(cursorText);
      return true;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setFileActive(
        stepActive(
          fileActive,
          teamAgents.length + files.length + recipients.length,
          event.key === 'ArrowDown' ? 1 : -1,
        ),
      );
      return true;
    }
    if (!['Enter', 'Tab'].includes(event.key) || event.shiftKey) {
      return false;
    }
    const selected = recipients[fileActive];
    if (selected !== undefined) {
      event.preventDefault();
      pickRecipient(selected);
      return true;
    }
    const mention = pickerMentionOf(teamAgents, files, fileActive - recipients.length);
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
      >
        <form
          ref={formRef}
          className={styles.form}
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
            if (recipientBody(text).trim() === '') {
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
            if (sendDisabled(false, blocked, uploadingNames.length > 0)) {
              return;
            }
            props.onSend?.(
              buildPayload({
                workspaceId: props.workspaceId,
                sandboxMode: props.sandboxMode,
                text: submission.text,
                ...(recipient === undefined ? {} : { externalProject: props.recipients?.project }),
                ...modelChoice(props.currentModelId),
                ...(props.thinkingValue === undefined
                  ? {}
                  : { thinkingValue: props.thinkingValue }),
              }),
            );
            if (recipient === undefined) {
              editorRef.current?.clear();
            } else {
              editorRef.current?.setText(`${serializeMention(recipient)} `);
            }
            setDraft(editorRef.current?.serialized() ?? '');
          }}
        >
          <DesktopPetSlot
            visible={props.petVisible}
            phase={props.petPhase}
            busy={props.busy}
            pet={props.pet}
            scale={props.petScale}
          />
          <div data-glass-layer="content">
            <div className={styles.body} data-composer-body="true">
              <DocumentOverlay anchor={formRef} open={atListing}>
                <FilePicker
                  agents={teamAgents}
                  compact={props.recipients !== undefined}
                  files={files}
                  active={fileActive - recipients.length}
                  hideEmpty={recipients.length > 0}
                  leading={
                    <RecipientOptions
                      port={props.recipients}
                      options={recipients}
                      active={fileActive}
                      onHover={setFileActive}
                      onPick={pickRecipient}
                    />
                  }
                  canUpload={props.onUpload !== undefined}
                  {...workspaceFilesProps(props.workspaceFiles)}
                  onPickAgent={pickAgent}
                  onHover={(index) => setFileActive(index + recipients.length)}
                  onPick={pickFile}
                />
              </DocumentOverlay>
              <DocumentOverlay anchor={formRef} open={listing}>
                <SlashPicker
                  items={picks}
                  active={slashActive}
                  onHover={setSlashActive}
                  onPick={pickSlash}
                />
              </DocumentOverlay>
              <SendRefusal message={blocked} />
              <AttachRefusal
                message={attachRefusal}
                onDismiss={() => {
                  setAttachRefusal('');
                }}
              />
              {props.externalHeader}
              <div className={styles.field}>
                <ComposerEditor
                  ref={editorRef}
                  text={draft}
                  history={props.history}
                  {...composerAriaLabelProps(props.ariaLabel)}
                  placeholder={props.placeholder ?? composerPlaceholder(teamAgents.length > 0)}
                  onChange={(text) => {
                    initializedRecipient.current = true;
                    setDraft(text);
                    setCursorText(text);
                  }}
                  onCursorText={setCursorText}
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
              <AttachmentUploadStatus names={uploadingNames} />
              <div className={styles.toolbar}>
                <div className={styles.toolbarLeft} data-composer-tools="left">
                  <HiddenInExternalSession external={externalSession}>
                    <ComposerPlus
                      renderAttachment={(close) =>
                        props.onUpload === undefined ? null : (
                          <ComposerAttach
                            menu
                            upload={props.onUpload}
                            uploadPath={props.onUploadPath}
                            onRefused={setAttachRefusal}
                            onUploadStatus={trackUpload}
                            onAttached={(mention) => {
                              placeMention(mention);
                              close();
                            }}
                          />
                        )
                      }
                      assets={props.assets ?? []}
                      {...(props.summon === undefined ? {} : { summon: props.summon })}
                      onPickSkill={(id) => {
                        placeMention({ kind: 'skill', id, label: id });
                      }}
                      onManageSkills={() => {
                        setPlusOpen(false);
                        props.dispatch({ type: 'route', route: 'skills' });
                      }}
                      onOpenChange={setPlusOpen}
                    />
                  </HiddenInExternalSession>
                  {props.onUpload === undefined ? null : (
                    <ComposerAttach
                      upload={props.onUpload}
                      uploadPath={props.onUploadPath}
                      onRefused={setAttachRefusal}
                      onUploadStatus={trackUpload}
                      onAttached={placeMention}
                    />
                  )}
                  <ExternalSessionSlot
                    external={externalSession}
                    externalContent={props.externalToolbarLeading}
                  >
                    <ComposerFooter
                      external={recipient !== undefined}
                      workspaceId={props.workspaceId}
                      workspaces={workspaces}
                      sandboxMode={props.sandboxMode}
                      dispatch={props.dispatch}
                      onSelectWorkspace={props.onSelectWorkspace}
                      onCreateWorkspace={props.onCreateWorkspace}
                      onRevealWorkspace={props.onRevealWorkspace}
                    />
                  </ExternalSessionSlot>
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
                  <OptionalSummonChip external={externalSession} summon={props.summon} />
                </div>
                <div className={styles.toolbarRight}>
                  {/* `revision` 的类型显式收 `undefined`（缺席即"没有重算信号"），
                    因此这里直接传——条件展开只会给这个函数再添一分圈复杂度。 */}
                  <NativeControls external={externalSession || recipient !== undefined}>
                    <ContextUsagePopover
                      load={props.onLoadContextUsage}
                      revision={props.contextUsageRevision}
                    />
                    <ComposerModel
                      models={props.models ?? []}
                      currentModelId={props.currentModelId ?? null}
                      onSelect={(profileId) => {
                        props.onSelectModel?.(profileId);
                      }}
                      onConfigure={() => {
                        props.dispatch({ type: 'open-settings', pane: 'model' });
                      }}
                    />
                    {props.thinkingControl}
                  </NativeControls>
                  <SendButton
                    /*
                     * **有草稿就画成发送钮**，与上面 `onSubmit` 那条判据同一个。
                     * 两处若各判一次，迟早出现"画着发送、按下去却中断"。
                     */
                    busy={stopsInsteadOfSends}
                    disabled={sendDisabled(stopsInsteadOfSends, blocked, uploadingNames.length > 0)}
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
              {/*
               * **这一条就是"这次要授权什么"的全部**：交给谁、什么范围、什么时候生效、
               * 管多久，一行说完；可改的那几格在展开态。它取代了从前散在两行的四样东西
               * （页脚那句「发送即授权本次任务」、「发送给 X」、一枚同名的目录标签、
               * 一枚没有标签的齿轮）。默认档位不在这里决定，见 `external-grant.ts`。
               *
               * **它在卡里，不在卡下面。** 摆成兄弟节点时这一格是叠在输入框下面的第二张卡：
               * 卡有完整一圈描边与四角圆，而它**没有左右描边、上两角是直角**——
               * 于是卡的弧线内侧露出它的方角，卡那圈描边到它这里断掉（`topos-external-grant-radius`
               * 的初稿把那一幕拍下来了）。进到卡里之后，它的左右边界就是卡自己的边界，
               * 卡的下两角由它收，那圈描边一路到底。
               */}
              <ExternalGrantRow recipients={props.recipients} label={recipient?.label} />
            </div>
          </div>
        </form>
      </div>
    </>
  );
}

function NativeControls(props: { external: boolean; children: import('react').ReactNode }) {
  return props.external ? null : <>{props.children}</>;
}

function pendingExternalRecipient(
  draft: string,
  recipients: ComposerRecipients | undefined,
): boolean {
  return recipientOf(draft) !== undefined || recipients?.initial !== undefined;
}

function AnsweringComposer(props: {
  external?: boolean | undefined;
  thinkingControl?: import('react').ReactNode;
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
  petPhase?: UiSession['phase'] | undefined;
  petVisible?: boolean | undefined;
  pet?: DesktopPetChoice | undefined;
  petScale?: number | undefined;
  onStop: () => void;
  onAnswer?: (payload: RequestAnswer) => void;
  onSelectWorkspace?: (workspaceId: string) => void;
  onCreateWorkspace?: (workspaceId: string, root?: string) => void;
  /** 在系统文件管理器里打开某个工作区的文件夹。**不给即菜单里不摆这个入口。** */
  onRevealWorkspace?: (workspaceId: string) => void;
  onSelectModel?: (profileId: string) => void;
}) {
  const interaction = useRequestInteraction();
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
        <DesktopPetSlot
          visible={props.petVisible}
          phase={props.petPhase}
          busy={props.busy}
          pet={props.pet}
          scale={props.petScale}
        />
        <div data-glass-layer="content">
          <div className={styles.body}>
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
            <div className={styles.toolbar}>
              <div className={styles.toolbarLeft} data-composer-tools="left">
                <ComposerFooter
                  external={props.external}
                  workspaceId={props.workspaceId}
                  workspaces={props.workspaces}
                  sandboxMode={props.sandboxMode}
                  dispatch={props.dispatch}
                  onSelectWorkspace={props.onSelectWorkspace}
                  onCreateWorkspace={props.onCreateWorkspace}
                  onRevealWorkspace={props.onRevealWorkspace}
                />
              </div>
              <div className={styles.toolbarRight}>
                <NativeControls external={props.external === true}>
                  <ComposerModel
                    models={props.models}
                    currentModelId={props.currentModelId}
                    onSelect={(profileId) => {
                      props.onSelectModel?.(profileId);
                    }}
                    onConfigure={() => {
                      props.dispatch({ type: 'open-settings', pane: 'model' });
                    }}
                  />
                  {/*
                   * **不在跑就不摆**：这一摆没有编辑器，圆钮既没得停也没得发，
                   * 摆一个点了没反应的钮比不摆更糟。在跑时它是唯一的逃生口——
                   * 那次运行真的还挂着，只有中断收得了场。
                   */}
                  {props.thinkingControl}
                </NativeControls>
                {props.busy ? (
                  <SendButton busy onStop={props.onStop} onSend={() => undefined} />
                ) : null}
              </div>
            </div>
          </div>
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
    external?: boolean | undefined;
    workspaceId: string;
    sandboxMode: ComposerState['sandboxMode'];
    /** `hidden` 在调用点之前已经早返回，所以这里只剩两种。 */
    placement: 'launchpad' | 'transcript';
    dispatch: (action: ComposerAction) => void;
    composerSendShortcut: ComposerSendShortcut;
    models?: readonly ListedModel[];
    currentModelId?: string | null;
    thinkingControl?: import('react').ReactNode;
    busy?: boolean;
    petPhase?: UiSession['phase'] | undefined;
    petVisible?: boolean | undefined;
    pet?: DesktopPetChoice | undefined;
    petScale?: number | undefined;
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
      external={props.external}
      workspaceId={props.workspaceId}
      sandboxMode={props.sandboxMode}
      placement={props.placement}
      workspaces={workspaces}
      dispatch={props.dispatch}
      models={props.models ?? []}
      currentModelId={props.currentModelId ?? null}
      thinkingControl={props.thinkingControl}
      composerSendShortcut={props.composerSendShortcut}
      pending={pending}
      busy={props.busy === true}
      {...(props.petPhase === undefined ? {} : { petPhase: props.petPhase })}
      {...(props.petVisible === undefined ? {} : { petVisible: props.petVisible })}
      {...(props.pet === undefined ? {} : { pet: props.pet })}
      {...(props.petScale === undefined ? {} : { petScale: props.petScale })}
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
