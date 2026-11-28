import { asSession } from '@/features/conversation/data/sessions-parse.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

/** 请求超时后不再交付解析结果，避免重试期间发生晚到导航。 */
export async function resolveConversation(
  bridge: Pick<HostBridge, 'call'>,
  workspaceId: string,
  sessionId: string,
) {
  let timer: ReturnType<typeof setTimeout>;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('对话加载超时，请重试。')), 12000);
  });
  try {
    const value = await Promise.race([
      bridge.call('session.resolve', { workspaceId, sessionId }),
      deadline,
    ]);
    const session = asSession(value);
    if (session.workspaceId !== workspaceId || session.sessionId !== sessionId) {
      throw new Error('目标对话与请求不一致，请重新打开。');
    }
    return session;
  } finally {
    clearTimeout(timer!);
  }
}
