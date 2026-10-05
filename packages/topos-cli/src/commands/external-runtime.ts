import type { ProcessContext } from '@topos/core';
import { createStandaloneExternalRuntime } from '@topos/plugin-external-agent/node';
import type { ProcessSupervisor } from '@topos/plugin-node-api';
import type { EnvTable } from './config.js';
import { openWorkspace, openSession } from './runtime-scopes.js';

export function createCliExternalRuntime(
  context: ProcessContext,
  userId: string,
  env: EnvTable,
  processSupervisor?: ProcessSupervisor,
) {
  return createStandaloneExternalRuntime({
    context,
    userId,
    env,
    processSupervisor,
    openWorkspace: (workspaceId) =>
      openWorkspace(context, { userId, workspaceId, createIfMissing: true }),
    openSession,
  });
}
