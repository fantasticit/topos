import { createPluginProcessTasks } from './plugin-process-tasks.js';
import { assertRestartAllowed } from './restart-readiness.js';
import { requireBackgroundModel } from './local-model-provider.js';
import type {
  PluginBackgroundServiceContribution,
  PluginBackgroundServiceContext,
  PluginBackgroundServiceHandle,
  PluginIdentity,
} from '@topos/plugin-node-api';
import {
  createPluginExtensionSlotAccess,
  createPluginPeerAccess,
  type OwnedPluginContribution,
  type PluginContributionRegistry,
} from '@topos/plugin-runtime';

import type { ToposHost } from './host.js';
import { createPluginAgentAccess } from './plugin-agent-access.js';
import { createPluginClientAppearanceAccess } from './plugin-client-appearance.js';
import { createPluginSessionAccess } from './plugin-session-access.js';
import { createPluginWorkspaceAccess } from './plugin-workspace-access.js';
import { invokePeerControl } from './plugin-call-rpc.js';
import { createHostPluginProcessScope } from './host-process-policy-wire.js';
import type { PluginProcessScope } from './plugin-process-scope.js';

export interface PluginBackgroundServices {
  start(): void;
  retain(): () => void;
  setEnabledPluginIds(ids: ReadonlySet<string>): Promise<void>;
  readLifecycle(): Promise<readonly string[]>;
  prepareLifecycle(): Promise<() => void>;
  close(): Promise<void>;
}

/** 槽键：`id@version#generation/contributionId`。换代或换贡献即换槽，不按对象身份。 */
type ServiceKey = `${string}@${string}#${number}/${string}`;

interface ServiceSlot {
  readonly key: ServiceKey;
  readonly plugin: PluginIdentity;
  readonly contribution: PluginBackgroundServiceContribution;
  /** 期望状态最后一次改写本槽时的全局 revision；启动兑现时必须仍等于发起时的值。 */
  revision: number;
  desired: boolean;
  /** 仍属当前期望的那次启动尝试所在的 revision。 */
  attempt?: number | undefined;
  handle?: PluginBackgroundServiceHandle | undefined;
  scope?: PluginProcessScope | undefined;
}

/** 入口发起时的期望（启动与否、收场与否、启用集合）；注册表内容则在 reconcile 时现读。 */
interface Intent {
  readonly started: boolean;
  readonly closed: boolean;
  readonly enabled: ReadonlySet<string> | undefined;
}

interface PendingStart {
  readonly plugin: PluginIdentity;
  readonly settled: Promise<void>;
}

function isPromiseLike<T>(value: T | Promise<T>): value is Promise<T> {
  return typeof (value as Promise<T>).then === 'function';
}

function serviceKeyOf(record: OwnedPluginContribution): ServiceKey {
  const { id, version, generation } = record.plugin;
  return `${id}@${version}#${generation}/${record.id}`;
}

function samePlugin(left: PluginIdentity, right: PluginIdentity): boolean {
  return (
    left.id === right.id && left.version === right.version && left.generation === right.generation
  );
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

function backgroundContext(
  host: ToposHost,
  plugin: PluginIdentity,
  processScope?: PluginProcessScope,
): PluginBackgroundServiceContext {
  return Object.freeze({
    home: host.process.home,
    environment: host.env,
    runtime: host.process,
    processTasks: createPluginProcessTasks(host, plugin),
    userId: host.userId,
    sessions: createPluginSessionAccess(host),
    models: {
      async require(profileId?: string): Promise<void> {
        requireBackgroundModel((await host.requireModel(profileId)).profile);
      },
    },
    workspace: createPluginWorkspaceAccess(host),
    extensionSlots: createPluginExtensionSlotAccess(host.pluginContributions),
    agent: createPluginAgentAccess(host, plugin.id),
    clientAppearance: createPluginClientAppearanceAccess(host),
    ...(host.pluginContributions === undefined
      ? {}
      : {
          peers: createPluginPeerAccess({
            registry: host.pluginContributions,
            caller: plugin,
            invoke: (target, method, params, signal, caller) =>
              invokePeerControl(host, target, method, params, signal, caller),
          }),
        }),
    ...(processScope === undefined ? {} : { processes: processScope.access }),
  });
}

type Report = (line: string) => void;

/**
 * 后台服务控制器。所有入口（启动、启停集合、注册表激活/排空、收场）只做一件事：
 * 把一次 `reconcile(++revision)` 排进串行链；reconcile 每次**现读**注册表。
 * 启动兑现时三重比对（未收场、槽仍在、revision 未变）才安装，否则迟到实例立即关闭。
 */
class BackgroundServiceController implements PluginBackgroundServices {
  readonly #slots = new Map<ServiceKey, ServiceSlot>();
  readonly #pending = new Set<PendingStart>();
  readonly #leases = new Set<Map<ServiceKey, () => void>>();
  readonly #unsubscribe: readonly (() => void)[];
  #revision = 0;
  #transition: Promise<void> = Promise.resolve();
  /** 尚未结束的 transition 数；链空闲时立即执行，同步贡献因此在入口返回前就已安装。 */
  #queued = 0;
  /** 未经宿主收窄前，注册表里 active 的贡献都可运行。 */
  #enabled: ReadonlySet<string> | undefined;
  #started = false;
  #closed = false;
  #closing: Promise<void> | undefined;

  constructor(
    private readonly host: ToposHost,
    private readonly registry: PluginContributionRegistry | undefined,
    private readonly report: Report,
  ) {
    this.#unsubscribe =
      registry === undefined
        ? []
        : [
            registry.onActivate(() => {
              void this.#enqueue();
            }),
            registry.onDrain((plugin) => this.#drain(plugin)),
          ];
  }

  async readLifecycle(): Promise<readonly string[]> {
    const blockers = this.#pending.size > 0 || this.#queued > 0 ? ['background-transition'] : [];
    for (const slot of this.#slots.values()) {
      if (slot.handle === undefined) {
        continue;
      }
      if (slot.handle.lifecycle === undefined) {
        blockers.push('background-state-unknown');
      } else {
        blockers.push(...(await slot.handle.lifecycle.read()));
      }
    }
    return [...new Set(blockers)];
  }

  async prepareLifecycle(): Promise<() => void> {
    const releases: (() => void)[] = [];
    try {
      for (const slot of this.#slots.values()) {
        if (slot.handle?.lifecycle !== undefined) {
          releases.push(await slot.handle.lifecycle.prepare());
        }
      }
      return () => this.#releaseAll(releases);
    } catch (error) {
      this.#releaseAll(releases);
      throw error;
    }
  }

  start(): void {
    assertRestartAllowed(this.host);
    if (this.#started || this.#closed) {
      return;
    }
    this.#started = true;
    void this.#enqueue();
  }

  async setEnabledPluginIds(ids: ReadonlySet<string>): Promise<void> {
    assertRestartAllowed(this.host);
    if (this.#closed) {
      return;
    }
    this.#enabled = new Set(ids);
    await this.#enqueue();
    await this.#settled();
  }

  close(): Promise<void> {
    this.#closing ??= this.#closeAll();
    return this.#closing;
  }

  retain(): () => void {
    if (this.#closed) {
      return () => undefined;
    }
    const releases = new Map<ServiceKey, () => void>();
    for (const slot of this.#slots.values()) {
      const release = slot.handle === undefined ? undefined : this.#retainOne(slot, slot.handle);
      if (release !== undefined) {
        releases.set(slot.key, release);
      }
    }
    this.#leases.add(releases);
    let active = true;
    return () => {
      if (!active) {
        return;
      }
      active = false;
      this.#leases.delete(releases);
      this.#releaseAll([...releases.values()]);
      releases.clear();
    };
  }

  #enqueue(): Promise<void> {
    const revision = ++this.#revision;
    const intent: Intent = {
      started: this.#started,
      closed: this.#closed,
      enabled: this.#enabled,
    };
    const run =
      this.#queued === 0
        ? this.#reconcile(revision, intent)
        : this.#transition.then(() => this.#reconcile(revision, intent));
    this.#queued += 1;
    this.#transition = run
      .catch((error: unknown) => {
        this.report(`[topos-host] 插件后台服务协调失败：${String(error)}`);
      })
      .finally(() => {
        this.#queued -= 1;
      });
    return this.#transition;
  }

  async #drain(plugin: PluginIdentity): Promise<void> {
    await this.#enqueue();
    await this.#settled(plugin);
  }

  async #closeAll(): Promise<void> {
    this.#closed = true;
    for (const unsubscribe of this.#unsubscribe) {
      unsubscribe();
    }
    await this.#enqueue();
    await this.#settled();
    this.#leases.clear();
  }

  async #settled(plugin?: PluginIdentity): Promise<void> {
    const pending = [...this.#pending].filter(
      (entry) => plugin === undefined || samePlugin(entry.plugin, plugin),
    );
    await Promise.allSettled(pending.map((entry) => entry.settled));
  }

  /** 从注册表现读期望槽：active generation、合法贡献、被宿主启用。 */
  #desired(intent: Intent): ReadonlyMap<ServiceKey, OwnedPluginContribution> {
    const desired = new Map<ServiceKey, OwnedPluginContribution>();
    if (!intent.started || intent.closed || this.registry === undefined) {
      return desired;
    }
    for (const record of this.registry.list('background-service')) {
      if (
        this.registry.generationState(record.plugin) === 'active' &&
        (intent.enabled === undefined || intent.enabled.has(record.plugin.id)) &&
        contributionOf(record.value) !== undefined
      ) {
        desired.set(serviceKeyOf(record), record);
      }
    }
    return desired;
  }

  #live(slot: ServiceSlot, intent: Intent): boolean {
    return (
      !intent.closed &&
      this.registry?.generationState(slot.plugin) === 'active' &&
      this.registry.list('background-service').some((record) => serviceKeyOf(record) === slot.key)
    );
  }

  async #reconcile(revision: number, intent: Intent): Promise<void> {
    const desired = this.#desired(intent);
    for (const slot of [...this.#slots.values()].reverse()) {
      if (desired.has(slot.key)) {
        continue;
      }
      if (slot.desired) {
        slot.desired = false;
        slot.revision = revision;
      }
      if (!this.#live(slot, intent)) {
        this.#slots.delete(slot.key);
      }
      await this.#stop(slot);
    }
    for (const [key, record] of desired) {
      const slot = this.#slots.get(key) ?? this.#createSlot(key, record, revision);
      if (!slot.desired) {
        slot.desired = true;
        slot.revision = revision;
      }
      if (slot.handle === undefined && slot.attempt !== slot.revision) {
        this.#startOne(slot);
      }
    }
  }

  #createSlot(key: ServiceKey, record: OwnedPluginContribution, revision: number): ServiceSlot {
    const slot: ServiceSlot = {
      key,
      plugin: record.plugin,
      contribution: contributionOf(record.value)!,
      revision,
      desired: false,
    };
    this.#slots.set(key, slot);
    return slot;
  }

  /** 迟到判据：未收场、槽仍是这一个、期望仍为启用、revision 自发起以来未被改写。 */
  #current(slot: ServiceSlot, revision: number): boolean {
    return (
      !this.#closed &&
      this.#slots.get(slot.key) === slot &&
      slot.desired &&
      slot.revision === revision
    );
  }

  #startOne(slot: ServiceSlot): void {
    const revision = slot.revision;
    slot.attempt = revision;
    const scope = createHostPluginProcessScope(this.host, slot.plugin);
    let started: Promise<PluginBackgroundServiceHandle>;
    try {
      const result = slot.contribution.start(backgroundContext(this.host, slot.plugin, scope));
      if (!isPromiseLike(result)) {
        // 同步贡献当场安装，入口返回时已可被占用。
        this.#install(slot, result, scope);
        slot.attempt = undefined;
        return;
      }
      started = result;
    } catch (error: unknown) {
      started = Promise.reject(error);
    }
    const settled = started
      .then(async (handle) => {
        if (this.#current(slot, revision)) {
          this.#install(slot, handle, scope);
          return;
        }
        await this.#closeHandle(slot, handle);
        await scope?.close();
      })
      .catch(async (error: unknown) => {
        this.report(`[topos-host] 插件 ${slot.plugin.id} 后台服务启动失败：${String(error)}`);
        await scope?.close();
      })
      .finally(() => {
        this.#pending.delete(entry);
        if (slot.attempt === revision) {
          slot.attempt = undefined;
        }
      });
    const entry: PendingStart = { plugin: slot.plugin, settled };
    this.#pending.add(entry);
  }

  #install(
    slot: ServiceSlot,
    handle: PluginBackgroundServiceHandle,
    scope: PluginProcessScope | undefined,
  ): void {
    slot.handle = handle;
    slot.scope = scope;
    for (const lease of this.#leases) {
      const release = this.#retainOne(slot, handle);
      if (release !== undefined) {
        lease.set(slot.key, release);
      }
    }
  }

  async #stop(slot: ServiceSlot): Promise<void> {
    const handle = slot.handle;
    const scope = slot.scope;
    slot.handle = undefined;
    slot.scope = undefined;
    for (const lease of this.#leases) {
      const release = lease.get(slot.key);
      if (release !== undefined) {
        lease.delete(slot.key);
        this.#releaseAll([release]);
      }
    }
    if (handle !== undefined) {
      await this.#closeHandle(slot, handle);
    }
    await scope?.close();
  }

  async #closeHandle(slot: ServiceSlot, handle: PluginBackgroundServiceHandle): Promise<void> {
    try {
      await handle.close();
    } catch (error: unknown) {
      this.report(`[topos-host] 插件 ${slot.plugin.id} 后台服务关闭失败：${String(error)}`);
    }
  }

  #retainOne(slot: ServiceSlot, handle: PluginBackgroundServiceHandle): (() => void) | undefined {
    if (handle.retain === undefined) {
      return undefined;
    }
    try {
      return handle.retain();
    } catch (error: unknown) {
      this.report(`[topos-host] 插件 ${slot.plugin.id} 后台服务占用失败：${String(error)}`);
      return undefined;
    }
  }

  #releaseAll(releases: (() => void)[]): void {
    for (const release of releases.reverse()) {
      try {
        release();
      } catch (error: unknown) {
        this.report(`[topos-host] 插件后台服务释放失败：${String(error)}`);
      }
    }
  }
}

/** 创建尚未启动的后台服务控制器，供 Host 先完成字段初始化再启动贡献。 */
export function createPluginBackgroundServices(host: ToposHost): PluginBackgroundServices {
  const report =
    host.onPluginNotice ?? ((line: string): void => void process.stderr.write(`${line}\n`));
  return new BackgroundServiceController(host, host.pluginContributions, report);
}
