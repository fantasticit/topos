import type {
  PluginBackgroundServiceContribution,
  PluginBackgroundServiceHandle,
} from '@topos/plugin-node-api';
import { createPluginExtensionSlotAccess } from '@topos/plugin-runtime';

import type { ToposHost } from './host.js';
import { createPluginAgentAccess } from './plugin-agent-access.js';
import { createPluginClientAppearanceAccess } from './plugin-client-appearance.js';
import { createPluginSessionAccess } from './plugin-session-access.js';
import { createPluginWorkspaceAccess } from './plugin-workspace-access.js';

export interface PluginBackgroundServices {
  retain(): () => void;
  close(): void;
}

interface OwnedHandle {
  readonly pluginId: string;
  readonly handle: PluginBackgroundServiceHandle;
}

function contributionOf(value: unknown): PluginBackgroundServiceContribution | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const start = (value as Readonly<Record<string, unknown>>).start;
  return typeof start === 'function'
    ? (value as unknown as PluginBackgroundServiceContribution)
    : undefined;
}

/** 启动目录中所有声明为可执行对象的后台服务；旧描述符在迁移完成前明确跳过。 */
export function startPluginBackgroundServices(host: ToposHost): PluginBackgroundServices {
  const handles: OwnedHandle[] = [];
  const report =
    host.onPluginNotice ?? ((line: string): void => void process.stderr.write(`${line}\n`));
  for (const record of host.pluginContributions?.list('background-service') ?? []) {
    const contribution = contributionOf(record.value);
    if (contribution === undefined) {
      continue;
    }
    try {
      handles.push({
        pluginId: record.plugin.id,
        handle: contribution.start({
          home: host.process.home,
          runtime: host.process,
          userId: host.userId,
          sessions: createPluginSessionAccess(host),
          models: {
            async require(profileId?: string): Promise<void> {
              await host.requireModel(profileId);
            },
          },
          workspace: createPluginWorkspaceAccess(host),
          extensionSlots: createPluginExtensionSlotAccess(host.pluginContributions),
          agent: createPluginAgentAccess(host),
          clientAppearance: createPluginClientAppearanceAccess(host),
        }),
      });
    } catch (error: unknown) {
      report(`[topos-host] 插件 ${record.plugin.id} 后台服务启动失败：${String(error)}`);
    }
  }
  let closed = false;
  return {
    retain() {
      if (closed) {
        return () => undefined;
      }
      const releases = handles.flatMap(({ pluginId, handle }) => {
        if (handle.retain === undefined) {
          return [];
        }
        try {
          return [handle.retain()];
        } catch (error: unknown) {
          report(`[topos-host] 插件 ${pluginId} 后台服务占用失败：${String(error)}`);
          return [];
        }
      });
      return () => {
        for (const release of releases.reverse()) {
          try {
            release();
          } catch (error: unknown) {
            report(`[topos-host] 插件后台服务释放失败：${String(error)}`);
          }
        }
      };
    },
    close() {
      if (closed) {
        return;
      }
      closed = true;
      for (const { pluginId, handle } of handles.reverse()) {
        try {
          handle.close();
        } catch (error: unknown) {
          report(`[topos-host] 插件 ${pluginId} 后台服务关闭失败：${String(error)}`);
        }
      }
    },
  };
}
