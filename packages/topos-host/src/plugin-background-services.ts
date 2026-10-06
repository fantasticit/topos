import type {
  PluginBackgroundServiceContribution,
  PluginBackgroundServiceContext,
  PluginBackgroundServiceHandle,
  PluginIdentity,
} from '@topos/plugin-node-api';
import { createPluginExtensionSlotAccess } from '@topos/plugin-runtime';

import type { ToposHost } from './host.js';
import { createPluginAgentAccess } from './plugin-agent-access.js';
import { createPluginClientAppearanceAccess } from './plugin-client-appearance.js';
import { createPluginSessionAccess } from './plugin-session-access.js';
import { createPluginWorkspaceAccess } from './plugin-workspace-access.js';
import { createHostPluginProcessScope } from './host-process-policy-wire.js';
import type { PluginProcessScope } from './plugin-process-scope.js';

export interface PluginBackgroundServices {
  start(): void;
  retain(): () => void;
  setEnabledPluginIds(ids: ReadonlySet<string>): Promise<void>;
  close(): Promise<void>;
}

interface ServiceRecord {
  readonly plugin: PluginIdentity;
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

function isPromiseLike<T>(value: T | Promise<T>): value is Promise<T> {
  return typeof (value as Promise<T>).then === 'function';
}

function backgroundContext(
  host: ToposHost,
  processScope?: PluginProcessScope,
): PluginBackgroundServiceContext {
  return Object.freeze({
    home: host.process.home,
    environment: host.env,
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
    ...(processScope === undefined ? {} : { processes: processScope.access }),
  });
}

type Report = (line: string) => void;

class BackgroundServiceController implements PluginBackgroundServices {
  private readonly handles = new Map<ServiceRecord, PluginBackgroundServiceHandle>();
  private readonly starts = new Map<ServiceRecord, Promise<void>>();
  private readonly processScopes = new Map<ServiceRecord, PluginProcessScope>();
  private readonly leases = new Set<Map<ServiceRecord, () => void>>();
  private enabledPluginIds: Set<string>;
  private closed = false;
  private closing: Promise<void> | undefined;

  constructor(
    private readonly records: readonly ServiceRecord[],
    private readonly host: ToposHost,
    private readonly report: Report,
  ) {
    this.enabledPluginIds = new Set(records.map((record) => record.plugin.id));
  }

  start(): void {
    for (const record of this.records) {
      this.startOne(record);
    }
  }

  private async closeHandle(
    record: ServiceRecord,
    handle: PluginBackgroundServiceHandle,
  ): Promise<void> {
    try {
      await handle.close();
    } catch (error: unknown) {
      this.report(`[topos-host] 插件 ${record.plugin.id} 后台服务关闭失败：${String(error)}`);
    }
  }

  private startOne(record: ServiceRecord): void {
    if (
      this.closed ||
      !this.enabledPluginIds.has(record.plugin.id) ||
      this.starts.has(record) ||
      this.handles.has(record)
    ) {
      return;
    }
    const processScope = createHostPluginProcessScope(this.host, record.plugin);
    if (processScope !== undefined) {
      this.processScopes.set(record, processScope);
    }
    const context = backgroundContext(this.host, processScope);
    try {
      const result = record.contribution.start(context);
      if (!isPromiseLike(result)) {
        this.installHandle(record, result);
        return;
      }
      const pending = result
        .then(async (handle) => {
          if (this.closed || !this.enabledPluginIds.has(record.plugin.id)) {
            await this.closeHandle(record, handle);
            await this.closeProcessScope(record);
            return;
          }
          this.installHandle(record, handle);
        })
        .catch(async (error: unknown) => {
          this.report(`[topos-host] 插件 ${record.plugin.id} 后台服务启动失败：${String(error)}`);
          await this.closeProcessScope(record);
        })
        .finally(() => this.starts.delete(record));
      this.starts.set(record, pending);
    } catch (error: unknown) {
      this.report(`[topos-host] 插件 ${record.plugin.id} 后台服务启动失败：${String(error)}`);
      const pending = this.closeProcessScope(record).finally(() => this.starts.delete(record));
      this.starts.set(record, pending);
    }
  }

  private installHandle(record: ServiceRecord, handle: PluginBackgroundServiceHandle): void {
    this.handles.set(record, handle);
    for (const lease of this.leases) {
      const release = this.retainOne(record, handle);
      if (release !== undefined) {
        lease.set(record, release);
      }
    }
  }

  private async closeProcessScope(record: ServiceRecord): Promise<void> {
    const scope = this.processScopes.get(record);
    if (scope === undefined) {
      return;
    }
    this.processScopes.delete(record);
    await scope.close();
  }

  private async stop(record: ServiceRecord): Promise<void> {
    await this.starts.get(record);
    const handle = this.handles.get(record);
    if (handle === undefined) {
      await this.closeProcessScope(record);
      return;
    }
    this.handles.delete(record);
    for (const lease of this.leases) {
      const release = lease.get(record);
      if (release !== undefined) {
        lease.delete(record);
        this.releaseAll([release]);
      }
    }
    await this.closeHandle(record, handle);
    await this.closeProcessScope(record);
  }

  retain(): () => void {
    if (this.closed) {
      return () => undefined;
    }
    const releases = new Map<ServiceRecord, () => void>();
    for (const [record, handle] of this.handles) {
      const release = this.retainOne(record, handle);
      if (release !== undefined) {
        releases.set(record, release);
      }
    }
    this.leases.add(releases);
    let active = true;
    return () => {
      if (!active) {
        return;
      }
      active = false;
      this.leases.delete(releases);
      this.releaseAll([...releases.values()]);
      releases.clear();
    };
  }

  private retainOne(
    record: ServiceRecord,
    handle: PluginBackgroundServiceHandle,
  ): (() => void) | undefined {
    if (handle.retain === undefined) {
      return undefined;
    }
    try {
      return handle.retain();
    } catch (error: unknown) {
      this.report(`[topos-host] 插件 ${record.plugin.id} 后台服务占用失败：${String(error)}`);
      return undefined;
    }
  }

  private releaseAll(releases: (() => void)[]): void {
    for (const release of releases.reverse()) {
      try {
        release();
      } catch (error: unknown) {
        this.report(`[topos-host] 插件后台服务释放失败：${String(error)}`);
      }
    }
  }

  async setEnabledPluginIds(ids: ReadonlySet<string>): Promise<void> {
    if (this.closed) {
      return;
    }
    this.enabledPluginIds = new Set(ids);
    for (const record of [...this.records].reverse()) {
      if (!ids.has(record.plugin.id)) {
        await this.stop(record);
      }
    }
    for (const record of this.records) {
      if (ids.has(record.plugin.id) && !this.handles.has(record)) {
        this.startOne(record);
        await this.starts.get(record);
      }
    }
  }

  close(): Promise<void> {
    this.closing ??= this.closeAll();
    return this.closing;
  }

  private async closeAll(): Promise<void> {
    this.closed = true;
    this.enabledPluginIds.clear();
    for (const record of [...this.records].reverse()) {
      await this.stop(record);
    }
    this.leases.clear();
  }
}

function serviceRecordsOf(host: ToposHost): readonly ServiceRecord[] {
  const records: ServiceRecord[] = [];
  for (const record of host.pluginContributions?.list('background-service') ?? []) {
    const contribution = contributionOf(record.value);
    if (contribution !== undefined) {
      records.push({ plugin: record.plugin, contribution });
    }
  }
  return records;
}

/** 创建尚未启动的后台服务控制器，供 Host 先完成字段初始化再启动贡献。 */
export function createPluginBackgroundServices(host: ToposHost): PluginBackgroundServices {
  const report =
    host.onPluginNotice ?? ((line: string): void => void process.stderr.write(`${line}\n`));
  return new BackgroundServiceController(serviceRecordsOf(host), host, report);
}
