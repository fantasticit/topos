import { readFirstPaintHint } from '@/app/bootstrap/first-paint.js';
import { withoutRequest, type UiSession } from '@/features/conversation/model/index.js';
import { loadAppShortcuts } from '@/features/preferences/data/index.js';
import type { PreferenceAction } from '@/features/preferences/model/index.js';
import {
  DEFAULT_COMPOSER_SEND_SHORTCUT,
  type AppShortcuts,
  type ComposerSendShortcut,
} from '@/features/preferences/model/index.js';
import { type Appearance } from '@/shared/theme/appearance-types.js';
import { DEFAULT_APPEARANCE } from '@/shared/theme/appearance.js';
import {
  resolveScheme,
  systemScheme,
  type SchemePreference,
} from '@/shared/theme/scheme-preference.js';
import type { SandboxChoice } from '../../shared/lib/slash.js';
import { NATIVE_SKIN, nativeSkinOf, type SkinManifest } from '../../shared/theme/skin.js';
import type { SettingsPane } from './settings-nav.js';
import type { MainRoute } from '../routing/nav.js';

export interface AppState {
  readonly currentSessionId: string | null;
  /**
   * 此刻开着哪一层浮层。**命令面板与设置互斥**：两层都能盖住整屏，同时开着的话
   * `Esc` 该退哪一层没有定论（命令面板自己的逐层退出裁决同一条理由）。
   */
  readonly overlay: 'none' | 'settings' | 'palette';
  readonly settingsPane?: 'appearance' | SettingsPane | undefined;
  readonly settingsSection?: string | undefined;
  readonly route: MainRoute;
  /**
   * 插件页里正开着哪个插件的配置二级页（topos-plugin-config-subpage 裁决 2）。只在 `route === 'plugins'`
   * 时有意义：`reduceApp` 保证任何离开插件页的动作、以及侧栏再点「插件」，都把它清掉。
   */
  readonly pluginConfig?:
    | {
        readonly pluginId: string;
        readonly returnSettings?:
          { readonly pane: SettingsPane; readonly title: string } | undefined;
      }
    | undefined;
  readonly scheme: 'light' | 'dark';
  readonly schemePreference?: SchemePreference | undefined;
  readonly systemScheme?: 'light' | 'dark' | undefined;
  readonly font: Appearance['font'];
  readonly typeSize: Appearance['typeSize'];
  readonly monoFont: Appearance['monoFont'];
  readonly codeSize: Appearance['codeSize'];
  readonly motion: Appearance['motion'];
  readonly fontSmoothing: Appearance['fontSmoothing'];
  readonly reduceTransparency: boolean;
  readonly skin: SkinManifest;
  /** 最近一次已进入 reducer 的外观提交，用于识别异步写盘后的渲染进度。 */
  readonly appearanceCommitId?: number;
  readonly skins: readonly SkinManifest[];
  readonly sessions: readonly UiSession[];
  /**
   * 这一次提交用哪一档沙箱。**词汇表在 `slash.ts`，这里不另抄一份**——
   * 抄一份的下场是菜单摆得出某一档而类型不收它（`danger-full-access` 就是这么
   * 被夹掉的）。
   */
  readonly sandboxMode: SandboxChoice;
  readonly workspaceId: string;
  readonly sidebarCollapsed: boolean;
  readonly appShortcuts: AppShortcuts;
  readonly composerSendShortcut: ComposerSendShortcut;
  /** 用户每次主动切换都递增；只用于裁决并发的配置读取，不写入宿主。 */
  readonly composerSendShortcutRevision?: number;
  readonly composerSendShortcutHydration?:
    { readonly requestId: number; readonly revision: number } | undefined;
  /**
   * 等着被填进输入框的**一段裸文本**（召唤时带进来的那句开场白）。**空串即没有。**
   *
   * 输入框消费掉之后**必须回报空串**：不清的话每次重渲染都会再填一遍。
   */
  readonly pendingPrompt: string;
}

export function initialState(): AppState {
  const firstPaint = readFirstPaintHint();
  const system = systemScheme();
  const preference = firstPaint?.schemePreference ?? firstPaint?.scheme ?? 'system';
  return {
    currentSessionId: null,
    overlay: 'none',
    route: 'launchpad',
    /*
     * **首帧与预涂脚本按同一份偏好解析。**
     *
     * 缺省是亮色，而真正用哪一档要等宿主首轮拉取回话——那几百毫秒里整副外壳是亮的，
     * 随后整个换成暗色（用户原话：「先是白的，再是黑的」）。预涂脚本已经在第一帧
     * 之前把它写到根节点上了（`public/first-paint.js`），这里是同一件事在 React
     * 这一侧的那一半：两边说同一个档，才不会在挂载那一刻自己把自己改回去。
     *
     * 没记过 / 记坏了就跟随系统；无法读取系统外观时才落回亮色。
     */
    scheme: resolveScheme(preference, system),
    schemePreference: preference,
    systemScheme: system,
    font: DEFAULT_APPEARANCE.font,
    typeSize: DEFAULT_APPEARANCE.typeSize,
    monoFont: DEFAULT_APPEARANCE.monoFont,
    codeSize: DEFAULT_APPEARANCE.codeSize,
    motion: DEFAULT_APPEARANCE.motion,
    fontSmoothing: DEFAULT_APPEARANCE.fontSmoothing,
    reduceTransparency: false,
    skin: NATIVE_SKIN,
    skins: [],
    sessions: [],
    /*
     * **开箱即完全访问。**
     *
     * 这一档不经沙箱接缝（`topos-sandbox` D2）：工作区边界不生效，命令改得动本机
     * 任何文件。把它定成缺省是一次显式的产品决定——省掉每开一个会话先拨一次开关，
     * 代价是那道边界从第一句话起就不在。
     *
     * **只有这一处放宽**，两道闸没跟着开：宿主对"客户端没说"仍兜底
     * `workspace-write`（`control.ts` 的 `sandboxOf`），运行时关键路径照旧挡在
     * 不受限分支之前（`guard.ts` 的 `runtimeCriticalOutside`）——完全访问放开的是
     * 工作区之外的读写，不是让 agent 去改自己的会话日志与审计链。
     */
    sandboxMode: 'danger-full-access',
    workspaceId: '',
    sidebarCollapsed: false,
    appShortcuts: loadAppShortcuts(),
    composerSendShortcut: DEFAULT_COMPOSER_SEND_SHORTCUT,
    pendingPrompt: '',
  };
}

export const initialStateFrom = (value: AppState | undefined): AppState => value ?? initialState();

export type AppAction =
  | {
      readonly type: 'restore-location';
      readonly location: import('@/app/shell/use-navigation-history.js').NavigationLocation;
    }
  | PreferenceAction
  | { readonly type: 'appearance-commit'; readonly id: number }
  | {
      readonly type: 'open-settings';
      readonly pane?: 'appearance' | SettingsPane;
      readonly section?: string;
    }
  | { readonly type: 'close-settings' }
  | { readonly type: 'open-palette' }
  | { readonly type: 'close-palette' }
  | { readonly type: 'select-session'; readonly sessionId: string }
  | { readonly type: 'route'; readonly route: AppState['route'] }
  | {
      readonly type: 'open-plugin-config';
      readonly pluginId: string;
      readonly returnSettings?: { readonly pane: SettingsPane; readonly title: string } | undefined;
    }
  | { readonly type: 'close-plugin-config' }

  /**
   * 盘上那份主题清单变了，重读一遍。**只动清单，不动此刻用着的那张**。
   *
   * 与 `hydrate-appearance` 分开是必需的：用户往开放目录里拷了一份新主题时，
   * 盘上记着的 `skinId` 一个字都没变——走灌回那条路等于顺手把当前皮肤重算一遍，
   * 而它本该原样不动。反过来，只认 `skinId` 的话新主题永远进不了选择器。
   */
  | { readonly type: 'sessions'; readonly sessions: readonly UiSession[] }
  | { readonly type: 'sandbox'; readonly sandboxMode: AppState['sandboxMode'] }
  | { readonly type: 'workspace'; readonly workspaceId: string }
  | { readonly type: 'begin'; readonly sessionId: string; readonly workspaceId: string }
  | { readonly type: 'answer'; readonly requestId: string }
  | { readonly type: 'sidebar'; readonly collapsed: boolean }

  /**
   * 把一段裸文本填进输入框。**空串是「消费掉了」**，由输入框自己发回来。
   *
   * 缺省落到起始页，用于召唤专家的新任务；提交失败与队列撤回编辑会明确要求保留路由。
   */
  | {
      readonly type: 'compose-prompt';
      readonly text: string;
      /**
       * **别动路由。**
       *
       * 缺省那一档恒落起始页——它的来源是「召唤一位专家」，而那一下刚建出一个新任务。
       * 另两种来源是**提交失败时把原文放回输入框**与**队列撤回编辑**（会话队列的副作用：
       * 提交不再往对话流里画，而输入框在 `onSend` 之后就清空了），那一档用户正看着这条
       * 对话，被拽到起始页只会让他以为刚才那句话发到别处去了。
       */
      readonly keepRoute?: true | undefined;
    };

/**
 * 浮层那几条单独一格。**分出来是为了给 `reduceApp` 让出复杂度**（`complexity` 那道闸），
 * 顺带把"哪几条动作在动同一格状态"摆到了一处。
 */
function reduceOverlay(state: AppState, action: AppAction): AppState | undefined {
  if (action.type === 'open-settings') {
    return {
      ...state,
      overlay: 'settings',
      settingsPane: action.pane,
      settingsSection: action.section,
    };
  }
  if (action.type === 'close-settings') {
    return { ...state, overlay: 'none' };
  }
  if (action.type === 'open-palette') {
    return { ...state, overlay: 'palette' };
  }
  if (action.type === 'close-palette') {
    // 只收自己那一层：设置正开着时按 `⌘K` 不该把设置也一起关掉。
    return state.overlay === 'palette' ? { ...state, overlay: 'none' } : state;
  }
  return undefined;
}

/**
 * 配置二级页只属于「插件」页：任何把 route 带离插件页的动作，以及 `route` 动作本身（侧栏再点
 * 「插件」也是它），都让二级页收回列表。放在 reducer 出口一处判，而不是让每条改 route 的分支各记一笔。
 */
function withoutPluginConfig(state: AppState): AppState {
  return { ...state, pluginConfig: undefined };
}

function settlePluginConfig(next: AppState, action: AppAction): AppState {
  if (next.pluginConfig === undefined || (next.route === 'plugins' && action.type !== 'route')) {
    return next;
  }
  return withoutPluginConfig(next);
}

function reducePluginConfig(state: AppState, action: AppAction): AppState | undefined {
  if (action.type === 'open-plugin-config') {
    return {
      ...state,
      route: 'plugins',
      ...(action.returnSettings === undefined ? {} : { overlay: 'none' as const }),
      pluginConfig: {
        pluginId: action.pluginId,
        ...(action.returnSettings === undefined ? {} : { returnSettings: action.returnSettings }),
      },
    };
  }
  if (action.type === 'close-plugin-config') {
    if (state.pluginConfig === undefined) {
      return state;
    }
    const target = state.pluginConfig.returnSettings;
    const next = withoutPluginConfig(state);
    return target === undefined
      ? next
      : { ...next, overlay: 'settings', settingsPane: target.pane };
  }
  return undefined;
}

export function reduceApp(state: AppState, action: AppAction): AppState {
  if (action.type === 'restore-location') {
    const target = action.location;
    return {
      ...state,
      route: target.route,
      workspaceId: target.workspaceId,
      currentSessionId: target.sessionId,
      overlay: target.settings ? 'settings' : 'none',
      settingsPane: target.settings?.pane,
      settingsSection: target.settings?.section,
      pluginConfig: target.pluginConfig,
    };
  }
  if (action.type === 'appearance-commit') {
    return { ...state, appearanceCommitId: action.id };
  }
  const opened = reducePluginConfig(state, action);
  return settlePluginConfig(opened ?? reduceAppCore(state, action), action);
}

function reduceAppCore(state: AppState, action: AppAction): AppState {
  const composerShortcut = reduceComposerSendShortcut(state, action);
  if (composerShortcut !== undefined) {
    return composerShortcut;
  }
  const overlay = reduceOverlay(state, action);
  if (overlay !== undefined) {
    return overlay;
  }
  if (action.type === 'select-session') {
    return { ...state, currentSessionId: action.sessionId, route: 'transcript' };
  }
  if (action.type === 'begin') {
    return {
      ...state,
      currentSessionId: action.sessionId,
      workspaceId: action.workspaceId,
      route: 'launchpad',
    };
  }
  if (action.type === 'compose-prompt') {
    return composePrompt(state, action.text, action.keepRoute === true);
  }
  if (action.type === 'route') {
    return { ...state, route: action.route };
  }
  if (
    action.type === 'scheme' ||
    action.type === 'scheme-preference' ||
    action.type === 'system-scheme'
  ) {
    return reduceScheme(state, action);
  }
  if (action.type === 'appearance') {
    return patchAppearance(state, action.appearance);
  }
  if (action.type === 'skin') {
    return selectSkin(state, action.skin);
  }
  if (action.type === 'skins') {
    return { ...state, skins: mergeSkins(action.skins, state.skin) };
  }
  if (action.type === 'forget-skin') {
    return forgetSkin(state, action.id);
  }
  if (action.type === 'hydrate-appearance') {
    return hydrateAppearance(state, action);
  }
  if (action.type === 'sessions') {
    return settled({ ...state, sessions: action.sessions });
  }
  if (action.type === 'sandbox') {
    return { ...state, sandboxMode: action.sandboxMode };
  }
  if (action.type === 'workspace') {
    return enterWorkspace(state, action.workspaceId);
  }
  if (action.type === 'sidebar') {
    return { ...state, sidebarCollapsed: action.collapsed };
  }
  if (action.type === 'app-shortcuts') {
    return { ...state, appShortcuts: action.shortcuts };
  }
  return answerRequest(state, action);
}

function reduceScheme(
  state: AppState,
  action: Extract<PreferenceAction, { type: 'scheme' | 'scheme-preference' | 'system-scheme' }>,
): AppState {
  if (action.type === 'system-scheme') {
    return {
      ...state,
      systemScheme: action.scheme,
      scheme: state.schemePreference === 'system' ? action.scheme : state.scheme,
    };
  }
  const preference = action.type === 'scheme' ? action.scheme : action.preference;
  return {
    ...state,
    schemePreference: preference,
    scheme: resolveScheme(preference, state.systemScheme ?? systemScheme()),
  };
}

function answerRequest(state: AppState, action: AppAction): AppState {
  if (action.type !== 'answer') {
    return state;
  }
  return {
    ...state,
    sessions: state.sessions.map((session) =>
      session.sessionId === state.currentSessionId
        ? {
            ...session,
            pendingRequests: withoutRequest(session.pendingRequests, action.requestId),
          }
        : session,
    ),
  };
}

function reduceComposerSendShortcut(state: AppState, action: AppAction): AppState | undefined {
  const revision = state.composerSendShortcutRevision ?? 0;
  if (action.type === 'composer-send-shortcut') {
    return {
      ...state,
      composerSendShortcut: action.shortcut,
      composerSendShortcutRevision: revision + 1,
    };
  }
  if (action.type === 'begin-composer-send-shortcut-hydration') {
    return {
      ...state,
      composerSendShortcutHydration: { requestId: action.requestId, revision },
    };
  }
  if (action.type !== 'hydrate-composer-send-shortcut') {
    return undefined;
  }
  const pending = state.composerSendShortcutHydration;
  if (pending === undefined || pending.requestId !== action.requestId) {
    return state;
  }
  const consumed = { ...state, composerSendShortcutHydration: undefined };
  if (pending.revision !== revision || action.shortcut === undefined) {
    return consumed;
  }
  return { ...consumed, composerSendShortcut: action.shortcut };
}

/**
 * 把一段裸文本填进输入框。**空串是「消费掉了」**，此时一个字都不许动路由。
 *
 * 与上面那一条**刻意不同**：召唤专家时恒落起始页，因为那一下刚建出一个新任务；
 * 提交失败与队列撤回编辑传 `keepRoute`，继续留在当前会话。路由语义由来源明确声明，
 * 不按“有没有会话”猜。
 */
function composePrompt(state: AppState, text: string, keepRoute: boolean): AppState {
  if (text === '' || keepRoute) {
    return { ...state, pendingPrompt: text };
  }
  return { ...state, pendingPrompt: text, route: 'launchpad' };
}

/**
 * **换工作区就是换视野**：当前那段对话属于上一个空间，不该继续挂在新空间的界面上。
 *
 * 此前这里只改 `workspaceId`，于是 A 空间的对话留在主区，而侧栏那一列任务已经换成
 * B 的了——同一屏里两个工作区。落到 `launchpad`（那句「今天做点什么」）而不是空转录：
 * 空着的转录区说不清是"没有对话"还是"还没加载出来"。
 *
 * **但「落位」不是「切换」。** 启动时工作区从空串落到第一个可用的那个（宿主
 * `workspace.list` 回来之后），那不是用户换了视野，而是视野第一次有了值。把它也当成
 * 切换的话，用户一进来就被从他原来那一屏甩到起始页——实测形态是带着文件页的路由
 * 启动，启动期那次落位当场把路由改回 `launchpad`，资料库根本没机会渲染。
 * 切到自己身上同理，是空操作。
 */
function enterWorkspace(state: AppState, workspaceId: string): AppState {
  if (workspaceId === state.workspaceId || state.workspaceId === '') {
    return { ...state, workspaceId };
  }
  return { ...state, workspaceId, currentSessionId: null, route: 'launchpad' };
}

/**
 * **清单里没有它，就不许还指着它。**
 *
 * `currentSessionId` 是一个可以指空的引用：归档、清空、按空间过滤、宿主重连重推——
 * 每一样都会把它指向的那一条从清单里拿掉，而它自己不会跟着变。实测到的现象是
 * "刚归档掉的任务还停在屏幕正中"。
 *
 * 做成一条**不变量**而不是在归档那条路上补一句：逐个动作去补的话，下一个会改清单的
 * 动作照样再犯一次，而那次同样不会有任何东西报错。
 *
 * **只在正看着那段对话时才改路由**：用户在资料库里时清单变化不该把他拽走。
 */
function settled(state: AppState): AppState {
  const current = state.currentSessionId;
  if (current === null || state.sessions.some((session) => session.sessionId === current)) {
    return state;
  }
  return {
    ...state,
    currentSessionId: null,
    route: state.route === 'transcript' ? 'launchpad' : state.route,
  };
}

function patchAppearance(state: AppState, appearance: Partial<Appearance>): AppState {
  return {
    ...state,
    ...(appearance.font === undefined ? {} : { font: appearance.font }),
    ...(appearance.typeSize === undefined ? {} : { typeSize: appearance.typeSize }),
    ...(appearance.monoFont === undefined ? {} : { monoFont: appearance.monoFont }),
    ...(appearance.codeSize === undefined ? {} : { codeSize: appearance.codeSize }),
    ...(appearance.motion === undefined ? {} : { motion: appearance.motion }),
    ...(appearance.fontSmoothing === undefined ? {} : { fontSmoothing: appearance.fontSmoothing }),
    ...(appearance.reduceTransparency === undefined
      ? {}
      : { reduceTransparency: appearance.reduceTransparency }),
    ...(appearance.skin === undefined ? {} : { skin: appearance.skin }),
  };
}

function selectSkin(state: AppState, skin: SkinManifest): AppState {
  const skins =
    skin.origin === 'user'
      ? [skin, ...state.skins.filter((entry) => entry.id !== skin.id)]
      : state.skins;
  return {
    ...state,
    skin,
    skins,
    scheme: skin.origin === 'native' ? state.scheme : skin.appearance,
    schemePreference: skin.origin === 'native' ? state.schemePreference : skin.appearance,
  };
}

function hydrateAppearance(
  state: AppState,
  action: Extract<AppAction, { type: 'hydrate-appearance' }>,
): AppState {
  const appearance = action.appearance ?? {};
  const skin =
    state.skin.origin === 'user'
      ? state.skin
      : (action.skins.find((entry) => entry.id === appearance.skinId) ??
        nativeSkinOf(appearance.skinId ?? '') ??
        (appearance.skinId === undefined ? NATIVE_SKIN : state.skin));
  return {
    ...state,
    skins: mergeSkins(action.skins, state.skin),
    skin,
    schemePreference: appearance.schemePreference ?? appearance.scheme ?? state.schemePreference,
    scheme: resolveScheme(
      appearance.schemePreference ?? appearance.scheme ?? state.schemePreference ?? 'system',
      state.systemScheme ?? systemScheme(),
    ),
    font: appearance.font ?? state.font,
    typeSize: appearance.typeSize ?? state.typeSize,
    monoFont: appearance.monoFont ?? state.monoFont,
    codeSize: appearance.codeSize ?? state.codeSize,
    motion: appearance.motion ?? state.motion,
    fontSmoothing: appearance.fontSmoothing ?? state.fontSmoothing,
    reduceTransparency: appearance.reduceTransparency ?? state.reduceTransparency,
  };
}

function mergeSkins(
  loaded: readonly SkinManifest[],
  current: SkinManifest,
): readonly SkinManifest[] {
  if (current.origin !== 'user' || loaded.some((entry) => entry.id === current.id)) {
    return dedupeSkins(loaded);
  }
  return dedupeSkins([current, ...loaded]);
}

/**
 * **同一个 id 只留一条，先来的赢；名字不参与。**
 *
 * id 是主题包的稳定身份，也是外观平台选择与持久化时使用的键。
 * 那把键。两条共用一个 id 时，它们对任何写操作都是同一张皮肤，摆两张卡片只是让
 * 用户去点一个分不清的选择——而 React 的 `key` 也会重号。
 *
 * 按名字折叠则是另一回事，**刻意不做**：从图片建的主题一律叫「我的主题」，
 * 按名字去重会把几张互不相干的壁纸吞成一张。
 */
function dedupeSkins(skins: readonly SkinManifest[]): readonly SkinManifest[] {
  const seen = new Set<string>();
  return skins.filter((entry) => {
    if (seen.has(entry.id)) {
      return false;
    }
    seen.add(entry.id);
    return true;
  });
}

function forgetSkin(state: AppState, id: string): AppState {
  const skins = state.skins.filter((entry) => entry.id !== id);
  if (state.skin.id !== id) {
    return { ...state, skins };
  }
  return { ...state, skins, skin: NATIVE_SKIN };
}
