import { parsePageNavigationRequest, type PageNavigationRequest } from './surface-navigation.js';
import { recordOf, exactKeys, nonEmptyText, smallJsonObjectOf } from './surface-parse-utils.js';
import { parseProcessGrantRequest, parseProcessGrantRevoke } from './surface-process-grants.js';
import { parseNotificationRequest } from './surface-notifications.js';
import type { ComposerInputTicket } from './composer-input.js';
import { parseComposerRequest } from './surface-composer-requests.js';
import { createConversationInputOf, type CreateConversationInput } from './surface-conversation.js';
import { validReportField, revealOffsetsFitHeight } from './surface-report-offsets.js';
import type { DesktopAppearanceRequest } from './surface-desktop-appearance.js';
import { parseAppearanceRequest } from './surface-appearance-requests.js';
import {
  parseSystemSettingsRequest,
  type SystemSettingsRequest,
} from './surface-system-settings.js';

export const SURFACE_PLATFORM_CAPABILITIES = [
  'workspace.current',
  'workspace.list',
  'workspace.select',
  'composer.insertText',
  'composer.draft',
  'composer.captureInput',
  'composer.applyInput',
  'composer.submitInput',
  'composer.presentInput',
  'composer.annotate',
  'composer.openModelMenu',
  'composer.holdSend',
  'catalog.read',
  'preference.read',
  'preference.write',
  'navigation.targets',
  'navigation.open',
  'navigation.location',
  'navigation.history',
  'conversation.current',
  'conversation.list',
  'conversation.create',
  'conversation.open',
  'conversation.replay',
  'conversation.reveal',
  'input-request.current',
  'input-request.answer',
  'external.open',
  'system.openSettings',
  'network.authorize',
  'folder.pick',
  'notification.deliver',
  'notification.requestPermission',
  'appearance.tokens',
  'appearance.dockState',
  'appearance.selectDockIcon',
  'appearance.installThemePack',
  'appearance.applyTheme',
  'appearance.previewThemePack',
  'appearance.clearPreview',
  'control.call',
  'topic.subscribe',
  'topic.unsubscribe',
  'surface.report',
  'surface.dismiss',
  'surface.openPanel',
  'surface.panel',
  'process-grants.authorize',
  'process-grants.revoke',
] as const;

/**
 * 小 JSON 载荷的上限（UTF-8 字节，序列化后）：输入框扩展写的附注与打开面板时交的参数。它们是
 * 一句话的配套信息，不是数据通道。
 */
export { SURFACE_SMALL_JSON_MAX_BYTES } from './surface-parse-utils.js';

/** 订阅标识由界面自带，便于先登记监听再发请求；长度上限防止把它当载荷通道。 */
export const SURFACE_SUBSCRIPTION_ID_MAX_LENGTH = 128;
/**
 * 界面上报的主体高度上限（CSS 像素）；超出即视为契约违例而不是截断。
 * 它只拦异常值：上报被拒时落点停在旧高度，内容较长的界面会在 iframe 里多出一条滚动条。
 */
export const SURFACE_REPORT_MAX_HEIGHT = 200_000;

/** 界面要求转录滚到的那张卡的键长度上限（与描述符键同一档）。 */
export const SURFACE_REVEAL_KEY_MAX_LENGTH = 128;
/** 单次位置快照的实例上限。 */
export const SURFACE_REVEAL_OFFSETS_MAX_COUNT = 256;

/** 界面取头像时那条相对路径的长度上限：它是一个引用，不是载荷。 */
export const SURFACE_AVATAR_PATH_MAX_LENGTH = 512;

/** 界面上报的读屏名上限（字符数）；它是一句话，不是正文。 */
export const SURFACE_REPORT_LABEL_MAX_LENGTH = 60;

/** 工具条触发钮上那几个字的上限（字符数）：一个短名，例如当前选中的目录名。 */
export const SURFACE_REPORT_CAPTION_MAX_LENGTH = 24;

/**
 * 界面上报给 App 的摘要：主体高度、计数与有无内容；App 据此绘制 iframe 之外的标题行。
 * 输入框工具条浮层（design §23.11）另认两格：`progress`（0–1，触发钮画成圆环）与
 * `label`（触发钮的读屏名）。平台只画，不解释它们说的是什么。
 */
export interface SurfaceReport {
  readonly dirty?: boolean | undefined;
  readonly composing?: boolean | undefined;
  readonly pendingWrites?: number | undefined;
  readonly height?: number | undefined;
  readonly revealOffsets?:
    readonly { readonly key: string; readonly top: number; readonly height: number }[] | undefined;
  readonly count?: number | undefined;
  readonly active?: boolean | undefined;
  readonly progress?: number | undefined;
  /** 贡献方拥有进度含义，平台不按百分比推断告警。 */
  readonly progressTone?: 'neutral' | 'warning' | undefined;
  readonly label?: string | undefined;
  /**
   * 工具条触发钮上紧挨图标的几个字（≤ {@link SURFACE_REPORT_CAPTION_MAX_LENGTH} 字，design §23.15 v2
   * 修订·偏差 2）：例如当前选中的目录名。平台只画，不解释。
   */
  readonly caption?: string | undefined;
  /**
   * 会话检视分区（design §23.22）：这一分区可见时，它替**本插件及其依赖插件**说话，App 自带的
   * 「任务」分区不再重复列这些插件的活动行。与它无依赖关系的插件的行照常显示。
   */
  readonly absorbsActivity?: boolean | undefined;
}

/** App 经独占端口推给界面的主题帧；`resync` 表示中间可能丢了事件，界面应重新取数。 */
export interface SurfaceTopicPush {
  readonly kind: 'topos.surface.topic';
  readonly subscriptionId: string;
  readonly event:
    | { readonly type: 'message'; readonly seq: number; readonly payload: unknown }
    | { readonly type: 'resync' };
}

/**
 * App 经独占端口推给 `transcript-card` 槽界面的那一组实时卡实例（design §23.22）：同一段转录里连续的、
 * 同一 owner 同一界面同一组键的实例，按转录顺序。连上时推一次，组内有变化即整组再推；只推给 owner
 * 自己的界面。
 */
export interface SurfaceInstancesPush {
  readonly kind: 'topos.surface.instances';
  readonly instances: readonly { readonly key: string; readonly payload: unknown }[];
}

export type SurfacePlatformCapability = (typeof SURFACE_PLATFORM_CAPABILITIES)[number];

export type SurfaceInputRequestAction =
  | { readonly kind: 'choice'; readonly choiceId: string; readonly value: string }
  | { readonly kind: 'choices'; readonly choiceIds: readonly string[]; readonly value: string }
  | { readonly kind: 'text'; readonly value: string }
  | { readonly kind: 'cancel' }
  | { readonly kind: 'unavailable' };

export type SurfacePlatformRequest =
  | { readonly capability: 'workspace.current'; readonly input: Readonly<Record<never, never>> }
  | { readonly capability: 'workspace.list'; readonly input: Readonly<Record<never, never>> }
  | { readonly capability: 'workspace.select'; readonly input: { readonly workspaceId: string } }
  | { readonly capability: 'composer.insertText'; readonly input: { readonly text: string } }
  /**
   * 读输入框此刻「这一句交给谁」（design §23.15 v2 修订·偏差 2）：`addressed` 说这一句是否交给调用方
   * （选中的是它的引擎行，或这条会话归它处理）；`engine` **只在选中的引擎行属于调用方时回它**，
   * 别的插件的一律答 `null`；`modelMenu` 说此刻有没有可打开的模型菜单。
   */
  | { readonly capability: 'composer.draft'; readonly input: Readonly<Record<never, never>> }
  | { readonly capability: 'composer.presentInput'; readonly input: { readonly active: boolean } }
  | { readonly capability: 'composer.captureInput'; readonly input: Readonly<Record<never, never>> }
  | {
      readonly capability: 'composer.applyInput';
      readonly input: { readonly ticket: ComposerInputTicket; readonly text: string };
    }
  | {
      readonly capability: 'composer.submitInput';
      readonly input: { readonly ticket: ComposerInputTicket; readonly text: string };
    }
  /**
   * 写调用方插件自己的那一份提交附注（`annotations[调用方]`）；`null` 清掉。键由平台按调用方定，
   * 界面自报的任何归属都不认；别的插件的那一份读不到也写不了。
   */
  | {
      readonly capability: 'composer.annotate';
      readonly input: { readonly value: Readonly<Record<string, unknown>> | null };
    }
  /**
   * 打开承载这块界面的输入框自带的模型菜单，由用户自己挑选；界面不能指定或改写所选模型。
   * 回 `{ accepted }`：此刻没有可打开的菜单即 `false`。
   */
  | {
      readonly capability: 'composer.openModelMenu';
      readonly input: Readonly<Record<never, never>>;
    }
  /**
   * 请承载这块界面的输入框暂停 / 恢复发送（草稿照旧可编辑、不清空）。只在这一句交给调用方时
   * 作数，别的插件说了不算；界面卸下即自动恢复。回 `{ accepted }`。
   */
  | { readonly capability: 'composer.holdSend'; readonly input: { readonly held: boolean } }
  | {
      readonly capability: 'catalog.read';
      readonly input:
        | { readonly kind: 'models' | 'assets' | 'summons' }
        | { readonly kind: 'plugin'; readonly id: string }
        /**
         * 召唤目录里一位的头像字节（`summons` 卡上的 `{ id, path }` 引用）。由宿主按已装的包与工作区
         * 逐项核对，界面拿不到目录之外的文件。
         */
        | { readonly kind: 'avatar'; readonly id: string; readonly path: string };
    }
  | { readonly capability: 'preference.read'; readonly input: { readonly key: 'keepAwake' } }
  | {
      readonly capability: 'preference.write';
      readonly input: { readonly key: 'keepAwake'; readonly value: boolean };
    }
  | PageNavigationRequest
  | { readonly capability: 'navigation.targets'; readonly input: Readonly<Record<never, never>> }
  | { readonly capability: 'navigation.open'; readonly input: { readonly handle: string } }
  | { readonly capability: 'conversation.current'; readonly input: Readonly<Record<never, never>> }
  | { readonly capability: 'conversation.list'; readonly input: Readonly<Record<never, never>> }
  | { readonly capability: 'conversation.create'; readonly input: CreateConversationInput }
  | {
      readonly capability: 'conversation.open';
      readonly input: { readonly workspaceId: string; readonly sessionId: string };
    }
  | { readonly capability: 'conversation.replay'; readonly input: Readonly<Record<never, never>> }
  /**
   * 把转录滚到本插件的某张键控卡（design §23.22）：平台只在**调用方插件自己**的卡里找这个键，
   * 回 `{ revealed }`；别家插件的卡不认。
   */
  | { readonly capability: 'conversation.reveal'; readonly input: { readonly key: string } }
  | { readonly capability: 'input-request.current'; readonly input: Readonly<Record<never, never>> }
  | {
      readonly capability: 'input-request.answer';
      readonly input: { readonly action: SurfaceInputRequestAction };
    }
  | { readonly capability: 'external.open'; readonly input: { readonly url: string } }
  | SystemSettingsRequest
  | { readonly capability: 'network.authorize'; readonly input: { readonly host: string } }
  | { readonly capability: 'folder.pick'; readonly input: Readonly<Record<never, never>> }
  | {
      readonly capability: 'notification.deliver';
      readonly input: { readonly title: string; readonly body: string };
    }
  | {
      readonly capability: 'notification.requestPermission';
      readonly input: Readonly<Record<never, never>>;
    }
  | { readonly capability: 'appearance.tokens'; readonly input: Readonly<Record<never, never>> }
  | DesktopAppearanceRequest
  | {
      readonly capability: 'appearance.installThemePack';
      readonly input: { readonly pack: Readonly<Record<string, unknown>> };
    }
  | {
      readonly capability: 'appearance.applyTheme';
      readonly input: { readonly appearance: Readonly<Record<string, unknown>> };
    }
  | {
      readonly capability: 'appearance.previewThemePack';
      readonly input: { readonly pack: Readonly<Record<string, unknown>> };
    }
  | {
      readonly capability: 'appearance.clearPreview';
      readonly input: Readonly<Record<never, never>>;
    }
  | {
      readonly capability: 'control.call';
      readonly input: {
        readonly method: string;
        readonly params: Readonly<Record<string, unknown>>;
      };
    }
  | {
      readonly capability: 'topic.subscribe';
      readonly input: { readonly subscriptionId: string; readonly topic: string };
    }
  | {
      readonly capability: 'topic.unsubscribe';
      readonly input: { readonly subscriptionId: string };
    }
  | { readonly capability: 'surface.report'; readonly input: SurfaceReport }
  /**
   * 请求 App 收起承载这张界面的浮层（焦点在 iframe 里按 Esc 时由 ui-api 客户端统一转发）。
   * 只作用于发出它的那个端口所属的界面会话；该位置没有可收起的浮层时 App 拒收。
   */
  | { readonly capability: 'surface.dismiss'; readonly input: Readonly<Record<never, never>> }
  /**
   * 打开**调用方插件自己**声明的一块面板（`conversation-overlay` 槽、`launch: 'surface'`，design §23.15
   * v2 修订·裁决 ⑦）：位置与外框由 App 定，`input` 原样交给面板（`surface.panel` 读回）。别家的面板
   * 打不开。
   */
  | {
      readonly capability: 'surface.openPanel';
      readonly input: {
        readonly surface: string;
        readonly input: Readonly<Record<string, unknown>>;
      };
    }
  /** 面板读回打开它时交的那份 `input`；不是面板（或没人交过）即空对象。 */
  | { readonly capability: 'surface.panel'; readonly input: Readonly<Record<never, never>> }
  | {
      readonly capability: 'process-grants.authorize';
      readonly input: {
        readonly requests: readonly {
          readonly requestId: string;
          readonly executableId: string;
          readonly command: string;
        }[];
      };
    }
  /** 撤销调用方插件自己声明的进程授权（收窄权限，平台不弹确认）。 */
  | {
      readonly capability: 'process-grants.revoke';
      readonly input: {
        readonly requests: readonly {
          readonly requestId: string;
          readonly executableId: string;
        }[];
      };
    };

function parseWorkspaceRequest(
  capability: string,
  input: Readonly<Record<string, unknown>>,
): SurfacePlatformRequest | null {
  if (capability === 'workspace.current' || capability === 'workspace.list') {
    return exactKeys(input, []) ? { capability, input: {} } : null;
  }
  if (capability === 'workspace.select') {
    return exactKeys(input, ['workspaceId']) && nonEmptyText(input.workspaceId)
      ? { capability, input: { workspaceId: input.workspaceId } }
      : null;
  }
  if (capability === 'composer.insertText') {
    return exactKeys(input, ['text']) && nonEmptyText(input.text)
      ? { capability, input: { text: input.text } }
      : null;
  }
  return parseComposerRequest(capability, input);
}

function parseCatalogRequest(
  capability: string,
  input: Readonly<Record<string, unknown>>,
): SurfacePlatformRequest | null {
  if (capability === 'catalog.read') {
    const localKinds = ['models', 'assets', 'summons'] as const;
    if (
      exactKeys(input, ['kind']) &&
      typeof input.kind === 'string' &&
      (localKinds as readonly string[]).includes(input.kind)
    ) {
      return {
        capability,
        input: { kind: input.kind as (typeof localKinds)[number] },
      };
    }
    if (
      exactKeys(input, ['kind', 'id', 'path']) &&
      input.kind === 'avatar' &&
      nonEmptyText(input.id) &&
      nonEmptyText(input.path) &&
      input.path.length <= SURFACE_AVATAR_PATH_MAX_LENGTH
    ) {
      return { capability, input: { kind: 'avatar', id: input.id, path: input.path } };
    }
    return exactKeys(input, ['kind', 'id']) && input.kind === 'plugin' && nonEmptyText(input.id)
      ? { capability, input: { kind: 'plugin', id: input.id } }
      : null;
  }
  if (capability === 'preference.read') {
    return exactKeys(input, ['key']) && input.key === 'keepAwake'
      ? { capability, input: { key: 'keepAwake' } }
      : null;
  }
  if (capability === 'preference.write') {
    return exactKeys(input, ['key', 'value']) &&
      input.key === 'keepAwake' &&
      typeof input.value === 'boolean'
      ? { capability, input: { key: 'keepAwake', value: input.value } }
      : null;
  }
  return null;
}

function parseNavigationRequest(
  capability: string,
  input: Readonly<Record<string, unknown>>,
): SurfacePlatformRequest | null {
  const page = parsePageNavigationRequest(capability, input);
  if (page !== null) {
    return page;
  }
  if (capability === 'navigation.targets') {
    return exactKeys(input, []) ? { capability, input: {} } : null;
  }
  if (capability === 'navigation.open') {
    return exactKeys(input, ['handle']) && nonEmptyText(input.handle)
      ? { capability, input: { handle: input.handle } }
      : null;
  }
  if (capability === 'control.call') {
    const params = recordOf(input.params);
    return exactKeys(input, ['method', 'params']) && nonEmptyText(input.method) && params !== null
      ? { capability, input: { method: input.method, params } }
      : null;
  }
  return null;
}

function parseConversationRequest(
  capability: string,
  input: Readonly<Record<string, unknown>>,
): SurfacePlatformRequest | null {
  if (
    capability === 'conversation.current' ||
    capability === 'conversation.list' ||
    capability === 'conversation.replay'
  ) {
    return exactKeys(input, []) ? { capability, input: {} } : null;
  }
  if (capability === 'conversation.reveal') {
    return exactKeys(input, ['key']) &&
      nonEmptyText(input.key) &&
      input.key.length <= SURFACE_REVEAL_KEY_MAX_LENGTH
      ? { capability, input: { key: input.key } }
      : null;
  }
  if (capability === 'conversation.create') {
    const parsed = createConversationInputOf(input);
    return parsed === null ? null : { capability, input: parsed };
  }
  if (capability === 'conversation.open') {
    return exactKeys(input, ['workspaceId', 'sessionId']) &&
      nonEmptyText(input.workspaceId) &&
      nonEmptyText(input.sessionId)
      ? {
          capability,
          input: { workspaceId: input.workspaceId, sessionId: input.sessionId },
        }
      : null;
  }
  return null;
}

function inputRequestActionOf(value: unknown): SurfaceInputRequestAction | null {
  const action = recordOf(value);
  if (action === null || typeof action.kind !== 'string') {
    return null;
  }
  if (action.kind === 'cancel' || action.kind === 'unavailable') {
    return exactKeys(action, ['kind']) ? { kind: action.kind } : null;
  }
  if (action.kind === 'text') {
    return exactKeys(action, ['kind', 'value']) && nonEmptyText(action.value)
      ? { kind: 'text', value: action.value }
      : null;
  }
  if (action.kind === 'choice') {
    return exactKeys(action, ['kind', 'choiceId', 'value']) &&
      nonEmptyText(action.choiceId) &&
      nonEmptyText(action.value)
      ? { kind: 'choice', choiceId: action.choiceId, value: action.value }
      : null;
  }
  if (action.kind !== 'choices' || !exactKeys(action, ['kind', 'choiceIds', 'value'])) {
    return null;
  }
  const choiceIds = action.choiceIds;
  return Array.isArray(choiceIds) &&
    choiceIds.length > 0 &&
    choiceIds.every(nonEmptyText) &&
    nonEmptyText(action.value)
    ? { kind: 'choices', choiceIds, value: action.value }
    : null;
}

function parseInputRequest(
  capability: string,
  input: Readonly<Record<string, unknown>>,
): SurfacePlatformRequest | null {
  if (capability === 'input-request.current') {
    return exactKeys(input, []) ? { capability, input: {} } : null;
  }
  if (capability !== 'input-request.answer' || !exactKeys(input, ['action'])) {
    return null;
  }
  const action = inputRequestActionOf(input.action);
  return action === null ? null : { capability, input: { action } };
}

function parseExternalRequest(
  capability: string,
  input: Readonly<Record<string, unknown>>,
): SurfacePlatformRequest | null {
  if (capability !== 'external.open') {
    // 交给应用之外的两类：系统浏览器与系统设置页。
    return parseSystemSettingsRequest(capability, input);
  }
  return exactKeys(input, ['url']) && nonEmptyText(input.url)
    ? { capability, input: { url: input.url } }
    : null;
}

function subscriptionIdOf(value: unknown): string | null {
  return nonEmptyText(value) && value.length <= SURFACE_SUBSCRIPTION_ID_MAX_LENGTH ? value : null;
}

function parseTopicRequest(
  capability: string,
  input: Readonly<Record<string, unknown>>,
): SurfacePlatformRequest | null {
  if (capability === 'topic.subscribe') {
    const subscriptionId = subscriptionIdOf(input.subscriptionId);
    return exactKeys(input, ['subscriptionId', 'topic']) &&
      subscriptionId !== null &&
      nonEmptyText(input.topic)
      ? { capability, input: { subscriptionId, topic: input.topic } }
      : null;
  }
  if (capability === 'topic.unsubscribe') {
    const subscriptionId = subscriptionIdOf(input.subscriptionId);
    return exactKeys(input, ['subscriptionId']) && subscriptionId !== null
      ? { capability, input: { subscriptionId } }
      : null;
  }
  return null;
}

function parseReportRequest(
  capability: string,
  input: Readonly<Record<string, unknown>>,
): SurfacePlatformRequest | null {
  if (capability === 'surface.dismiss' || capability === 'surface.panel') {
    return exactKeys(input, []) ? { capability, input: {} } : null;
  }
  if (capability === 'surface.openPanel') {
    const panelInput = smallJsonObjectOf(input.input);
    return exactKeys(input, ['surface', 'input']) &&
      nonEmptyText(input.surface) &&
      panelInput !== null
      ? { capability, input: { surface: input.surface, input: panelInput } }
      : null;
  }
  const keys = Object.keys(input);
  if (
    capability !== 'surface.report' ||
    keys.length === 0 ||
    !keys.every((key) =>
      validReportField(key, input[key], {
        maxHeight: SURFACE_REPORT_MAX_HEIGHT,
        maxCount: SURFACE_REVEAL_OFFSETS_MAX_COUNT,
        maxKeyLength: SURFACE_REVEAL_KEY_MAX_LENGTH,
        maxCaptionLength: SURFACE_REPORT_CAPTION_MAX_LENGTH,
        maxLabelLength: SURFACE_REPORT_LABEL_MAX_LENGTH,
      }),
    )
  ) {
    return null;
  }
  if (input.revealOffsets !== undefined) {
    if (!revealOffsetsFitHeight(input.revealOffsets, input.height)) {
      return null;
    }
  }
  return { capability, input: { ...input } as SurfaceReport };
}

export function parseSurfacePlatformRequest(
  capability: string,
  value: unknown,
): SurfacePlatformRequest | null {
  const input = recordOf(value);
  if (input === null) {
    return null;
  }
  return (
    parseWorkspaceRequest(capability, input) ??
    parseCatalogRequest(capability, input) ??
    parseNavigationRequest(capability, input) ??
    parseConversationRequest(capability, input) ??
    parseInputRequest(capability, input) ??
    parseExternalRequest(capability, input) ??
    parseNotificationRequest(capability, input) ??
    (capability === 'network.authorize' &&
    exactKeys(input, ['host']) &&
    typeof input.host === 'string'
      ? { capability, input: { host: input.host } }
      : null) ??
    (capability === 'folder.pick' && exactKeys(input, []) ? { capability, input: {} } : null) ??
    parseAppearanceRequest(capability, input) ??
    parseTopicRequest(capability, input) ??
    parseProcessGrantRequest(capability, input) ??
    parseProcessGrantRevoke(capability, input) ??
    parseReportRequest(capability, input)
  );
}
