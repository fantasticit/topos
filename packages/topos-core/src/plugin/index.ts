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

export { PLUGIN_KERNEL_MANIFEST_FIELD, parseKernelPluginManifest } from './manifest.js';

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
