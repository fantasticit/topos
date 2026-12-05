/**
 * 就绪自报（平台通用口子 `declares.readiness`）：「插件」页列插件时平台调它，把「还差什么」
 * 并进卡片。判据与工具执行时用的是同一个（`runtime.ts` 的 `browserStatusOf`）：读状态只做
 * 定位，不为此启动浏览器。
 *
 * 「浏览器无法启动」一态在已批文字清单里没有对应的句子，暂用「尚未检测到」那一句
 * （本 change `design.md` §7.4 末、§12 的 S2）。
 */
import { ControlError } from '@topos/core/plugin-control';
import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';
import { BROWSER_NOT_FOUND, BROWSER_PATH_INVALID } from './copy.js';
import type { BrowserDetector, BrowserStatus } from './detect.js';
import { browserDetector, browserStatusOf } from './runtime.js';

export const READINESS_METHOD = 'browser-automation.readiness';

export type ReadinessAnswer =
  { readonly ready: true } | { readonly ready: false; readonly needsConfig: string };

const NEEDS_CONFIG: Readonly<
  Record<Extract<BrowserStatus, { available: false }>['reason'], string>
> = {
  'not-found': BROWSER_NOT_FOUND,
  'configured-invalid': BROWSER_PATH_INVALID,
  'cannot-run': BROWSER_NOT_FOUND,
};

export function readinessOf(status: BrowserStatus): ReadinessAnswer {
  return status.available
    ? { ready: true }
    : { ready: false, needsConfig: NEEDS_CONFIG[status.reason] };
}

export function createReadinessControl(detector: BrowserDetector = browserDetector) {
  return controlContribution([READINESS_METHOD], async (context: PluginControlContext) => {
    if (context.runtime === undefined || context.userId === undefined) {
      // 拿不到用户数据就不知道；抛出去，平台按「不知道」处理，不答一个假的就绪。
      throw new ControlError('PLUGIN_RUNTIME_UNAVAILABLE', 'runtime or user is unavailable');
    }
    return readinessOf(await browserStatusOf(context.runtime, context.userId, detector));
  });
}
