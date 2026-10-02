import type { ToposHost } from '../host.js';
import { assistantStore, type AssistantProfile } from '@topos/plugin-assistant-channels';

const pending = new WeakMap<ToposHost, Promise<unknown>>();

/** 默认助理的创建及会话准备串行化，重复点击和多个窗口共享同一份记录。 */
export function localAssistantFor(
  host: ToposHost,
  workspaceId?: string,
): Promise<AssistantProfile> {
  const result = (pending.get(host) ?? Promise.resolve()).then(async () => {
    const store = assistantStore(host.process.docs, host.userId);
    const profiles = await store.list();
    const activeId = await store.active();
    let profile =
      profiles.find((one) => one.id === activeId) ??
      profiles.find((one) => one.id === 'local-assistant');
    if (profile === undefined) {
      const workspace = workspaceId ?? (await host.listWorkspaces())[0]?.id;
      if (!workspace) {
        throw new Error('请先添加工作区，再打开本地助理。');
      }
      await host.workspaceOf(workspace);
      profile = await store.save({
        id: 'local-assistant',
        name: '本地助理',
        workspaceId: workspace,
        enabled: true,
        sandboxMode: 'read-only',
      });
    }
    if (!profile.enabled) {
      throw new Error('本地助理已停用，请在助理设置中启用。');
    }
    await host.workspaceOf(profile.workspaceId);
    const sessions = await host.listSessions(profile.workspaceId);
    if (!sessions.some((one) => one.sessionId === profile.sessionId)) {
      await host.createSession(profile.sessionId, profile.workspaceId);
    }
    return profile;
  });
  pending.set(
    host,
    result.catch(() => undefined),
  );
  return result;
}
