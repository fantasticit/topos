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

export const SETTINGS_METHODS = [
  SETTINGS_READ,
  SETTINGS_SAVE,
  SETTINGS_REDETECT,
  SETTINGS_OPEN,
  SETTINGS_CLEAR,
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
