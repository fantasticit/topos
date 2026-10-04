import type { BlobStore, InputResponder, ProcessRunner, WorkspaceContext } from '@topos/core';

import type { ToposHost } from './host.js';
import type { ModelProfile } from './types.js';

export interface WiringInput {
  readonly host: ToposHost;
  readonly workspace: WorkspaceContext;
  readonly profile: ModelProfile;
  readonly sessionId: string;
  readonly job: {
    readonly runner: ProcessRunner;
    readonly blobs: BlobStore;
    readonly cwd: string;
    readonly env: Readonly<Record<string, string>>;
    readonly shell: readonly string[];
  };
  readonly ask: InputResponder;
  readonly signal: AbortSignal;
}
