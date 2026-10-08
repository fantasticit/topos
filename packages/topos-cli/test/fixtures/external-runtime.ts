import type { ProcessContext } from '@topos/core';
import { createStandaloneExternalRuntime } from '@topos/plugin-external-agent/node';
import type { PluginProcessRunAttachmentProvider, ProcessSupervisor } from '@topos/plugin-node-api';

import { openSession, openWorkspace } from '@/commands/runtime-scopes.js';
import type { EnvTable } from '@/commands/config.js';

export function createCliExternalRuntime(
  context: ProcessContext,
  userId: string,
  env: EnvTable,
  processSupervisor?: ProcessSupervisor,
  processRuns?: PluginProcessRunAttachmentProvider,
) {
  return createStandaloneExternalRuntime({
    context,
    userId,
    env,
    processSupervisor,
    processRuns,
    openWorkspace: (workspaceId) =>
      openWorkspace(context, { userId, workspaceId, createIfMissing: true }),
    openSession,
  });
}
