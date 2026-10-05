import type { InputResponder, WorkspaceContext } from '@topos/core';

import type { ToposHost } from './host.js';
import type { ModelProfile } from './types.js';

export interface WiringInput {
  readonly host: ToposHost;
  readonly workspace: WorkspaceContext;
  readonly profile: ModelProfile;
  readonly sessionId: string;
  /** Team 的外部成员运行器继承的宿主执行环境；不是 Work 后台作业配置。 */
  readonly env: Readonly<Record<string, string>>;
  readonly ask: InputResponder;
  readonly signal: AbortSignal;
}
