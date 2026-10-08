import {
  createPluginPeerAccess,
  type OwnedPluginContribution,
  PluginInvocationError,
  pluginInvocationLedgerOf,
  type PluginRuntimeCatalogEntry,
} from '@topos/plugin-runtime';
import type {
  PluginControlContext,
  PluginControlContribution,
  PluginDataScopeHandle,
  PluginIdentity,
} from '@topos/plugin-node-api';

import { HostError } from './errors.js';
import type { ToposHost } from './host.js';
import { asRecord, optionalString, requiredString } from './json-rpc.js';
import { pluginCatalogOf } from './plugin-catalog-rpc.js';
import { openHostPluginUserScope } from './plugin-data-scopes.js';
import { createPluginPlatformContext } from './plugin-platform-context.js';
import { assertPluginSurfaceControlSession } from './plugin-surface.js';

interface LegacyControlContributionLike {
  readonly methods: readonly string[];
  readonly handle: (
    context: ToposHost,
    method: string,
    params: Record<string, unknown>,
  ) => Promise<unknown>;
}

type ControlContributionLike = LegacyControlContributionLike | PluginControlContribution;

function isPlatformControl(control: ControlContributionLike): control is PluginControlContribution {
  return 'api' in control && control.api === 'topos.platform-control.v1';
}

function callablePlugin(host: ToposHost, pluginId: string): PluginRuntimeCatalogEntry {
  const plugin = pluginCatalogOf(host).find((entry) => entry.manifest.id === pluginId);
  if (plugin === undefined) {
    throw new HostError('PLUGIN_NOT_FOUND', '未找到该插件。请刷新插件列表后重试。', {
      rpcCode: -32602,
    });
  }
  if (plugin.state === 'disabled') {
    throw new HostError('PLUGIN_DISABLED', '此插件已停用。请先在插件页启用后重试。');
  }
  if (plugin.state !== 'active' && plugin.state !== 'degraded') {
    throw new HostError(
      'PLUGIN_UNAVAILABLE',
      '此插件当前不可用。请在插件页查看状态并解决加载问题后重试。',
      { details: { state: plugin.state } },
    );
  }
  return plugin;
}

function controlValue(record: OwnedPluginContribution | undefined): ControlContributionLike | null {
  if (record === undefined || typeof record.value !== 'object' || record.value === null) {
    return null;
  }
  const value = record.value as Readonly<Record<string, unknown>>;
  if (
    !Array.isArray(value.methods) ||
    !value.methods.every((method) => typeof method === 'string') ||
    typeof value.handle !== 'function' ||
    ('dataScope' in value && value.dataScope !== 'user')
  ) {
    return null;
  }
  return value as unknown as ControlContributionLike;
}

interface RegisteredControl {
  readonly record: OwnedPluginContribution;
  readonly control: ControlContributionLike;
}

function unavailableControl(): never {
  throw new HostError('PLUGIN_CONTROL_UNAVAILABLE', '此插件操作当前不可用。请重新加载插件后重试。');
}

function sameIdentity(left: PluginIdentity, right: PluginIdentity): boolean {
  return (
    left.id === right.id && left.version === right.version && left.generation === right.generation
  );
}

function registeredControl(
  host: ToposHost,
  pluginId: string,
  method: string,
  identity?: PluginIdentity,
): RegisteredControl {
  const registered = host.pluginContributions
    ?.list('control')
    .filter(
      (entry) =>
        entry.plugin.id === pluginId &&
        entry.id === method &&
        host.pluginContributions?.generationState(entry.plugin) === 'active' &&
        (identity === undefined || sameIdentity(entry.plugin, identity)),
    );
  if (registered?.length !== 1) {
    return unavailableControl();
  }
  const record = registered[0]!;
  const control = controlValue(record);
  if (control === null || !control.methods.includes(method)) {
    return unavailableControl();
  }
  return { record, control };
}

function assertControlActive(host: ToposHost, record: OwnedPluginContribution): void {
  if (host.pluginContributions?.generationState(record.plugin) !== 'active') {
    unavailableControl();
  }
}

function activeScopeIdentity(scope: PluginDataScopeHandle): PluginIdentity {
  try {
    return scope.assertActive().plugin;
  } catch {
    return unavailableControl();
  }
}

function assertScopedControlActive(
  host: ToposHost,
  record: OwnedPluginContribution,
  scope: PluginDataScopeHandle,
): void {
  assertControlActive(host, record);
  activeScopeIdentity(scope);
}

async function scopedControl(
  host: ToposHost,
  pluginId: string,
  method: string,
): Promise<{
  readonly control: PluginControlContribution;
  readonly record: OwnedPluginContribution;
  readonly scope: PluginDataScopeHandle;
}> {
  let user;
  try {
    user = await openHostPluginUserScope(host);
  } catch {
    return unavailableControl();
  }
  if (user === undefined) {
    return unavailableControl();
  }
  let scope: PluginDataScopeHandle;
  try {
    scope = await user.readyScopeOf(pluginId);
  } catch {
    return unavailableControl();
  }
  const identity = activeScopeIdentity(scope);
  const selected = registeredControl(host, pluginId, method, identity);
  if (!isPlatformControl(selected.control) || selected.control.dataScope !== 'user') {
    return unavailableControl();
  }
  assertScopedControlActive(host, selected.record, scope);
  return { control: selected.control, record: selected.record, scope };
}

function invocationFailure(error: unknown): unknown {
  if (!(error instanceof PluginInvocationError)) {
    return error;
  }
  if (error.code === 'PLUGIN_CONTROL_OUTCOME_UNKNOWN') {
    return new HostError(
      'PLUGIN_CONTROL_OUTCOME_UNKNOWN',
      '插件在操作执行期间被停用，无法确认该操作是否已生效。请重新启用插件并查看当前状态后，再决定是否重试。',
      { cause: error },
    );
  }
  return new HostError(
    'PLUGIN_CONTROL_UNAVAILABLE',
    '此插件操作当前不可用。请重新加载插件后重试。',
    {
      cause: error,
    },
  );
}

/** 经在途账本执行一次 control：排空时中止并等待，排空后兑现的结果改报「结果未知」。 */
async function invokeTracked<T>(
  host: ToposHost,
  record: OwnedPluginContribution,
  call: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const registry = host.pluginContributions;
  if (registry === undefined) {
    return unavailableControl();
  }
  try {
    return await pluginInvocationLedgerOf(registry).invoke(record, call);
  } catch (error) {
    throw invocationFailure(error);
  }
}

/** 本次调用的平台上下文：通用端口 + 本代排空信号 + 绑定本代身份的插件间调用端口。 */
function controlContextOf(
  host: ToposHost,
  record: OwnedPluginContribution,
  signal: AbortSignal,
  scope?: PluginDataScopeHandle,
): PluginControlContext {
  const registry = host.pluginContributions;
  return Object.freeze({
    ...createPluginPlatformContext(host, scope),
    signal,
    ...(registry === undefined
      ? {}
      : {
          peers: createPluginPeerAccess({
            registry,
            caller: record.plugin,
            invoke: (target, method, params, peerSignal) =>
              invokePeerControl(host, target, method, params, peerSignal),
          }),
        }),
  });
}

/**
 * 插件间调用的目标侧执行：只接受标准 control，user 作用域必须与选定目标同代。
 * control 上下文与生命周期上下文（`plugin-data-scopes.ts`）签发的端口共用这一份。
 */
export async function invokePeerControl(
  host: ToposHost,
  record: OwnedPluginContribution,
  method: string,
  params: Readonly<Record<string, unknown>>,
  signal: AbortSignal,
): Promise<unknown> {
  const control = controlValue(record);
  if (control === null || !isPlatformControl(control) || !control.methods.includes(method)) {
    return unavailableControl();
  }
  if (control.dataScope !== 'user') {
    return control.handle(controlContextOf(host, record, signal), method, { ...params });
  }
  const ready = await scopedControl(host, record.plugin.id, method);
  if (!sameIdentity(ready.record.plugin, record.plugin)) {
    return unavailableControl();
  }
  return ready.control.handle(controlContextOf(host, ready.record, signal, ready.scope), method, {
    ...params,
  });
}

/** 固定 wire 方法；插件方法只在自身清单和按归属绑定的运行时注册表中出现。 */
export async function callPluginControl(
  host: ToposHost,
  params: Record<string, unknown>,
): Promise<unknown> {
  const pluginId = requiredString(params, 'pluginId');
  const method = requiredString(params, 'method');
  const surfaceSession = optionalString(params, 'surfaceSession');
  if (surfaceSession !== undefined) {
    assertPluginSurfaceControlSession(host, surfaceSession, pluginId);
  }
  const plugin = callablePlugin(host, pluginId);
  if (!plugin.manifest.declares.controls.includes(method)) {
    throw new HostError('PLUGIN_CONTROL_UNDECLARED', '此插件未声明该操作，调用已被拒绝。', {
      rpcCode: -32601,
    });
  }
  const input = params.params === undefined ? {} : asRecord(params.params, 'params.params');
  const selected = registeredControl(host, pluginId, method);
  if (isPlatformControl(selected.control) && selected.control.dataScope === 'user') {
    const ready = await scopedControl(host, pluginId, method);
    assertScopedControlActive(host, ready.record, ready.scope);
    return invokeTracked(host, ready.record, (signal) =>
      ready.control.handle(
        controlContextOf(host, ready.record, signal, ready.scope),
        method,
        input,
      ),
    );
  }
  assertControlActive(host, selected.record);
  const { control, record } = selected;
  return invokeTracked(host, record, (signal) =>
    isPlatformControl(control)
      ? control.handle(controlContextOf(host, record, signal), method, input)
      : control.handle(host, method, input),
  );
}
