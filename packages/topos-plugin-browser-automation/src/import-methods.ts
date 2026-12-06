/**
 * 「从日常浏览器导入登录状态」（U29）的 control 方法名与答复形状。后端（`import-control.ts`）与
 * 设置页共用这一份；这里只有常量与类型，界面打包时可以放心引用。
 */

/** 本机能导入的浏览器。没有（含不支持的系统）时答空列表，设置页不出现导入入口。 */
export const IMPORT_SOURCES = 'browser-automation.import.sources';
/** 导入。参数 `{ source }` 只认 `IMPORT_SOURCES` 答过的标识。 */
export const IMPORT_RUN = 'browser-automation.import.run';

export const IMPORT_METHODS = [IMPORT_SOURCES, IMPORT_RUN] as const;

export interface ImportSourceView {
  readonly id: string;
  /** 浏览器名。 */
  readonly name: string;
}

export interface ImportSourceList {
  readonly sources: readonly ImportSourceView[];
}

/** 导入的答复：成了带网站数；不成不带原因（原因不是给用户看的）。 */
export type ImportResult =
  { readonly imported: true; readonly sites: number } | { readonly imported: false };
