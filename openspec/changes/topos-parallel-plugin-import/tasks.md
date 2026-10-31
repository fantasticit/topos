# 任务

- [x] 1. 查清串行原因与各阶段的顺序要求（design §1），核对与 `topos-unified-plugin-boundary` §8 / §16、
      `topos-portable-startup`「没做的」的关系（design §2）。
- [x] 2. 先确认机制存在：Node 24 缺省 ESM 加载器同步、Node 22.17 异步（proposal「收益的边界」，
      verification.md §1）。
- [x] 3. 先写失败用例（`plugin-runtime/test/candidate-pipeline-import.test.ts`，可控 promise，不靠计时）：
      同层并发、依赖方等被依赖方 import、可选依赖不挡 import 但仍后激活、完成顺序打乱时激活/注册表/
      outcome 与顺序完成时相同、入口失败只连累必需依赖方且后者不 import、被依赖方 activate() 失败时
      管线等在途 import 落定、显式上限与缺省上限。串行实现下 6 红 2 绿（绿的两条是回归护栏）。
- [x] 4. 实现 `plugin-import-schedule.ts`，接进 `activateCandidates`。
- [x] 5. 手工变异：改回串行 / 去掉分层 / 不按序归并 / 去掉上限 / 不等在途 import / 依赖失败不拦截，
      逐项记录红几条后逐字节还原（verification.md §3）。
- [x] 6. 真实发行目录测量：改前改后、Node 22.17 与 Node 24 各多轮，取中位数（verification.md §2）。
- [x] 7. 受影响包：`@topos/plugin-runtime`、`@topos/host`、`@topos/plugin-acceptance` 全量，typecheck、lint、
      Sumi 检查。

## 评审修订（Sumi 评审 r20261031030107385-059d03）

- [x] R1. 依赖环外的插件必需依赖环成员时，旧闸门只认排在前面的必需依赖，环成员已被依赖图剔出
      `ordered`，这条依赖被整条丢弃，消费方入口被提前 import 求值（串行实现从不 load 它）。改为必需
      依赖不在前面即 `skipped`、不 import（`plugin-import-schedule.ts`）；补用例「依赖环消费方不 import」。
- [x] R2. `capability.requires` 被并进等待边，但拓扑序不按它建边，等不等随 id 字典序变。按串行时的事实
      （启动管线不读 `requires`）改为不构成边；补用例「`requires` 目标字典序在前 / 在后」。design §3.1
      与 §3.4 重写，删去「只排序、不拦截」这句与事实不符的话。
- [x] R3. design §3.4 与 §6 的不变量与风险表述按修订后事实改写，不再把「入口被求值而不激活」写成封闭
      列表，注明是按落定情况逐项推出、不是形式证明。
- [x] R4. 收回只为测试开的公共出口：`index.ts` 不再导出 `PLUGIN_IMPORT_CONCURRENCY`，
      `PluginPipelineOptions` 去掉 `importConcurrency`；并发上限用例改为直接驱动调度器（proposal「改什么」同步）。
- [x] R5. `importedModule` 兜底分支的文案改为据实说明是运行时内部不一致，不再归咎依赖插件。
- [x] R6. 先红与变异记在 verification.md §3「评审修订后的补充」。

## 已知口子

- 没有 Windows 实测。Windows 上的收益只是按机制推断（Node 22 异步读源码 + Defender 扫描发生在打开
  文件时），量级未知。
- 本机打的 macOS 包带的是构建机自己的 Node（本机 v24），本改动在其上无收益；CI 发版包是 22.17。
- 依赖方的入口可能在被依赖方 import 成功、`activate()` 失败时已被求值（design §6）；必需依赖 import
  失败、被跳过、落在依赖环里时不会（评审修订后）。
- 运行期逐个启用插件（`setEnabledPluginIds` → `#enable`）仍串行 import，不在启动关键路径上。
- 未推送、未建 PR、未做独立 review。
