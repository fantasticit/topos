# 任务

- [x] 只读诊断（2026-10-30，另由诊断代理完成；本 change 不重做）。
- [x] Q1 退出先隐藏、后台收尾：`quit.rs`（门闩状态机与编排）+ `lib.rs` 三个入口接线；8 s 超时强制结束保留。
- [x] 门闩覆盖 `mint_ticket`、`reconnect`、`connect_and_report`、`connect_once`、`adopt`、`show_main_window`、单实例回调。
- [x] 用户裁决（2026-10-30）：收尾期间的打开请求排队，收尾后在本进程内重新打开（方案比较见 design）。
- [x] Q2 就绪后推迟 5 s 落盘编译缓存，接口缺失或抛错安全降级。
- [x] Q3 / S3 壳与后台服务的时间戳日志，含插件目录校验模式。
- [x] S2 自己拉起的后台服务用 `try_wait` 判活，拉起后不再重读。
- [x] S1 首轮请求按依赖并发，遮罩判据不变。
- [x] 先红证据、变异检验、受影响包全量用例、typecheck、lint、Sumi 检查（记录见交回说明与 PR）。
- [x] macOS 改前实测（见下）。
- [ ] macOS 改后实测：本机在改前一组跑完后锁屏（`CGSSessionScreenIsLocked=true`，03:04 起），
      辅助功能点击关闭钮失败，改后一组未能采集。解锁后按下面的命令补测。
- [ ] Windows 免安装包真机验收（见下）。
- [ ] 真机证据：S1 改动落在 `packages/topos-app/src/**`，按 `ux-design-workflow.md` 属于界面路径；
      可见行为只有时序，PR 的真机验收段需要附 Windows 或 macOS 原生窗口的启动与退出录屏。

## macOS 实测

方法：`tauri build --debug --no-bundle` 构建的壳，隔离 `TOPOS_HOME`，起壳等 `daemon.json` 出现后再等 6 s
进入稳态，用 System Events 点窗口关闭钮；`CGWindowListCopyWindowInfo` 每 5 ms 查该进程的屏上窗口，
`kill -0` 每 5 ms 查后台服务与壳进程。时间相对发起点击的那一刻，含 osascript 投递点击的开销。
本机 18 核，测时 load average 45–49。

| 组     | 窗口消失       | 后台服务退出 | 壳退出  |
| ------ | -------------- | ------------ | ------- |
| 改前 1 | 0.558 s        | 0.537 s      | 0.551 s |
| 改前 2 | 0.360 s        | 0.333 s      | 0.351 s |
| 改前 3 | 0.392 s        | 0.362 s      | 0.380 s |
| 改后   | 未采集（锁屏） |              |         |

改前窗口总是在后台服务退出**之后**才消失（差 15–25 ms），与诊断一致：窗口等着后台服务收场。
隔离数据根下后台服务收场本身很快，所以 macOS 上的绝对收益只有几百毫秒；Windows 上「几秒」由哪一段
构成要看新日志。补测命令（脚本在交回说明列出的 scratchpad 目录）：
`node quit-measure.mjs <壳> <空目录> after-N`，判据是改后「窗口消失」早于「后台服务退出」。

## 怎么读 Windows 上的分段耗时

日志位置：

- 壳：Tauri `app_log_dir` 下的 `shell.log`。Windows 上按 Tauri 2 的约定是
  `%LOCALAPPDATA%\dev.topos.desktop\logs\shell.log`（**未在 Windows 上核实**，以实际为准）。
- 后台服务：`<数据根>\logs\daemon.log`，数据根缺省是 `%USERPROFILE%\.topos`。

读法：

1. `shell.log` 每行 `wall=<UTC> mono=<自壳启动毫秒>ms <正文>`。启动：
   `[启动] 壳开始装配窗口` → `[启动] 端点记录：<档>` → `[后台服务] 未在运行，正在启动` →
   `[后台服务] 端点已出现，拉起用时 N ms` → `[后台服务] 已连接`。相邻两行 `mono` 相减即该段耗时。
2. `daemon.log` 的 `phase=` 行带 `mono=<自 Node 进程起点毫秒>`：
   `startup.begin` 的 mono 即 Node 冷启动 + 载入宿主；`startup.catalog mode=structural|full`
   说明插件目录走哪种校验（**`full` 在打包版上就是故障**：会退回冷启动几十秒）；
   `startup.plugins plugins=N` 与上一行之差是插件导入与激活；随后 `host`、`listening`、`armed`、`ready`。
   `compile-cache.flush outcome=flushed|unsupported|failed` 在就绪约 5 s 后出现。
3. 两份日志用 `wall=` 对齐：壳的「正在启动」到后台服务 `startup.begin` 之差是进程创建加 Node 启动。
4. 退出：`shell.log` 的 `[退出] 收到退出请求` → `[退出] 窗口已隐藏` →
   `[退出] 后台服务<已退出|超时未退出，已强制结束>，用时 N ms` → `[退出] 收尾结束，壳退出`；
   `daemon.log` 的 `stop.<阶段>` 七行（每行记在该阶段开始之前），相邻相减即各阶段耗时，
   最后一行 `stop.stopLogging` 之后是 Node 退出（含编译缓存落盘），这一段由壳那行「用时」减去得到。

PowerShell 快速提取：
`Select-String -Path "$env:USERPROFILE\.topos\logs\daemon.log" -Pattern 'phase='` 与
`Select-String -Path "$env:LOCALAPPDATA\dev.topos.desktop\logs\shell.log" -Pattern 'wall='`。

## Windows 真机验收点

- 关窗、托盘「退出」、自绘关闭钮：点击后窗口立即消失，不再出现「后台服务连接中断」整屏；
  `shell.log` 里「窗口已隐藏」与「收到退出请求」相差毫秒级。
- 退出过程中再次双击图标：不会立即出现窗口；后台服务退出后应用自动重新打开，显示启动遮罩并正常连上。
- 退出后 `%USERPROFILE%\.topos\daemon.json` 不残留（残留说明被强制结束）。
- 启动：`daemon.log` 的 `startup.catalog` 为 `structural`；`shell.log` 拉起用时与旧包对比。
- `%LOCALAPPDATA%\Temp\topos-compile-cache` 在启动约 5 s 后出现条目（`outcome=flushed`）。
- 装了 LibreOffice 的机器上，遮罩退场时间与旧包对比（S1）。

## 已知口子

见 design §4。另：`startFromArgv` 里那一行落盘接线没有单元用例能杀死（入口有进程级副作用，测不了），
靠 macOS 实跑 `daemon.log` 中出现 `compile-cache.flush outcome=flushed` 证明接上了。

## 评审修订（Sumi 评审 r20261031025955176-0299ad）

- [x] 平台注释点名插件领域知识（architecture R1 / plugin-boundary platform-neutrality）：`bootstrap-concurrency.test.ts`
      头注释把 `plugin.list` 的耗时归因于某个插件就绪探测所依赖的本机软件，改成与插件无关的说法。平台五包全树复查，
      本分支没有别的同类点名（host 的 Office 预览提供方是平台自己的预览接缝实现，没装任何插件也成立，不算）。
      **没有先红用例**：现有中性词门禁按 manifest 抽词，抽不到这类外部依赖名；把它登记成词会连带命中平台自己的预览
      提供方，只能整词豁免，豁免之后就拦不住这一处，写一条只 grep 这个文件的用例则是垃圾测试。证据是评审给的复现
      命令修前一处命中、修后零命中。
- [x] 端点判定两份（clean-code C1-1）：抽出 `read_endpoint_with(root, alive)`，`read_endpoint` 与 `await_endpoint`
      共用；`daemon-shell.test.ts` 新增守卫断言两处共用这一条、全文件只有一处分档调用，原有「拉起后不重读、用
      `try_wait` 判活」守卫保留。
- [x] 日志模块写死调用方档位（clean-code C1-2）：`PhaseValue = number | string`，写出时由 `phaseValueText` 兜底
      （不像档位名的字符串写 `<redacted>`）；`scheduleCompileCacheFlush` 改收 `PhaseMark`，`catalogVerificationOf`
      复用 `BundledContentVerification`。design「Q3 / S3」一节同步。
- [x] 组合根堆通用时间格式化（clean-code C1-3）：`SHELL_STARTED` / `stamp_line` / `iso_utc` / `civil_from_days`
      连同用例挪进 `log_stamp.rs`。`ShutdownOutcome` / `ShellQuit` / `reopen_in_place` 未挪：它们是对 `AppHandle`
      的接线，依赖 `lib.rs` 里一串私有函数，挪进 `quit.rs` 会把 Tauri 带进那个刻意不碰 Tauri 的判定文件。
