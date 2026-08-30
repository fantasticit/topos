import type { UiDisposer } from './types.js';
import type { SummarySpec } from './summary.js';

export interface ToolPresentation {
  /** 仅在同次工具调用被该 owner 的公开引用承接时隐藏成功工具行。 */
  readonly suppressWhenReference?: string | undefined;
  readonly label: string;
  readonly tone: string;
  readonly icon: string;
  readonly output: 'markdown' | 'plain';
  /** 有限 DSL 或生产端算好的摘要描述；App 不执行清单里携带的任意代码。 */
  readonly summary?: SummarySpec | undefined;
}

/** 动态工具名的有限模式：前缀之后首个分隔符划开提供者与工具名。 */
export interface ToolPresentationPattern extends Omit<ToolPresentation, 'label'> {
  readonly prefix: string;
  readonly separator: string;
  readonly labelPrefix: string;
}

export interface AssigneePresentation {
  readonly label: string;
  readonly tone: string;
  readonly kind?: string | undefined;
  readonly icon?: string | undefined;
}

export interface ProcessKindPresentation {
  readonly label: string;
  readonly tone?: string | undefined;
  readonly icon?: string | undefined;
}

export interface ReplayBodySpec {
  readonly path: string;
  readonly itemPath?: string;
}
export interface ReplayPresentation {
  readonly label: string;
  readonly summary?: SummarySpec;
  readonly body?: ReplayBodySpec;
  readonly contextEffect?: 'historical-only';
}
export interface PluginPresentationManifest {
  readonly replay?: Readonly<Record<string, ReplayPresentation>>;
  readonly tools?: Readonly<Record<string, ToolPresentation>> | undefined;
  readonly toolPatterns?: readonly ToolPresentationPattern[] | undefined;
  readonly assignees?: Readonly<Record<string, AssigneePresentation>> | undefined;
  readonly processKinds?: Readonly<Record<string, ProcessKindPresentation>> | undefined;
}

type Owned<T> = T & { readonly owner: string };

export interface PresentationRegistry {
  register(owner: string, manifest: PluginPresentationManifest): UiDisposer;
  replay(key: string): Owned<ReplayPresentation> | undefined;
  tool(name: string): Owned<ToolPresentation> | undefined;
  assignee(key: string): Owned<AssigneePresentation> | undefined;
  processKind(key: string): Owned<ProcessKindPresentation> | undefined;
  subscribe(listener: () => void): UiDisposer;
  disposeOwner(owner: string): void;
}
