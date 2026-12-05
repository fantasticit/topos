/**
 * 接管卡的 control：「打开浏览器」把请求里那个会话的那个标签页带到前台。
 *
 * - 用的是调用方那个用户的内核（与工具同一个）；别的用户碰不到。
 * - 标签页必须属于请求里的会话（内核的标签页登记判定）；不属于、已不在、浏览器没在运行，
 *   都只答不成，不启动浏览器。
 * - 不作答、不改卡：卡上的作答只走输入请求那条路。只答成与不成，不抛给界面。
 */
import { ControlError } from '@topos/core/plugin-control';
import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';
import { HANDOFF_METHODS, type HandoffRevealResult } from './handoff-methods.js';
import { kernelFor, runtimeDepsOf, type BrowserRuntimeDeps } from './runtime.js';

async function reveal(
  context: PluginControlContext,
  params: Record<string, unknown>,
  deps: BrowserRuntimeDeps,
): Promise<HandoffRevealResult> {
  if (context.runtime === undefined || context.userId === undefined) {
    throw new ControlError('PLUGIN_RUNTIME_UNAVAILABLE', 'runtime or user is unavailable');
  }
  const { sessionId, tabId } = params;
  if (typeof sessionId !== 'string' || typeof tabId !== 'string') {
    return { revealed: false };
  }
  const access = await kernelFor(context.runtime, context.userId, deps);
  if (!('kernel' in access)) {
    return { revealed: false };
  }
  try {
    await access.kernel.reveal(sessionId, tabId);
    return { revealed: true };
  } catch {
    return { revealed: false };
  }
}

export function createHandoffControl(overrides: Partial<BrowserRuntimeDeps> = {}) {
  const deps = runtimeDepsOf(overrides);
  return controlContribution(HANDOFF_METHODS, (context: PluginControlContext, _method, params) =>
    reveal(context, params, deps),
  );
}
