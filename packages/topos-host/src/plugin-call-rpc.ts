import { pluginExternalPorts } from './plugin-network.js';
import { controlModelCompletion } from './plugin-control-completion.js';
import { createPluginProcessTasks } from './plugin-process-tasks.js';
import { createControlModelCalls } from './plugin-model-calls.js';
import {
  createPluginPeerAccess,
  isPlatformControlContribution,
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

/**
 * **只认平台 control 契约**（`api: 'topos.platform-control.v1'`）。
 *
 * 硬切前另有一支「旧式」贡献：只要带 `methods` + `handle` 就被执行，并把整个 `ToposHost`
 * 交给插件——绕过 dataScope、peers 与平台上下文的收窄。它已无生产调用者（design §23.1），
 * 但一个漏写 `api` 的贡献就会悄悄拿到宿主全量对象，因此整支删除：不带契约标记一律不可用。
 */
type ControlContributionLike = PluginControlContribution;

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
  // 判据与注册期契约门（plugin-runtime 的激活）是同一份；这里是调用期的第二道防线。
  return record !== undefined && isPlatformControlContribution(record.value) ? record.value : null;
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
  if (selected.control.dataScope !== 'user') {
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

/**
 * 经在途账本执行一次 control：排空时中止并等待，排空后兑现的结果改报「结果未知」。
 * 调用方信号（控制面连接断开）与本代排空信号合并交给 control，二者任一中止即中止。
 */
async function invokeTracked<T>(
  host: ToposHost,
  record: OwnedPluginContribution,
  call: (signal: AbortSignal) => Promise<T>,
  requestSignal?: AbortSignal,
): Promise<T> {
  const registry = host.pluginContributions;
  if (registry === undefined) {
    return unavailableControl();
  }
  try {
    return await pluginInvocationLedgerOf(registry).invoke(record, (signal) =>
      call(requestSignal === undefined ? signal : AbortSignal.any([signal, requestSignal])),
    );
  } catch (error) {
    throw invocationFailure(error);
  }
}

/** 本次调用的平台上下文：通用端口 + 本代排空信号 + 绑定本代身份的插件间调用端口。 */
export function controlContextOf(
  host: ToposHost,
  record: OwnedPluginContribution,
  signal: AbortSignal,
  scope?: PluginDataScopeHandle,
  peerCaller?: PluginIdentity,
): PluginControlContext {
  const registry = host.pluginContributions;
  return Object.freeze({
    ...createPluginPlatformContext(host, scope, record.plugin.id),
    ...pluginExternalPorts(host, record.plugin, signal),
    processTasks: createPluginProcessTasks(host, record.plugin, scope),
    completePrompt: controlModelCompletion(host, record, signal),
    modelCalls: createControlModelCalls(host, record, signal),
    signal,
    ...(peerCaller === undefined ? {} : { peerCaller }),
    ...(registry === undefined
      ? {}
      : {
          peers: createPluginPeerAccess({
            registry,
            caller: record.plugin,
            invoke: (target, method, params, peerSignal, caller) =>
              invokePeerControl(host, target, method, params, peerSignal, caller),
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
  caller?: PluginIdentity,
): Promise<unknown> {
  const control = controlValue(record);
  if (control === null || !control.methods.includes(method)) {
    return unavailableControl();
  }
  if (control.dataScope !== 'user') {
    return control.handle(controlContextOf(host, record, signal, undefined, caller), method, {
      ...params,
    });
  }
  const ready = await scopedControl(host, record.plugin.id, method);
  if (!sameIdentity(ready.record.plugin, record.plugin)) {
    return unavailableControl();
  }
  return ready.control.handle(
    controlContextOf(host, ready.record, signal, ready.scope, caller),
    method,
    {
      ...params,
    },
  );
}

/** 固定 wire 方法；插件方法只在自身清单和按归属绑定的运行时注册表中出现。 */
export async function callPluginControl(
  host: ToposHost,
  params: Record<string, unknown>,
  requestSignal?: AbortSignal,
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
  if (plugin.manifest.declares.peerOnlyControls?.includes(method) === true) {
    // 只供插件间调用（`peers.call` 走 `invokePeerControl`，不经过这里）：界面与宿主外部一律拒绝。
    throw new HostError(
      'PLUGIN_CONTROL_PEER_ONLY',
      '此插件操作只能由其它插件调用，不能从界面直接执行。',
      { rpcCode: -32601 },
    );
  }
  const input = params.params === undefined ? {} : asRecord(params.params, 'params.params');
  const selected = registeredControl(host, pluginId, method);
  if (selected.control.dataScope === 'user') {
    const ready = await scopedControl(host, pluginId, method);
    assertScopedControlActive(host, ready.record, ready.scope);
    return invokeTracked(
      host,
      ready.record,
      (signal) =>
        ready.control.handle(
          controlContextOf(host, ready.record, signal, ready.scope),
          method,
          input,
        ),
      requestSignal,
    );
  }
  assertControlActive(host, selected.record);
  const { control, record } = selected;
  return invokeTracked(
    host,
    record,
    (signal) => control.handle(controlContextOf(host, record, signal), method, input),
    requestSignal,
  );
}
