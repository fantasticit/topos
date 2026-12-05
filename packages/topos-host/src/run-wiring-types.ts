import type { InputResponder, WorkspaceContext } from '@topos/core';

import type { ToposHost } from './host.js';
import type { ModelProfile } from './types.js';

export interface WiringInput {
  readonly host: ToposHost;
  readonly workspace: WorkspaceContext;
  /** 装配只读模型档案的上下文窗口这一格；没有平台模型的装配（会话工具访问）不给。 */
  readonly profile: Pick<ModelProfile, 'contextWindow'> | undefined;
  readonly sessionId: string;
  /** 本轮可能是只读（交互取提交的模式，无人值守取预先批准的模式）；只决定落点建不建。 */
  readonly readOnlyRun: boolean;
  /** 交给运行贡献的宿主执行环境快照（`PluginRunContext.environment`）。 */
  readonly env: Readonly<Record<string, string>>;
  readonly ask: InputResponder;
  readonly signal: AbortSignal;
}
