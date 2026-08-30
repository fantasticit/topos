import type { InputResponder, WorkspaceContext } from '@topos/core';
import type { WorkExecutorRegistry } from '@topos/plugin-work';

import type { ToposHost } from './host.js';
import type { ModelProfile } from './types.js';

export interface WiringInput {
  readonly host: ToposHost;
  readonly workspace: WorkspaceContext;
  readonly profile: ModelProfile;
  readonly sessionId: string;
  readonly executors: WorkExecutorRegistry;
  readonly ask: InputResponder;
  readonly signal: AbortSignal;
}
