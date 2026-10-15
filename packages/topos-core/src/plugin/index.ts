/**
 * 插件词汇表的根入口转出：只剩插件标识与声明错误。
 *
 * 旧 `toposKernel` 轨（`manifest.ts` / `trust.ts` / `loader.ts` 与 Node 侧发现、
 * 组合根注册面）已按 design §23.1 整块删除；插件的发现、激活与贡献现在由
 * `@topos/plugin-runtime` 负责，core 只保留纯原语。
 *
 * **斜杠命令那一批刻意不从这里转出**：它们走窄入口 `@topos/core/plugin-commands`
 * （`package.json` 的 exports 单指 `dist/plugin/commands.js`），好让 webview 里的桌面端
 * 引得动；包公开面又是逐项报备的（`test/package/out-of-scope.test.ts`），不为此扩大
 * 根入口的对外承诺。`test/package/browser-safe-entries.test.ts` 按模块图闭包守着那个
 * 窄入口：`commands.ts` 只许经 `types.ts` 这一条边。
 */
export { PLUGIN_ERROR_CODES, PluginError, type PluginErrorCode, type PluginId } from './types.js';
