import type { UiAppearance } from './appearance.js';
import type { UiMessageEditor } from './message-editor.js';
import type { UiConfiguration } from './configuration.js';
import type { AssigneePresentation } from './presentation-types.js';

/** 插件目录 payload 归提供者定义，App 只识别不可伪造的归属信封。 */
export interface UiCatalogProvider {
  readonly owner: string;
  readonly items: unknown;
}

/** 插件 UI 可读取的目录摘要；不包含凭证或宿主配置对象。 */
export interface UiCatalog {
  workspaces(): Promise<readonly { readonly id: string; readonly name: string }[]>;
  models(): Promise<readonly { readonly id: string; readonly displayName: string }[]>;
  /** 只读取插件显式声明的目录组，不能借此调用任意控制方法。 */
  query(
    group: string,
    params?: Readonly<Record<string, unknown>>,
  ): Promise<readonly UiCatalogProvider[]>;
  capabilities(): Promise<readonly { readonly id: string; readonly enabled: boolean }[]>;
}

export interface UiNavigation {
  openOwner?(owner: string): void;
  insertReference?(reference: {
    readonly kind: string;
    readonly id: string;
    readonly label: string;
  }): void;
  openReference?(
    sourceKey: string,
    item: { readonly id: string; readonly label: string },
  ): void | Promise<void>;
  compose(input: { readonly text: string }): void;
  openSettings(): void;
  openRoute(route: string, input?: Readonly<Record<string, unknown>>): void;
}

export interface UiControlProxy {
  /** 只能调用当前 canonical owner 的方法命名空间。 */
  call(method: string, params?: Record<string, unknown>): Promise<unknown>;
}

export interface UiServices {
  readonly messageEditor?: UiMessageEditor | undefined;
  readonly sessions?: UiSessions | undefined;
  readonly events?: UiSessionEvents | undefined;
  readonly avatar?: UiAvatar | undefined;
  readonly inlineText?: UiMarkdown | undefined;
  readonly presentation?: { assignee(key: string): AssigneePresentation | undefined } | undefined;
  readonly configuration?: UiConfiguration | undefined;
  readonly feedback?:
    | {
        error(message: string): void;
        /** 非阻断降级；缺少出口时仍保留诊断，不冒充加载失败。 */
        warning?(message: string): void;
      }
    | undefined;
  readonly appearance?: UiAppearance | undefined;
  readonly files?: UiFiles | undefined;
  readonly markdown?: UiMarkdown | undefined;
  readonly textEditor?: UiTextEditor | undefined;
  readonly sourceEditor?: UiTextEditor | undefined;
  readonly catalog?: UiCatalog | undefined;
  readonly navigation?: UiNavigation | undefined;
  readonly control?: UiControlProxy | undefined;
}

/** 显式会话准备操作，不发送消息，也不修改输入草稿。 */
export interface UiSessions {
  ensure(input?: {
    readonly workspaceId?: string | undefined;
    readonly fresh?: boolean | undefined;
  }): Promise<{
    readonly workspaceId: string;
    readonly sessionId: string;
  }>;
}

export interface UiSessionEvents {
  subscribe(
    sessionId: string,
    listener: (frame: {
      readonly event: Readonly<Record<string, unknown>>;
      readonly seq: number;
      readonly runId: string;
      readonly replay: boolean;
    }) => void,
  ): () => void;
}

export interface UiAvatarInput {
  readonly fill?: boolean | undefined;
  readonly reference?:
    { readonly owner: string; readonly id: string; readonly path: string } | undefined;
  readonly agent?: string | undefined;
  readonly icon: string;
  readonly tone: string;
  readonly size?: number | undefined;
}
export interface UiAvatar {
  mount(
    container: HTMLElement,
    input: UiAvatarInput,
  ): {
    update(input: UiAvatarInput): void;
    dispose(): void;
  };
}

export type UiArchivePick =
  | { readonly kind: 'picked'; readonly path: string }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'unsupported' };

/** 仅返回用户通过系统对话框主动选取的路径，不提供任意文件读取权限。 */
export interface UiFiles {
  pickDirectory(): Promise<string | undefined>;
  pickArchive(): Promise<UiArchivePick>;
}

export interface UiMarkdownInput {
  readonly text: string;
  readonly live?: boolean | undefined;
}

/** Markdown 安全渲染由宿主统一提供；插件不依赖宿主组件或渲染框架。 */
export interface UiMarkdown {
  mount(
    container: HTMLElement,
    input: UiMarkdownInput,
  ): {
    update(input: UiMarkdownInput): void;
    dispose(): void;
  };
}

export type UiServicesFactory = (owner: string) => UiServices;

export interface UiTextEditorInput {
  readonly text: string;
  readonly onChange: (text: string) => void;
  readonly label: string;
  readonly hook?: string | undefined;
}

/** 框架无关控件端口；所有 DOM 与监听器均随 handle 一起释放。 */
export interface UiTextEditor {
  mount(
    container: HTMLElement,
    input: UiTextEditorInput,
  ): {
    update(input: UiTextEditorInput): void;
    dispose(): void;
  };
}
