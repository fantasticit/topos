/**
 * 设置页给用户看的文字。来源只有两处，逐字使用：
 * - 本 change `design.md` §7.4 的已批文字清单（括号里是清单编号）；
 * - 旧设置页已上线的文字（标「旧页」）。
 * 判据只有后端 `status` 一处；这里只把它翻成一句话，不另判一次。
 */
import type { BrowserStatus } from '../detect.js';
import type { BrowserSettingsView, ExecutableProblem } from '../settings-methods.js';

export type { BrowserStatus, BrowserSettingsView, ExecutableProblem };

type Unavailable = Extract<BrowserStatus, { available: false }>['reason'];

/** 组标题（旧页）。 */
export const GROUP_TITLE = '本机浏览器';

/** 「重新检测」按钮（旧页）。 */
export const REDETECT = '重新检测';

const UNAVAILABLE_LINES: Readonly<Record<Unavailable, string>> = {
  /** 设置·程序·未检测到（5）。 */
  'not-found':
    '尚未检测到可用的浏览器。请安装 Google Chrome，或在下方填写浏览器程序的完整路径后重新检测。',
  /** 设置·程序·路径不可用（6）。 */
  'configured-invalid': '填写的路径不可用。请确认该路径指向浏览器程序本身，然后重新检测。',
  /** 旧页的状态文字；已批清单里没有这一态的句子。 */
  'cannot-run': '浏览器无法启动',
};

/** 状态行的那一句。可用时是「设置·程序·已检测到」（4）；拿得到版本才带版本。 */
export function statusLineOf(status: BrowserStatus): string {
  if (status.available) {
    return `已检测到 ${status.name}${status.version === undefined ? '' : ` ${status.version}`}`;
  }
  return UNAVAILABLE_LINES[status.reason];
}

/** 路径行（旧页）。 */
export const PATH_LABEL = '浏览器路径';
export const PATH_HINT = '留空时自动查找常见安装位置。仅当浏览器安装在其他位置时填写。';
export const PATH_PLACEHOLDER = '自动查找';
export const SAVE = '保存';
export const CLEAR = '清空';
export const SAVED = '已保存，无需重启应用。';

export const REJECTED_LINES: Readonly<Record<ExecutableProblem, string>> = {
  'not-absolute':
    '未保存：该路径不是完整路径。请填写浏览器可执行文件的完整路径，或清空以恢复自动查找。',
  'not-executable': '未保存：该路径不存在或不可执行。请更正路径，或清空以恢复自动查找。',
};

/** 第二组的行标题（旧页）。 */
export const PROFILE_TITLE = '浏览器配置';
/** 设置·登录·说明（7）。 */
export const PROFILE_HINT =
  '此浏览器使用独立的资料，与您日常使用的浏览器互不影响。在这里登录过的网站会保持登录状态。';
/** 设置·登录·按钮（8）。 */
export const OPEN_BROWSER = '打开浏览器';

/** 读取与保存失败（旧页）。 */
export const READ_FAILED = '浏览器设置读取失败，请重试。';
export const READ_AGAIN = '重新读取';
export const SAVE_FAILED = '设置未保存。请检查程序路径，或重新读取最新设置后重试。';
