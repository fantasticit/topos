/**
 * 设置页的 control：读（设置 + 本机浏览器状态）、保存、重新检测、打开浏览器、清除浏览数据。
 *
 * - 判据只有侦测器一处，与就绪自报、工具执行时用的是同一个。
 * - 保存前只校验用户填的这一项（是不是完整路径、那里有没有可执行文件），校验不过答
 *   `rejected`、不落盘；保存与重新检测时各做一次启动检测。
 * - 打开浏览器：取该用户的内核（与工具是同一个），启动并把窗口带到前台，供用户自己去登录。
 *   程序路径由后端按设置与侦测决定，不认入参。启动不了时答「无法启动」这一状态，由设置页
 *   按状态显示，不另抛错。
 * - 清除浏览数据：取该用户的内核，关掉浏览器并清空他的资料目录。清哪个目录由内核创建时的
 *   入参定（见 `runtime.ts` 的 `kernelFor`），不认 control 的入参。只答成与不成：浏览器不可用、
 *   关不掉或清不掉都答不成，不抛给界面。
 */
import type { ProcessContext } from '@topos/core';
import { ControlError } from '@topos/core/plugin-control';
import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';
import { isAbsoluteFor } from './locate.js';
import { browserSettingsOf, kernelFor, runtimeDepsOf, type BrowserRuntimeDeps } from './runtime.js';
import {
  SETTINGS_CLEAR,
  SETTINGS_METHODS,
  SETTINGS_OPEN,
  SETTINGS_REDETECT,
  SETTINGS_SAVE,
  SETTINGS_SITE_POLICY,
  type BrowserClearResult,
  type BrowserSettingsView,
  type ExecutableProblem,
} from './settings-methods.js';

export * from './settings-methods.js';

interface Scope {
  readonly runtime: ProcessContext;
  readonly userId: string;
}

function scopeOf(context: PluginControlContext): Scope {
  if (context.runtime === undefined || context.userId === undefined) {
    throw new ControlError('PLUGIN_RUNTIME_UNAVAILABLE', 'runtime or user is unavailable');
  }
  return { runtime: context.runtime, userId: context.userId };
}

function problemOf(deps: BrowserRuntimeDeps, wanted: string): ExecutableProblem | undefined {
  const facts = deps.detector.facts();
  if (!isAbsoluteFor(facts.platform, wanted)) {
    return 'not-absolute';
  }
  return facts.isExecutable(wanted) ? undefined : 'not-executable';
}

async function save(
  scope: Scope,
  params: Record<string, unknown>,
  deps: BrowserRuntimeDeps,
  signal: AbortSignal | undefined,
): Promise<BrowserSettingsView> {
  const settings = browserSettingsOf(scope.runtime, scope.userId);
  const wanted = typeof params.executable === 'string' ? params.executable.trim() : '';
  const rejected = wanted === '' ? undefined : problemOf(deps, wanted);
  if (rejected !== undefined) {
    const current = await settings.read();
    return { ...current, status: await deps.detector.status(current.executable), rejected };
  }
  const saved = await settings.save({ ...params, executable: wanted }, signal);
  return { ...saved, status: await deps.detector.status(saved.executable, true) };
}

async function open(scope: Scope, deps: BrowserRuntimeDeps): Promise<BrowserSettingsView> {
  const current = await browserSettingsOf(scope.runtime, scope.userId).read();
  const access = await kernelFor(scope.runtime, scope.userId, deps);
  if ('kernel' in access) {
    try {
      await access.kernel.show();
    } catch {
      return { ...current, status: { available: false, reason: 'cannot-run' } };
    }
  }
  return { ...current, status: await deps.detector.status(current.executable) };
}

async function clear(scope: Scope, deps: BrowserRuntimeDeps): Promise<BrowserClearResult> {
  const access = await kernelFor(scope.runtime, scope.userId, deps);
  if (!('kernel' in access)) {
    return { cleared: false };
  }
  try {
    await access.kernel.clearData();
    return { cleared: true };
  } catch {
    return { cleared: false };
  }
}

/** 保存网站访问审批，当场生效：之后装配的工具与已装配的工具都按新值判。 */
async function saveSitePolicy(
  scope: Scope,
  params: Record<string, unknown>,
  deps: BrowserRuntimeDeps,
  signal: AbortSignal | undefined,
): Promise<BrowserSettingsView> {
  const saved = await browserSettingsOf(scope.runtime, scope.userId).saveSitePolicy(params, signal);
  deps.policies.set(scope.userId, saved.sitePolicy);
  return { ...saved, status: await deps.detector.status(saved.executable) };
}

export function createSettingsControl(overrides: Partial<BrowserRuntimeDeps> = {}) {
  const deps = runtimeDepsOf(overrides);
  return controlContribution(
    SETTINGS_METHODS,
    async (
      context: PluginControlContext,
      method,
      params,
    ): Promise<BrowserSettingsView | BrowserClearResult> => {
      const scope = scopeOf(context);
      if (method === SETTINGS_SAVE) {
        return save(scope, params, deps, context.signal);
      }
      if (method === SETTINGS_SITE_POLICY) {
        return saveSitePolicy(scope, params, deps, context.signal);
      }
      if (method === SETTINGS_OPEN) {
        return open(scope, deps);
      }
      if (method === SETTINGS_CLEAR) {
        return clear(scope, deps);
      }
      const current = await browserSettingsOf(scope.runtime, scope.userId).read();
      deps.policies.set(scope.userId, current.sitePolicy);
      const status = await deps.detector.status(current.executable, method === SETTINGS_REDETECT);
      return { ...current, status };
    },
  );
}
