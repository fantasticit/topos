/**
 * 实时画面页签（U30）的 control：取一帧、暂停并接管、交还给智能体。
 *
 * - 画面取自调用方那个用户的内核（与工具同一个浏览器），标签页是该会话最近在用的那个
 *   （`SessionSites.lastTabOf`）。取帧不启动浏览器、不推迟空闲回收、不过站点闸门：看的人是用户本人。
 * - 暂停先把那个标签页带到前台，成了才暂停；暂停期间该会话的浏览器调用在执行前等待（`LivePause`）。
 * - 只答状态，不抛给界面；取不到画面就不带画面。
 */
import { ControlError } from '@topos/core/plugin-control';
import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';
import {
  LIVE_FRAME,
  LIVE_METHODS,
  LIVE_PAUSE,
  type LiveFrame,
  type LivePauseResult,
} from './live-methods.js';
import { kernelFor, runtimeDepsOf, type BrowserRuntimeDeps } from './runtime.js';
import type { BrowserKernel } from './kernel/types.js';

async function frameOf(
  kernel: BrowserKernel | undefined,
  sessionId: string,
  tabId: string,
): Promise<{ readonly url: string; readonly image: string } | undefined> {
  if (kernel === undefined || !kernel.isRunning()) {
    return undefined;
  }
  try {
    const frame = await kernel.peek(sessionId, tabId);
    return { url: frame.url, image: Buffer.from(frame.image).toString('base64') };
  } catch {
    return undefined;
  }
}

async function handle(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown>,
  deps: BrowserRuntimeDeps,
): Promise<LiveFrame | LivePauseResult | Record<string, never>> {
  if (context.runtime === undefined || context.userId === undefined) {
    throw new ControlError('PLUGIN_RUNTIME_UNAVAILABLE', 'runtime or user is unavailable');
  }
  const { sessionId } = params;
  if (typeof sessionId !== 'string' || sessionId === '') {
    throw new ControlError('BROWSER_LIVE_INVALID', 'sessionId is required');
  }
  if (method !== LIVE_FRAME && method !== LIVE_PAUSE) {
    deps.pause.resume(sessionId);
    return {};
  }
  const tabId = deps.sites.lastTabOf(sessionId);
  const access =
    tabId === undefined ? undefined : await kernelFor(context.runtime, context.userId, deps);
  const kernel = access !== undefined && 'kernel' in access ? access.kernel : undefined;
  if (method === LIVE_PAUSE) {
    return pause(deps, kernel, sessionId, tabId);
  }
  const frame = tabId === undefined ? undefined : await frameOf(kernel, sessionId, tabId);
  if (deps.pause.isPaused(sessionId)) {
    return { state: 'paused', ...frame };
  }
  return frame === undefined ? { state: 'idle' } : { state: 'operating', ...frame };
}

async function pause(
  deps: BrowserRuntimeDeps,
  kernel: BrowserKernel | undefined,
  sessionId: string,
  tabId: string | undefined,
): Promise<LivePauseResult> {
  if (kernel === undefined || tabId === undefined) {
    return { paused: false };
  }
  try {
    await kernel.reveal(sessionId, tabId);
  } catch {
    return { paused: false };
  }
  deps.pause.pause(sessionId);
  return { paused: true };
}

export function createLiveControl(overrides: Partial<BrowserRuntimeDeps> = {}) {
  const deps = runtimeDepsOf(overrides);
  return controlContribution(LIVE_METHODS, (context: PluginControlContext, method, params) =>
    handle(context, method, params, deps),
  );
}
