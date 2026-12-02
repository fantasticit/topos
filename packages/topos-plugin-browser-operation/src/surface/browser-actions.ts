import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
export interface TaskIdentity {
  workspaceId: string;
  sessionId: string;
  title?: string;
}
export async function authorizeNavigation(
  client: PluginSurfaceClient,
  task: TaskIdentity,
  address: string,
  allowWrite: boolean,
) {
  const current = (await client.call('conversation.current')) as TaskIdentity;
  if (current.workspaceId !== task.workspaceId || current.sessionId !== task.sessionId) {
    throw new Error('TARGET_CHANGED');
  }
  const url = new URL(address.trim());
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('INVALID_ADDRESS');
  }
  await client.callControl('browser-operation.grant', {
    taskId: task.sessionId,
    origins: [url.origin],
    actions: allowWrite ? ['navigate', 'inspect', 'click', 'type'] : ['navigate', 'inspect'],
    expiresAt: Date.now() + 300000,
  });
  return client.callControl('browser-operation.execute', {
    taskId: task.sessionId,
    action: { kind: 'navigate', url: url.href },
  });
}
