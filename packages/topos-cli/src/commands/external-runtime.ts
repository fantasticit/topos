import type { ProcessContext } from '@topos/core';
import { cleanupExternalResources } from '@topos/plugin-external-agent';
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

const runtimes = new WeakMap<
  ProcessContext,
  Map<string, ReturnType<typeof createCliExternalRuntime>>
>();
export function cliExternalRuntime(context: ProcessContext, userId: string, env: EnvTable) {
  let users = runtimes.get(context);
  if (users === undefined) {
    users = new Map();
    runtimes.set(context, users);
  }
  let runtime = users.get(userId);
  if (runtime === undefined) {
    runtime = createCliExternalRuntime(context, userId, env);
    users.set(userId, runtime);
  }
  return runtime;
}
export async function closeCliExternalRuntime(context: ProcessContext): Promise<void> {
  try {
    await cleanupExternalResources(
      [...(runtimes.get(context)?.values() ?? [])].map((runtime) => () => runtime.close()),
    );
  } finally {
    runtimes.delete(context);
  }
}
