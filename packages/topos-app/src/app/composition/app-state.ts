import { readFirstPaintHint } from '@/app/bootstrap/first-paint.js';
import { withoutRequest, type UiSession } from '@/features/conversation/model/index.js';
import { loadAppShortcuts } from '@/features/preferences/data/index.js';
import type { PreferenceAction } from '@/features/preferences/model/index.js';
import { desktopPetById, type InstalledDesktopPet } from '@/features/preferences/model/index.js';
import {
  DEFAULT_COMPOSER_SEND_SHORTCUT,
  type AppShortcuts,
  type ComposerSendShortcut,
} from '@/features/preferences/model/index.js';
import { readStandalonePetSnapshot } from '@/platform/desktop/standalone-pet-window.js';
import { type Appearance } from '@/shared/theme/appearance-types.js';
import { DEFAULT_APPEARANCE } from '@/shared/theme/appearance.js';
import { clampDesktopPetScale } from '@/shared/lib/desktop-pet-scale.js';
import type { SandboxChoice } from '../../shared/lib/slash.js';
import { NATIVE_SKIN, nativeSkinOf, type SkinManifest } from '../../shared/theme/skin.js';
import type { MainRoute } from '../routing/nav.js';

export interface AppState {
  readonly currentSessionId: string | null;
  /**
   * 此刻开着哪一层浮层。**命令面板与设置互斥**：两层都能盖住整屏，同时开着的话
   * `Esc` 该退哪一层没有定论（命令面板自己的逐层退出裁决同一条理由）。
   */
  readonly overlay: 'none' | 'settings' | 'palette';
  readonly settingsPane?: 'assistants' | 'appearance' | 'pet' | 'model' | undefined;
  readonly route: MainRoute;
  readonly scheme: 'light' | 'dark';
  readonly font: Appearance['font'];
  readonly typeSize: Appearance['typeSize'];
  readonly monoFont: Appearance['monoFont'];
  readonly codeSize: Appearance['codeSize'];
  readonly motion: Appearance['motion'];
  readonly fontSmoothing: Appearance['fontSmoothing'];
  readonly petVisible: boolean;
  readonly selectedPetId: string;
  readonly petScale: number;
  readonly pets: readonly InstalledDesktopPet[];
  readonly skin: SkinManifest;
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
   * 等着被插进输入框的那一份技能标识。**空串即没有。**
   *
   * 它是「在别的页面上选中一份技能」与「输入框把它插进去」之间的那一格。做成状态
   * 而不是直接调编辑器：插件页与输入框不在同一棵子树上，硬拉一条引用过去等于让
   * 一个纯展示件知道编辑器的存在。输入框消费掉之后**必须把它清空**——不清的话
   * 每次重渲染都会再插一枚芯片，同一份技能被装载好几遍。
   */
  readonly pendingSkill: string;
  /**
   * 等着被填进输入框的**一段裸文本**（召唤时带进来的那句开场白）。**空串即没有。**
   *
   * 与 `pendingSkill` 是两格而不是一格：那一格插的是一枚 mention 节点
   * （`@skill{x}`，模型看得见的是一个引用），这一格插的是用户自己会去改的一句话。
   * 合成一格就得在消费那一端按内容猜该插哪种，而猜错不报错——插成 mention 的那句
   * 开场白会变成一个不存在的技能引用。
   *
   * 输入框消费掉之后**必须回报空串**，理由与 `pendingSkill` 逐字相同：不清的话每次
   * 重渲染都会再填一遍。
   */
  readonly pendingPrompt: string;
}

export function initialState(): AppState {
  const firstPaint = readFirstPaintHint();
  const previousPet =
    typeof localStorage === 'undefined' ? undefined : readStandalonePetSnapshot(localStorage);
  const initialPets: readonly InstalledDesktopPet[] =
    previousPet?.pet?.origin === 'user' ? [{ ...previousPet.pet, origin: 'user' }] : [];
  return {
    currentSessionId: null,
    overlay: 'none',
    route: 'launchpad',
    /*
     * **配色档取上一次的绘制结果，不取出厂缺省。**
     *
     * 缺省是亮色，而真正用哪一档要等宿主首轮拉取回话——那几百毫秒里整副外壳是亮的，
     * 随后整个换成暗色（用户原话：「先是白的，再是黑的」）。预涂脚本已经在第一帧
     * 之前把它写到根节点上了（`public/first-paint.js`），这里是同一件事在 React
     * 这一侧的那一半：两边说同一个档，才不会在挂载那一刻自己把自己改回去。
     *
     * 没记过 / 记坏了就是 `'light'`，逐字退回今天的行为。
     */
    scheme: firstPaint?.scheme ?? 'light',
    font: DEFAULT_APPEARANCE.font,
    typeSize: DEFAULT_APPEARANCE.typeSize,
    monoFont: DEFAULT_APPEARANCE.monoFont,
    codeSize: DEFAULT_APPEARANCE.codeSize,
    motion: DEFAULT_APPEARANCE.motion,
    fontSmoothing: DEFAULT_APPEARANCE.fontSmoothing,
    petVisible: firstPaint?.petVisible ?? previousPet?.visible ?? true,
    selectedPetId: firstPaint?.selectedPetId ?? previousPet?.selectedPetId ?? 'mai-senpai',
    petScale: firstPaint?.petScale ?? previousPet?.petScale ?? 1,
    pets: initialPets,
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
    pendingSkill: '',
    pendingPrompt: '',
  };
}

export const initialStateFrom = (value: AppState | undefined): AppState => value ?? initialState();

export function desktopPetPropsOf(
  state: AppState,
  inlinePetVisible = true,
  desktopPetEnabled = true,
) {
  return {
    petVisible: desktopPetEnabled && state.petVisible && inlinePetVisible,
    petScale: state.petScale,
    pet: desktopPetById(state.selectedPetId, state.pets),
  };
}

export type AppAction =
  | PreferenceAction
  | {
      readonly type: 'open-settings';
      readonly pane?: 'assistants' | 'appearance' | 'pet' | 'model';
    }
  | { readonly type: 'close-settings' }
  | { readonly type: 'open-palette' }
  | { readonly type: 'close-palette' }
  | { readonly type: 'select-session'; readonly sessionId: string }
  | { readonly type: 'route'; readonly route: AppState['route'] }

  /**
   * 盘上那份主题清单变了，重读一遍。**只动清单，不动此刻用着的那张**。
   *
   * 与 `hydrate-appearance` 分开是必需的：用户往主题目录里拷了一份新主题时，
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
   * 把一份技能选进输入框。**空串是「消费掉了」**，由输入框自己发回来。
   *
   * 落到哪一屏由这里决定而不是调用方：调用方（插件页那个按钮）不该知道
   * "有没有会话"这件事，而摆错屏的后果是用户看不见自己刚选中了什么。
   */
  | { readonly type: 'compose-skill'; readonly skill: string }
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
    return { ...state, overlay: 'settings', settingsPane: action.pane };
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

export function reduceApp(state: AppState, action: AppAction): AppState {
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
  if (action.type === 'compose-skill') {
    return composeSkill(state, action.skill);
  }
  if (action.type === 'compose-prompt') {
    return composePrompt(state, action.text, action.keepRoute === true);
  }
  if (action.type === 'route') {
    return { ...state, route: action.route };
  }
  if (action.type === 'scheme') {
    return { ...state, scheme: action.scheme };
  }
  if (action.type === 'appearance') {
    return patchAppearance(state, action.appearance);
  }
  const petState = reducePetPreferences(state, action);
  if (petState !== undefined) {
    return petState;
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

function reducePetPreferences(state: AppState, action: AppAction): AppState | undefined {
  if (action.type === 'pet-visibility') {
    return { ...state, petVisible: action.visible };
  }
  if (action.type === 'pet-selection') {
    return { ...state, selectedPetId: action.id };
  }
  if (action.type === 'pet-scale') {
    return { ...state, petScale: clampDesktopPetScale(action.scale) };
  }
  return action.type === 'pets' ? { ...state, pets: action.pets } : undefined;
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

/** 把一份技能选进输入框。**空串是「消费掉了」**，此时一个字都不许动路由。 */
function composeSkill(state: AppState, skill: string): AppState {
  if (skill === '') {
    return { ...state, pendingSkill: '' };
  }
  return {
    ...state,
    pendingSkill: skill,
    // 插件页上没有输入框。落到有输入框的那一屏：正开着会话就回转录，否则回起始页。
    route: state.currentSessionId === null ? 'launchpad' : 'transcript',
  };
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
 * 切换的话，用户一进来就被从他原来那一屏甩到起始页——实测形态是带 `route: 'library'`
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
    scheme: appearance.scheme ?? state.scheme,
    font: appearance.font ?? state.font,
    typeSize: appearance.typeSize ?? state.typeSize,
    monoFont: appearance.monoFont ?? state.monoFont,
    codeSize: appearance.codeSize ?? state.codeSize,
    motion: appearance.motion ?? state.motion,
    fontSmoothing: appearance.fontSmoothing ?? state.fontSmoothing,
    petVisible: appearance.petVisible ?? state.petVisible,
    selectedPetId: appearance.selectedPetId ?? state.selectedPetId,
    petScale: appearance.petScale ?? state.petScale,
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
 * id 就是盘上的目录名，也是 `desktop.skin.save` / `desktop.skin.remove` 唯一认得的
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
