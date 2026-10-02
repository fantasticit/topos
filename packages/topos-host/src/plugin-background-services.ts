import type {
  PluginBackgroundServiceContribution,
  PluginBackgroundServiceContext,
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
  setEnabledPluginIds(ids: ReadonlySet<string>): Promise<void>;
  close(): Promise<void>;
}

interface ServiceRecord {
  readonly pluginId: string;
  readonly contribution: PluginBackgroundServiceContribution;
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

function backgroundContext(host: ToposHost): PluginBackgroundServiceContext {
  return Object.freeze({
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
  });
}

/** 启动目录中所有声明为可执行对象的后台服务；旧描述符在迁移完成前明确跳过。 */
export function startPluginBackgroundServices(host: ToposHost): PluginBackgroundServices {
  const records: ServiceRecord[] = [];
  const handles = new Map<ServiceRecord, PluginBackgroundServiceHandle>();
  const report =
    host.onPluginNotice ?? ((line: string): void => void process.stderr.write(`${line}\n`));
  for (const record of host.pluginContributions?.list('background-service') ?? []) {
    const contribution = contributionOf(record.value);
    if (contribution === undefined) {
      continue;
    }
    records.push({ pluginId: record.plugin.id, contribution });
  }
  const context = backgroundContext(host);
  const start = (record: ServiceRecord): void => {
    try {
      handles.set(record, record.contribution.start(context));
    } catch (error: unknown) {
      report(`[topos-host] 插件 ${record.pluginId} 后台服务启动失败：${String(error)}`);
    }
  };
  const stop = async (record: ServiceRecord): Promise<void> => {
    const handle = handles.get(record);
    if (handle === undefined) {
      return;
    }
    handles.delete(record);
    try {
      await handle.close();
    } catch (error: unknown) {
      report(`[topos-host] 插件 ${record.pluginId} 后台服务关闭失败：${String(error)}`);
    }
  };
  for (const record of records) {
    start(record);
  }
  let closed = false;
  let closing: Promise<void> | undefined;
  return {
    retain() {
      if (closed) {
        return () => undefined;
      }
      const releases = [...handles.entries()].flatMap(([record, handle]) => {
        if (handle.retain === undefined) {
          return [];
        }
        try {
          return [handle.retain()];
        } catch (error: unknown) {
          report(`[topos-host] 插件 ${record.pluginId} 后台服务占用失败：${String(error)}`);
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
    async setEnabledPluginIds(ids) {
      if (closed) {
        return;
      }
      for (const record of [...records].reverse()) {
        if (!ids.has(record.pluginId)) {
          await stop(record);
        }
      }
      for (const record of records) {
        if (ids.has(record.pluginId) && !handles.has(record)) {
          start(record);
        }
      }
    },
    close() {
      closing ??= (async () => {
        closed = true;
        for (const record of [...records].reverse()) {
          await stop(record);
        }
      })();
      return closing;
    },
  };
}
