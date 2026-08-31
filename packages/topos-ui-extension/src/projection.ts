/** 插件只能修改自己命名空间下的转录行；宿主提供序号与运行归属。 */
export interface UiProjectedRow {
  readonly references?: readonly UiReference[] | undefined;
  readonly activity?: UiActivity | undefined;
  readonly displayIdentity?: UiDisplayIdentity | undefined;
  readonly group?: string | undefined;
  readonly frozen?: boolean | undefined;
  readonly id: string;
  readonly kind: 'notice' | 'text' | 'extension';
  readonly text: string;
  /** 领域数据归插件解释；宿主只保存并透传，不据此选择内置组件。 */
  readonly payload?: unknown;
  readonly placement?: 'body' | 'turnTail' | undefined;
  readonly status?: string | undefined;
  readonly name?: string | undefined;
}

export interface UiReference {
  readonly namespace: string;
  readonly key: string;
  readonly label: string;
}

export interface UiActivity {
  readonly assignee?: string | undefined;
  readonly agent?: string | undefined;
  readonly kind?: string | undefined;
  readonly title: string;
  readonly label: string;
  readonly status?: string | undefined;
  readonly tone?: string | undefined;
  readonly icon?: string | undefined;
}

export type UiRowMutation =
  | { readonly op: 'insert' | 'upsert'; readonly row: UiProjectedRow }
  | { readonly op: 'remove'; readonly id: string };

export interface UiProjectionContext {
  readonly ownedRows: readonly UiOwnedRow[];
  readonly seq: number;
  readonly runId?: string | undefined;
}

export interface UiDisplayIdentity {
  readonly namespace: string;
  readonly key: string;
  readonly priority: number;
}

export interface UiOwnedRow extends UiProjectedRow {
  readonly seq: number;
  readonly runId?: string | undefined;
}

export type UiRowProjector = (
  event: Readonly<Record<string, unknown>>,
  context: UiProjectionContext,
) => readonly UiRowMutation[];
