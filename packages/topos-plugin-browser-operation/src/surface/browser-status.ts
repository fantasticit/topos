/**
 * 设置页与任务工作面共用的状态判读与文字（逐字取自已批准的浏览器侦测推荐稿 1–10 与已上线文字）。
 * 判据只有后端 `status` 一处；这里只把它翻成标题与说明，不另判一次。
 */
import type { BrowserStatus } from '../detect.js';
import type { BrowserSettingsView, ExecutableProblem } from '../settings-control.js';

export type { BrowserStatus, BrowserSettingsView, ExecutableProblem };

type Unavailable = Extract<BrowserStatus, { available: false }>['reason'];

export function statusTitleOf(status: BrowserStatus): string {
  if (status.available) {
    return `已找到 ${status.name}${status.version === undefined ? '' : ` ${status.version}`}`;
  }
  return UNAVAILABLE_TITLES[status.reason];
}

const UNAVAILABLE_TITLES: Readonly<Record<Unavailable, string>> = {
  'not-found': '尚未找到可用的浏览器',
  'configured-invalid': '配置的浏览器路径不可用',
  'cannot-run': '浏览器无法启动',
};

export const UNAVAILABLE_WHY: Readonly<Record<Unavailable, string>> = {
  'not-found':
    '浏览器操作需要本机安装 Google Chrome 或 Chromium；未找到时，任务中无法打开独立浏览器。',
  'configured-invalid': '下方填写的路径不存在或不可执行，因此没有改用其他位置的浏览器。',
  'cannot-run':
    '已找到的浏览器未能以独立配置启动。请更新浏览器后点击重新检测，或在下方填写其他浏览器的路径。',
};

export const REJECTED_LINES: Readonly<Record<ExecutableProblem, string>> = {
  'not-absolute':
    '未保存：该路径不是完整路径。请填写浏览器可执行文件的完整路径，或清空以恢复自动查找。',
  'not-executable': '未保存：该路径不存在或不可执行。请更正路径，或清空以恢复自动查找。',
};

/**
 * 任务里能不能尝试打开独立浏览器：找到了就能；「无法启动」只是检测失败，后端仍会照常尝试
 * （检测在 Windows 上未经真机验证，不能让它挡住真实启动）。没找到或配置的路径不可用时不能。
 */
export function canOpen(status: BrowserStatus): boolean {
  return status.available || status.reason === 'cannot-run';
}
