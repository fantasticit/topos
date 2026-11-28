import { ControlError } from '@topos/core/plugin-control';
import { createPluginSessionAccess } from './plugin-session-access.js';
import { withPluginSessionPresentation } from './plugin-session-presentation.js';
import type { ToposHost } from './host.js';

/** 直接打开与任务列表可见性无关；存在性仍由宿主权威校验。 */
export async function resolveSession(host: ToposHost, workspaceId: string, sessionId: string) {
  try {
    if (!(await createPluginSessionAccess(host).exists!(workspaceId, sessionId))) {
      throw new ControlError('NOT_FOUND', '目标会话不可用，请刷新列表后重试。');
    }
    return await withPluginSessionPresentation(
      host,
      host.sessions.get(sessionId) ?? { workspaceId, sessionId, phase: 'idle' },
    );
  } catch (error) {
    if (error instanceof ControlError) {
      throw error;
    }
    throw new ControlError('SESSION_RESOLVE_FAILED', '对话无法读取，请重试。');
  }
}

/** 包含激活等待与贡献投影的总时限；晚到结果不再进入 RPC 应答。 */
export async function sessionResolveDeadline<T>(operation: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new ControlError('SESSION_RESOLVE_TIMEOUT', '对话加载超时，请重试。')),
      10000,
    );
  });
  try {
    return await Promise.race([Promise.resolve().then(operation), deadline]);
  } finally {
    clearTimeout(timer!);
  }
}
