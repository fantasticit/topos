/**
 * 插件。**只有一种：内核级、与 core 同进程、同权限**（词汇表与裁决原文见 `types.ts` 开篇）。
 *
 * 插件是 JS 模块，`import` 进主进程。这正是本仓此前那条「不采用进程内控制反转」的
 * 裁决所禁止的事——那条已被用户推翻，理由是本运行时的集成由部署方决定，不存在
 * "我没看过它就跑起来了"的插件。因此门禁**全部压在授信这一道上**（D7，`trust.ts` +
 * `loader.ts`）：首次加载前当场确认、记录带内容摘要落盘、内容变了重新确认、
 * 没有记录就不加载、账本自己落在保护区。
 *
 * **沙箱在这条路上一个字都不参与**——插件按定义就在沙箱之外。写下这一句是为了挡住
 * 将来那句「反正有沙箱兜着」：没有。闸口只有授信一道，它松了就没有第二道。
 *
 * ## 这里曾经还有一条「进程路」
 *
 * 清单声明权限（`topos` 字段）→ 由声明推出沙箱策略 → 一次工具调用起一个进程。
 * 它与上面那条裁决并存了一段时间，现在整条退役了：**它描述的是一个不存在的差别**。
 * 随它一起走的是 `entry.ts` / `tool-call.ts` / `plugin-tools.ts` / `node/plugin-source.ts`，
 * 以及 `manifest.ts` 里解析那个字段的那一半。
 */
export {
  PLUGIN_ERROR_CODES,
  PluginError,
  type KernelPluginManifest,
  type KernelPluginRegistrations,
  type PluginErrorCode,
  type PluginId,
} from './types.js';

export {
  KERNEL_REGISTER_KEYS,
  PLUGIN_KERNEL_MANIFEST_FIELD,
  parseKernelPluginManifest,
} from './manifest.js';

/**
 * **斜杠命令那一批刻意不从这里转出**，尽管两个宿主都要用它。
 *
 * 它们走的是**窄入口** `@topos/core/plugin-commands`（`package.json` 的 exports 里
 * 单指 `dist/plugin/commands.js` 那一个文件），理由不是洁癖：
 *
 *  1. **桌面端引不动这个桶文件。** 它跑在 webview 里，而本文件一路带出 `loader.ts` /
 *     `trust.ts` 的读盘路径。要让两个宿主共用同一份 `{args}` 展开与三条重名裁决
 *     ——不共用的后果是同一个插件在两台机器上生效与否不一样，且两边都不报错——
 *     那份实现就必须待在一个 webview 引得动的地方。
 *  2. **包公开面是逐项报备的**（`test/package/out-of-scope.test.ts`）。为了让命令行
 *     引得到而把它们挂上根入口，等于让一件宿主内部的事去扩大 core 的对外承诺。
 *
 * `test/package/browser-safe-entries.test.ts` 按模块图闭包守着那个窄入口：
 * `commands.ts` 只许经 `types.ts` 这一条边，多一跳当场红。
 */

// ── 运行时加载与 D7 授信门禁 ──────────────────────────────────────────────
export {
  PLUGIN_NOTICE_CODES,
  loadKernelPlugins,
  type KernelPluginLoadOptions,
  type KernelPluginModule,
  type KernelPluginOutcome,
  type KernelPluginPackage,
  type PluginLoadNotice,
  type PluginNoticeCode,
} from './loader.js';

export {
  PLUGIN_TRUST_LEDGER_FILE,
  PLUGIN_TRUST_LEDGER_VERSION,
  assertTrustLedgerProtected,
  parseTrustLedger,
  pluginTrustLedgerPath,
  pluginTrustVerdict,
  serializeTrustLedger,
  upsertTrustRecord,
  type PluginTrustPrompt,
  type PluginTrustRecord,
  type PluginTrustRequest,
  type PluginTrustStore,
  type PluginTrustVerdict,
} from './trust.js';
