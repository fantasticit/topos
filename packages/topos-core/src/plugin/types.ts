/**
 * 插件斜杠命令声明那一侧的最小词汇表：插件标识与声明错误。
 *
 * 旧 `toposKernel` 轨（清单解析、授信账本、加载器、注册面）已按 design §23.1 整块
 * 删除；本文件只留 `commands.ts` 还要的那两样。它必须保持零依赖：
 * `@topos/core/plugin-commands` 这个窄入口要进 webview，模块图闭包只许
 * `commands.ts` → `types.ts` 这一条边（`test/package/browser-safe-entries.test.ts`）。
 */

export type PluginId = string;

export const PLUGIN_ERROR_CODES = [
  /** 声明读不出来（字段类型不对、名字不合字符集、动作不在闭集里……）。 */
  'manifest-invalid',
] as const;
export type PluginErrorCode = (typeof PLUGIN_ERROR_CODES)[number];

export class PluginError extends Error {
  readonly code: PluginErrorCode;
  /** 认识哪些取值——拼错时唯一能自救的信息。 */
  readonly known: readonly string[];

  constructor(
    code: PluginErrorCode,
    message: string,
    options?: { known?: readonly string[]; cause?: unknown },
  ) {
    super(message, options === undefined ? undefined : { cause: options.cause });
    this.name = 'PluginError';
    this.code = code;
    this.known = options?.known ?? [];
  }
}
