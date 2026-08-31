import type { UiServices } from './services.js';
import type { UiRowProjector } from './projection.js';

/** App 公开的全部扩展座位。插件只能坐进来，不能自行发明座位。 */
export const UI_SLOT_NAMES = [
  'markdown.fence',
  'transcript.row',
  'transcript.tool',
  'transcript.turnTail',
  'transcript.aside',
  'panes.tab',
  'panes.action',
  'panes.route',
  'nav.item',
  'composer.plus',
  'composer.action',
  'mention.source',
  'settings.section',
] as const;

export type UiSlotName = (typeof UI_SLOT_NAMES)[number];
export type UiScope = 'root' | 'session-maybe' | 'session';
export type UiDisposer = () => void;

/**
 * 外来界面不依赖 App 的 React 版本。它只拿一个容器、只读输入与能力代理，并负责清理。
 * 这只是 Interface，不是安全边界；同 realm 的插件仍能访问页面全局对象。
 */
export type UiMount<Input = unknown> = (
  container: HTMLElement,
  input: Input,
  context: UiMountContext,
) => void | UiDisposer | UiMountHandle<Input>;

export interface UiMountHandle<Input = unknown> {
  update(input: Input): void;
  dispose(): void;
}

export interface UiMountContext {
  readonly owner: string;
  readonly services: UiServices;
  /** mount 中途失败时也会清理已经注册的资源。 */
  readonly onDispose?: ((dispose: UiDisposer) => void) | undefined;
}

interface ContributionBase {
  readonly id: string;
  readonly order?: number | undefined;
  readonly scope?: UiScope | undefined;
  readonly mount: UiMount;
  /** 插件自带图标；不依赖宿主预先认识某个图标名。 */
  readonly mountIcon?: UiMount | undefined;
}

export interface TranscriptRowContribution extends ContributionBase {
  readonly key: string;
  readonly project?: UiRowProjector | undefined;
}

export interface TranscriptToolContribution extends ContributionBase {
  readonly key: string;
}

/** 围栏正文由 Markdown 解析器提供，插件不需要解析宿主 DOM。 */
export interface UiMarkdownFenceInput {
  readonly code: string;
  readonly language: string;
  readonly live: boolean;
  readonly workspaceId?: string | undefined;
  readonly sessionId?: string | undefined;
}

export interface MarkdownFenceContribution extends ContributionBase {
  /** 小写围栏语言标识；同一语言只允许一个 owner 注册。 */
  readonly key: string;
}

export type TranscriptTurnTailContribution = ContributionBase;
export interface TranscriptAsideContribution extends ContributionBase {
  readonly region?: 'activity' | 'sidepanel' | undefined;
  readonly launcher?: UiMount | undefined;
}
export interface UiSidePanelState {
  readonly isOpen: boolean;
  open(): void;
  close(): void;
  setAvailable(available: boolean): void;
}

export interface PaneTabContribution extends ContributionBase {
  readonly label: string;
  readonly icon?: string | undefined;
}

export interface PaneActionContribution extends ContributionBase {
  /** 宿主页签键或插件页签贡献 id；同一目标允许多个动作按 order 排序。 */
  readonly target: string;
}

export interface PaneRouteContribution extends ContributionBase {
  readonly key: string;
  readonly title: string;
}

export interface NavItemContribution extends ContributionBase {
  readonly label: string;
  readonly route: string;
  readonly icon?: string | undefined;
}

export interface ComposerPlusContribution extends ContributionBase {
  readonly placement?: 'menu' | 'commands' | undefined;
  readonly label: string;
  readonly icon?: string | undefined;
  readonly commands?:
    | ((input: UiMentionQuery, context: UiMountContext) => Promise<readonly UiComposerCommand[]>)
    | undefined;
}

export interface UiComposerCommand {
  readonly mountIcon?: UiMount | undefined;
  /** 贡献内的稳定键；宿主用 owner + contribution.id + id 隔离。 */
  readonly id: string;
  readonly label: string;
  readonly description?: string | undefined;
  readonly execute: (context: UiMountContext) => void | Promise<void>;
}

export interface ComposerActionContribution extends ContributionBase {
  readonly label: string;
  readonly icon?: string | undefined;
  readonly placement?: 'toolbar' | 'selection' | undefined;
}

export interface MentionSourceContribution extends ContributionBase {
  readonly parseLegacy?:
    | ((
        text: string,
      ) => { readonly id: string; readonly label: string; readonly rest: string } | undefined)
    | undefined;
  readonly key: string;
  readonly label: string;
  readonly query?:
    | ((input: UiMentionQuery, context: UiMountContext) => Promise<readonly UiMentionItem[]>)
    | undefined;
  readonly open?:
    ((item: UiMentionItem, context: UiMountContext) => void | Promise<void>) | undefined;
}

export interface UiMentionItem {
  readonly id: string;
  readonly label: string;
  readonly description?: string | undefined;
}

export interface UiMentionQuery {
  readonly query: string;
  readonly workspaceId?: string | undefined;
  readonly sessionId?: string | undefined;
}

export interface SettingsSectionContribution extends ContributionBase {
  readonly label: string;
  readonly description: string;
}

export interface UiContributionMap {
  readonly 'markdown.fence': MarkdownFenceContribution;
  readonly 'transcript.row': TranscriptRowContribution;
  readonly 'transcript.tool': TranscriptToolContribution;
  readonly 'transcript.turnTail': TranscriptTurnTailContribution;
  readonly 'transcript.aside': TranscriptAsideContribution;
  readonly 'panes.tab': PaneTabContribution;
  readonly 'panes.action': PaneActionContribution;
  readonly 'panes.route': PaneRouteContribution;
  readonly 'nav.item': NavItemContribution;
  readonly 'composer.plus': ComposerPlusContribution;
  readonly 'composer.action': ComposerActionContribution;
  readonly 'mention.source': MentionSourceContribution;
  readonly 'settings.section': SettingsSectionContribution;
}

export type UiContribution<S extends UiSlotName = UiSlotName> = UiContributionMap[S] & {
  readonly owner: string;
  readonly slot: S;
};

export type KeyedSlotName =
  'markdown.fence' | 'transcript.row' | 'transcript.tool' | 'panes.route' | 'mention.source';

export interface UiOwnerRegistrar {
  register<S extends UiSlotName>(slot: S, contribution: UiContributionMap[S]): void;
}

export type UiActivation = (
  registrar: UiOwnerRegistrar,
) => void | UiDisposer | Promise<void | UiDisposer>;

export interface UiExtensionRegistry {
  register<S extends UiSlotName>(
    owner: string,
    slot: S,
    contribution: UiContributionMap[S],
  ): UiDisposer;
  activate(owner: string, activation: UiActivation): Promise<UiDisposer>;
  list<S extends UiSlotName>(slot: S, scope?: UiScope): readonly UiContribution<S>[];
  keyed<S extends KeyedSlotName>(
    slot: S,
    key: string,
    scope?: UiScope,
  ): UiContribution<S> | undefined;
  subscribe(listener: () => void): UiDisposer;
  disposeOwner(owner: string): void;
}
