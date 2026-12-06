/**
 * 设置页给用户看的文字。来源只有两处，逐字使用：
 * - 本 change `design.md` §7.4 与 §13.1 的已批文字清单（括号里是清单编号，1–19 在前者，20–40 在后者）；
 * - 旧设置页已上线的文字（标「旧页」）。
 * 判据只有后端 `status` 一处；这里只把它翻成一句话，不另判一次。
 */
import type { BrowserStatus } from '../detect.js';
import type { SitePolicy } from '../site-policy.js';
import type {
  BrowserSettingsView,
  ExecutableProblem,
  SiteGrantScope,
} from '../settings-methods.js';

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

/** 设置·数据·行标题（35）。 */
export const DATA_TITLE = '浏览数据';
/** 设置·数据·行说明（36）。 */
export const DATA_HINT = '清除后，需要在此浏览器中重新登录各网站。';
/** 设置·数据·按钮（12）；同时是确认对话框的确定按钮。 */
export const CLEAR_DATA = '清除浏览数据';
/** 设置·数据·确认·标题（37）。 */
export const CLEAR_CONFIRM_TITLE = '清除浏览数据？';
/** 设置·数据·确认（13）。 */
export const CLEAR_CONFIRM_BODY = '将删除此浏览器中保存的登录状态与网站数据，此操作无法撤销。';
/** 设置·数据·进行中（38）。 */
export const CLEARING = '正在清除…';
/** 设置·数据·完成（39）。 */
export const CLEARED = '浏览数据已清除。';
/** 设置·数据·失败（40）。 */
export const CLEAR_FAILED = '浏览数据未清除。请关闭此浏览器的所有窗口后重试。';

/** 设置·站点·标题（9）。 */
export const SITES_TITLE = '已授权的网站';
/** 设置·站点·空态（10）。 */
export const SITES_EMPTY = '尚未授权任何网站。梅莉首次访问某个网站时会请您确认。';
/** 设置·站点·按钮（11）；同时是确认气泡的确定按钮。 */
export const REVOKE = '撤销授权';

/** 设置·站点·范围：工作区（30）、任务（31）。 */
export function scopeLineOf(scope: SiteGrantScope): string {
  return scope.kind === 'workspace'
    ? `工作区「${scope.name}」· 始终允许`
    : `任务「${scope.title}」· 本次任务期间`;
}

/** 设置·站点·撤销确认·标题（32）。 */
export function revokeConfirmTitleOf(site: string): string {
  return `撤销对 ${site} 的授权？`;
}
/** 设置·站点·撤销确认·说明（33）。 */
export const REVOKE_CONFIRM_BODY = '撤销后，梅莉再次访问该网站时会重新请您确认。';
/** 设置·站点·撤销失败（34）。 */
export const REVOKE_FAILED = '授权未撤销，请重新读取后重试。';

/** 读取与保存失败（旧页）。 */
export const READ_FAILED = '浏览器设置读取失败，请重试。';
export const READ_AGAIN = '重新读取';
export const SAVE_FAILED = '设置未保存。请检查程序路径，或重新读取最新设置后重试。';

/*
 * 以下取自 `topos-usability-gap` change 的 `copy.md`（括号里是编号），状态均为已批准。
 */

/** 网站访问审批·设置项（T185）。 */
export const SITE_POLICY_TITLE = '网站访问审批';
/** 选项与随选项的说明：仅在操作网页时询问（T186 / T188）、访问每个新网站都询问（T187 / T191）。 */
export const SITE_POLICY_OPTIONS: Readonly<
  Record<SitePolicy, { readonly label: string; readonly hint: string }>
> = {
  interactions: {
    label: '仅在操作网页时询问',
    hint: '打开与读取网页不再询问；点击、输入、上传等操作仍按网站请您确认。',
  },
  'every-site': {
    label: '访问每个新网站都询问',
    hint: '首次访问每个网站时都会请您确认，包括只打开或读取网页。',
  },
};

/** 从日常浏览器导入登录状态·设置项（T161）。 */
export const IMPORT_TITLE = '从日常浏览器导入登录状态';
/** 设置项说明（T162）。 */
export const IMPORT_HINT =
  '将所选浏览器中已登录网站的登录状态复制到此浏览器。导入后两者互不影响，可随时清除浏览数据。';
/** 主按钮（T163）。 */
export const IMPORT_ACTION = '导入登录状态';
/** 按钮下提示（T164）。 */
export function importCloseHintOf(browser: string): string {
  return `导入前请关闭 ${browser} 的所有窗口。`;
}
/** 导入成功（T165）。 */
export function importedOf(sites: number): string {
  return `已导入 ${String(sites)} 个网站的登录状态。`;
}
/** 实时画面·操作中状态行（T167）。 */
export const LIVE_OPERATING = '智能体正在操作此页面';
/** 实时画面·新鲜度（T168）。 */
export function liveAgeOf(seconds: number): string {
  return `画面更新于 ${String(seconds)} 秒前`;
}
/** 实时画面·暂停按钮（T169）。 */
export const LIVE_PAUSE_ACTION = '暂停并接管';
/** 实时画面·已暂停（T170）。 */
export const LIVE_PAUSED = '已暂停，您可以在浏览器窗口中操作。';
/** 实时画面·交还按钮（T171）。 */
export const LIVE_RESUME_ACTION = '交还给智能体';
/** 实时画面·空态（T172）。 */
export const LIVE_IDLE = '智能体当前没有在操作浏览器。';

/** 导入失败（T166）。 */
export function importFailedOf(browser: string): string {
  return `导入未完成：无法读取 ${browser} 的资料。请关闭该浏览器的所有窗口后重试。`;
}
