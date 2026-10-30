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

## 已知口子

- 没有 Windows 实测。Windows 上的收益只是按机制推断（Node 22 异步读源码 + Defender 扫描发生在打开
  文件时），量级未知。
- 本机打的 macOS 包带的是构建机自己的 Node（本机 v24），本改动在其上无收益；CI 发版包是 22.17。
- 依赖方的入口可能在被依赖方 `activate()` 失败时已被求值（design §6）。
- 运行期逐个启用插件（`setEnabledPluginIds` → `#enable`）仍串行 import，不在启动关键路径上。
- 未推送、未建 PR、未做独立 review。
