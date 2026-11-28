import type { PluginSessionPresentation } from '@topos/plugin-contract';
import {
  createPluginExtensionSlotAccess,
  materializePluginSessionPresentation,
} from '@topos/plugin-runtime';

import { storedSessionPresentation } from './session-initialization.js';
import type { ToposHost } from './host.js';
import type { HostSession } from './types.js';

/** 逐项物化已激活插件拥有的会话展示字段；宿主不解释字段来自哪个插件。 */
export async function withPluginSessionPresentation(
  host: ToposHost,
  session: HostSession,
): Promise<HostSession> {
  const stored = await storedSessionPresentation(host, session.workspaceId, session.sessionId);
  const projected = await materializePluginSessionPresentation(host.pluginContributions, {
    runtime: host.process,
    userId: host.userId,
    extensionSlots: createPluginExtensionSlotAccess(host.pluginContributions),
    session: { sessionId: session.sessionId, workspaceId: session.workspaceId },
  });
  const active =
    stored && host.pluginContributions?.activePlugins().some((one) => one.id === stored.owner);
  const identity = stored?.presentation.identity;
  const fallback =
    stored && identity && !active
      ? { ...stored.presentation, identity: { name: identity.name, avatar: identity.avatar } }
      : stored?.presentation;
  const presentation = fallback ? { ...fallback, ...projected } : projected;
  if (presentation === undefined) {
    return session;
  }
  return {
    ...session,
    presentation,
    ...(presentation.title === undefined ? {} : { title: presentation.title }),
  };
}

export type { PluginSessionPresentation };
