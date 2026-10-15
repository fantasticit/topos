import type { InputResponder, WorkspaceContext } from '@topos/core';

import type { ToposHost } from './host.js';
import type { ModelProfile } from './types.js';

export interface WiringInput {
  readonly host: ToposHost;
  readonly workspace: WorkspaceContext;
  readonly profile: ModelProfile;
  readonly sessionId: string;
  /** 交给运行贡献的宿主执行环境快照（`PluginRunContext.environment`）。 */
  readonly env: Readonly<Record<string, string>>;
  readonly ask: InputResponder;
  readonly signal: AbortSignal;
}
