/**
 * 设置页 control 的方法名与答复形状。后端（`settings-control.ts`）与界面（`surface/`）共用这一份；
 * 这里只有常量与类型，不引入任何只能在宿主进程里跑的模块，界面打包时可以放心引用。
 */
import type { BrowserStatus } from './detect.js';
import type { BrowserSettings } from './settings.js';

export const SETTINGS_READ = 'browser-automation.settings.read';
export const SETTINGS_SAVE = 'browser-automation.settings.save';
export const SETTINGS_REDETECT = 'browser-automation.settings.redetect';
export const SETTINGS_OPEN = 'browser-automation.settings.open';
export const SETTINGS_CLEAR = 'browser-automation.settings.clear';
/** 保存网站访问审批（U33）。参数 `{ expectedRevision, sitePolicy }`，答复同读取。 */
export const SETTINGS_SITE_POLICY = 'browser-automation.settings.site-policy';

export const SETTINGS_METHODS = [
  SETTINGS_READ,
  SETTINGS_SAVE,
  SETTINGS_REDETECT,
  SETTINGS_OPEN,
  SETTINGS_CLEAR,
  SETTINGS_SITE_POLICY,
] as const;

export type ExecutableProblem = 'not-absolute' | 'not-executable';

export interface BrowserSettingsView extends BrowserSettings {
  readonly status: BrowserStatus;
  /** 只在保存被拒时有：这次填的值没有落盘。 */
  readonly rejected?: ExecutableProblem;
}

/** 「清除浏览数据」的答复：只有成与不成，不带原因（原因不是给用户看的）。 */
export interface BrowserClearResult {
  readonly cleared: boolean;
}

/** 「已授权的网站」：列出与撤销（后端在 `approvals-control.ts`）。 */
export const SITES_LIST = 'browser-automation.sites.list';
export const SITES_REVOKE = 'browser-automation.sites.revoke';

export const SITES_METHODS = [SITES_LIST, SITES_REVOKE] as const;

/** 授权范围：只有这两种有已批的文字（§13.1 的 30、31）。 */
export type SiteGrantScope =
  | { readonly kind: 'workspace'; readonly name: string }
  | { readonly kind: 'task'; readonly title: string };

/** 一行「已授权的网站」。`id` 是平台给的不透明句柄，只用于撤销。 */
export interface SiteGrant {
  readonly id: string;
  /** `协议://主机[:端口]`。 */
  readonly site: string;
  readonly scope: SiteGrantScope;
}

export interface SiteGrantList {
  /** 按授权时间新的在前。 */
  readonly grants: readonly SiteGrant[];
}

/** 撤销的答复：只有成与不成。 */
export interface SiteRevokeResult {
  readonly revoked: boolean;
}
