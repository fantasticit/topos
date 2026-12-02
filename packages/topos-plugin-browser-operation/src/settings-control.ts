/**
 * 设置页与就绪自报的 control：读（设置 + 本机浏览器状态）、保存、重新检测、就绪自报。
 * 做法照文档渲染插件：保存前只校验用户填的这一项（是不是完整路径、那里有没有可执行文件），
 * 校验不过答 `rejected`、不落盘；保存与重新检测时各起一次无界面浏览器确认可用。
 */
import type { PluginControlContext } from '@topos/plugin-node-api';
import type { BrowserDetector, BrowserStatus } from './detect.js';
import { isAbsoluteFor } from './locate.js';
import { createBrowserSettings, type BrowserSettings } from './settings.js';

export const SETTINGS_READ = 'browser-operation.settings.read';
export const SETTINGS_SAVE = 'browser-operation.settings.save';
export const SETTINGS_REDETECT = 'browser-operation.settings.redetect';
export const READINESS = 'browser-operation.readiness';

export type ExecutableProblem = 'not-absolute' | 'not-executable';

export interface BrowserSettingsView extends BrowserSettings {
  readonly status: BrowserStatus;
  /** 只在保存被拒时有：这次填的值没有落盘。 */
  readonly rejected?: ExecutableProblem;
}

export type ReadinessAnswer =
  { readonly ready: true } | { readonly ready: false; readonly needsConfig: string };

/** 插件卡「已启用，但……」后面那句话；逐字取自已批准文字。 */
const NEEDS_CONFIG: Record<Extract<BrowserStatus, { available: false }>['reason'], string> = {
  'not-found':
    '尚未找到 Google Chrome 或 Chromium，浏览器操作暂不可用。安装后在本插件的设置中点击重新检测，无需重启应用。',
  'configured-invalid': '配置的浏览器路径不可用',
  'cannot-run': '浏览器无法启动',
};

export function readinessOf(status: BrowserStatus): ReadinessAnswer {
  return status.available
    ? { ready: true }
    : { ready: false, needsConfig: NEEDS_CONFIG[status.reason] };
}

function settingsOf(context: PluginControlContext) {
  const dir = context.runtime!.layout.user(context.userId!).dataDir('browser-operation');
  return createBrowserSettings(context.runtime!.storage.createDocStore(dir));
}

function problemOf(detector: BrowserDetector, wanted: string): ExecutableProblem | undefined {
  const facts = detector.facts();
  if (!isAbsoluteFor(facts.platform, wanted)) {
    return 'not-absolute';
  }
  return facts.isExecutable(wanted) ? undefined : 'not-executable';
}

export async function handleSettings(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown>,
  detector: BrowserDetector,
): Promise<BrowserSettingsView | ReadinessAnswer> {
  const settings = settingsOf(context);
  if (method === SETTINGS_SAVE) {
    const wanted = typeof params.executable === 'string' ? params.executable.trim() : '';
    const rejected = wanted === '' ? undefined : problemOf(detector, wanted);
    if (rejected !== undefined) {
      const current = await settings.read();
      return { ...current, status: await detector.status(current.executable), rejected };
    }
    const saved = await settings.save({ ...params, executable: wanted }, context.signal);
    return { ...saved, status: await detector.status(saved.executable, true) };
  }
  const current = await settings.read();
  const status = await detector.status(current.executable, method === SETTINGS_REDETECT);
  return method === READINESS ? readinessOf(status) : { ...current, status };
}
