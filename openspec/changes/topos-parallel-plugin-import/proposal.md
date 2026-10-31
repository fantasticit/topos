# 提案：插件入口按依赖分层并发 import，激活仍按拓扑序逐个进行

## 为什么

后台服务启动时，`@topos/plugin-runtime` 的 `activateCandidates`（`candidate-pipeline.ts`）对 28 个
内置插件逐个 `await candidate.load()` 再 `activatePlugin`。实测这一段约 1.2–1.5 s，其中 import
占 97% 以上，`activate()` 合计只有约 5 ms（verification.md §1）。Windows 免安装包启动慢的诊断推测
Defender 逐文件扫描会放大这一段，但没有 Windows 数据。

`topos-portable-startup/tasks.md`「没做的」一节把「插件并行 import / 懒激活」列为需要新裁决的事项。

## 裁决（用户 2026-10-30）

**现在就做：插件按依赖层并行 import。**

## 先说清楚收益的边界（实测发现，影响这项改动值不值）

并发 `import()` 能不能重叠 I/O，取决于 Node 的 ESM 加载器是否异步读文件：

- **Node 24（本机开发与本机打的 macOS 包）**：缺省加载器是同步的（`defaultLoad` 调
  `getSourceSync`）。28 个 import 同时发出，整个过程事件循环**一圈都不转**。所以在 Node 24 上这项
  改动的收益**在结构上就是零**。
- **Node 22.17（CI 发版流水线 `NODE_VERSION`，即 Windows 包实际带的那一份）**：`defaultLoad` 是
  `async`，源码经 `readFile` 异步读，import 期间事件循环转 58–127 圈。并发 import 能重叠这部分读文件。
  本机实测中位数约快 10%（噪声很大，见 verification.md）。解析阶段（stat、realpath、package.json）
  和 CJS 模块仍然是同步的，重叠不了。

所以：这项改动只对带 Node 22 的发行包有作用，而且只重叠 ESM 源码读取这一部分；将来发行包升到
Node 24，收益随之归零。真正按文件数削减启动代价的是「host 与插件打包成少量文件」，不是这一项。

## 改什么

- `@topos/plugin-runtime`：新增 `plugin-import-schedule.ts`，按依赖调度插件入口 import；
  `activateCandidates` 改为从调度结果取模块，激活循环本身不变。
- 并发上限是调度器内部常量 `PLUGIN_IMPORT_CONCURRENCY = 4`，不进包的公共出口，也不作为管线选项暴露
  （评审修订：此前的 `PluginPipelineOptions.importConcurrency` 与导出只有测试在用，已收回）。

## 不改

- 激活顺序、注册表顺序、诊断与 outcome、`failActivation` 回调的顺序与内容。
- 运行期单个插件的启用（`host-runtime.ts` 的 `#enable`）：一次只启一个插件，没有可并发的东西。
- 懒激活、host 打包：不在本 change 内。
