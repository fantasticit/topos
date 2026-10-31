# 设计：桌面端退出即时隐藏、启动关键路径提速

## 1. 根因（摘自 2026-10-30 只读诊断）

诊断以 main `dd89a590d` 为基线，在 macOS 上用隔离的 `TOPOS_HOME` 实测；本机负载很高，数字只排
相对顺序。没有 Windows 机器，凡标「推测」的都没有实测证据。

### 退出

| 事实                                                                                                 | 位置（改动前）                                |
| ---------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| 关窗退出分支先 `shutdown_from`，等后台服务退出后才 `app.exit(0)`，窗口全程可见                       | `lib.rs` `CloseBehavior::Exit` 分支           |
| 托盘「退出」同上，也不先隐藏窗口                                                                     | `install_tray` 的 `quit`                      |
| `request_shutdown` 在**调用线程**上每 20 ms `try_wait`，最多 8 s 后强制结束；两个调用点都在 UI 线程  | `request_shutdown`                            |
| 后台服务收场第四步 `listening.close()` 就断开界面，之后还有还锁、关日志、Node 退出加编译缓存落盘     | `main.ts` `createDaemonStop` / `shutdownHost` |
| 编译缓存只在进程正常退出时落盘；缓存为空的第一次退出 macOS 实测多 0.56 s；被硬杀的那次一个字节都不写 | Node 行为，`compile-cache.ts`                 |

Windows 自绘关闭钮走 `plugin:window|close`，触发同一个 `CloseRequested`，与 Alt+F4、任务栏关闭同路。

**潜在竞态（诊断第 5 条）**：把等待挪出 UI 线程之后，页面断线后 250 ms 重连 → 读到残留的
`window.__TOPOS_PORT` → `invoke('mint_ticket')` → 会话凭证已被 `shutdown` 清掉 → `reconnect` →
`connect_once` 读不到 `daemon.json` 判 Missing → `launch_daemon` **在退出途中又拉起一个后台服务**。
改动之前没发作，是因为 UI 线程被堵住、invoke 得不到处理。

### 启动

| 事实                                                                                                                                         | 位置（改动前）                                                         |
| -------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| 首轮九个请求全部串行；`plugin.list` 要问每个插件的就绪状态，macOS 实测 0.3–0.74 s，占首轮链九成以上，Windows 装了 LibreOffice 时推测最多 3 s | `host-commands.ts` `loadInitial` / `loadWorkspaceScope`                |
| Windows 上 `process_alive` 每次起 `tasklist`；正常冷启动关键路径上至少两次（拉起轮询那一跳，加 `connect_once` 再读一次）                     | `daemon.rs` `process_alive`，`lib.rs` `launch_daemon` / `connect_once` |
| `shell.log` 与 `daemon.log` 都没有时间戳；插件目录走结构核对还是全量校验没有任何记录                                                         | `lib.rs` `log_line`，`main.ts`                                         |

## 2. 各项改法

### Q1 退出：先隐藏，后台收尾

新文件 `src-tauri/src/quit.rs` 只放**判定与编排**（`QuitGate` 状态机与 `begin_quit`），不碰 Tauri，
单测直接调用。`lib.rs` 的 `ShellQuit` 把四个外部动作接到 `AppHandle` 上。

`begin_quit` 的顺序：

1. 门闩 `begin()`：不是第一次就什么都不做；
2. **在调用线程上**隐藏全部窗口（用户点下去那一刻窗口就消失）；
3. 把「请后台服务收场并等待 → 退出或重开」交给新线程；调用线程立即返回。

三个入口（关窗退出分支、托盘「退出」、Windows 自绘关闭钮）一律调 `quit_app`。关窗分支改成
`api.prevent_close()`：窗口由退出流程隐藏而不是销毁——收尾期间若有人要求打开，还要把它拉回来；
并且最后一扇窗被销毁会触发一次同步的退出请求。

8 s 超时后强制结束的那一手**原样保留**在 `request_shutdown` 里，只是它现在跑在收尾线程上。
`request_shutdown` 返回结局（已退出 / 超时强制结束 / 句柄坏了），由 `shutdown_from` 写进日志。

**macOS Cmd+Q 不改。** 那一路走 `RunEvent::Exit`，此时窗口已被 Tauri 拆掉，事件循环只剩这最后一次
回调；等在这里与「等完再退出」等价，用户看不到。挪到别的线程反而会让进程先退出、关停行来不及发出
（宿主那边仍会因 stdin 断开而收场，但那是第二道保险，不该当第一道用）。诊断实测这一路 0.28–0.37 s。
这是「`request_shutdown` 不在 UI 线程上同步等待」的唯一例外，而且发生在窗口已经消失之后。
退出流程自己最后那次 `exit(0)` 也会走到这里，那时句柄早已取走，当场返回。

### 「正在退出」门闩

门闩挂在 `Daemon` 上（`quit: QuitGate`）。关上之后：

| 入口                                                          | 行为                                                                 |
| ------------------------------------------------------------- | -------------------------------------------------------------------- |
| `mint_ticket`（没有会话凭证时）                               | 经 `ticket_without_session`：不调 `reconnect`，照旧回「尚未连接」    |
| `reconnect`                                                   | 经 `reconnect_with`：不起连接线程                                    |
| `connect_and_report`                                          | 入口直接返回；连接失败时不派通报、不弹对话框                         |
| `connect_once`                                                | 读到 Missing / Stale 时不停别人、不拉起                              |
| `adopt`                                                       | 退出途中才写出记录的那一个（拉起早于门闩）：当场请它收场，不收进状态 |
| `show_main_window`、单实例回调、托盘「打开」、macOS Dock 图标 | 经 `request_open`：记下来，不显示                                    |

`adopt` 那一格补的是一个更窄的窗口：连接线程在门闩关上**之前**已经起了 `launch_daemon`，后台服务
在门闩关上之后才写出记录。收尾线程那时已经取过句柄（是空的），不在这里处理的话，这个后台服务只能
等壳退出、stdin 断开才收场。

### 门闩与重开的状态机

```text
            begin()                         finish()，期间无人要求打开
Running ────────────▶ Quitting{reopen} ──────────────────────────────▶ Exiting ──▶ app.exit(0)
   ▲                      │ request_open() → reopen = true
   │                      │ begin()        → reopen = false（又一次明确退出，以它为准）
   └──────────────────────┘
      finish()，期间有人要求打开：回到 Running，reopen_in_place()

RunEvent::Exit（Cmd+Q 与最后那次 exit）：seal() → Exiting
```

门闩「关上」= 不在 `Running`。`Exiting` 里的打开请求答 `Deferred` 但不会被消费：此时收尾已经结束、
进程正在退出，窗口是毫秒量级，这一档的请求会丢失，用户需要再点一次。如实记为已知口子。

### 用户裁决（2026-10-30）：退出过程中再次打开，收尾完自动重新打开

实现方式比较了两种：

1. **`AppHandle::restart()` / 重新 spawn 自身。** 看过 tauri 2.11.5 源码：`restart` 在非主线程上
   请求退出，`RunEvent::Exit` 之后 `process::restart` 用**原进程的命令行**起新进程。三个问题：
   开机自启带 `--background` 起来的进程，重启后的新进程会藏着窗口起来，而用户要的是打开；
   新进程要重新冷启动 WebView（Windows 上是 WebView2）与 Rust 运行时，比原地重来更慢；
   新进程能不能起来取决于单实例插件在旧进程 `RunEvent::Exit` 里释放锁与 `process::restart`
   起新进程的先后——这是插件内部顺序，不是我们能守住的契约，抢输了新进程会把参数转给正在退出的
   旧进程然后自己退出，应用就再也不出来了。
2. **不退出进程，在本进程里重走一遍启动。**（采用）收尾结束、`finish()` 返回 `Reopen` 后：
   复位 `announced` 与 `version_checked`（与进程刚起来时一样）、重载页面（等于一次干净的首屏，
   含启动遮罩）、把窗口拉回来、`reconnect`。此时后台服务已经退了、`daemon.json` 已删，连接按需拉起
   一个新的。没有新进程、没有单实例锁的先后问题、不依赖命令行。

「收尾期间来的请求不会立即拉起服务、收尾后会重新打开」由 `quit.rs` 的
`收尾期间的打开请求先排队_收尾之后重新打开而不是退出` 钉住；接线（单实例回调与托盘、Dock 都经
`show_main_window` 过门闩）由 `test/daemon-shell.test.ts` 的登记表钉住。

### Q2 就绪后落盘编译缓存

`compile-cache.ts` 的 `scheduleCompileCacheFlush`，由 `startFromArgv` 在启动完成后调用：
**推迟 5 s** 再调 `module.flushCompileCache()`，定时器 `unref()`、不拖住退出。推迟的理由：落盘是同步写
一批文件（首次或缓存变脏时上千个），就绪那一刻正是界面首轮请求涌进来的时候。5 s 内就退出的，
Node 照旧在退出时落盘，与改动前相同。

版本核实：`module.flushCompileCache` 于 Node v23.0.0 / v22.10.0 加入。macOS 原生包打的是 v24，
Windows 包是 v22.17，两者都有；本机 `node --version` 为 v24.21.0，实测接口存在。接口缺失记
`outcome=unsupported`、抛错记 `outcome=failed`，都不影响服务。

### Q3 / S3 时间戳日志

- 壳：`log_line` 每行前缀 `wall=<UTC ISO 8601 毫秒> mono=<自 run() 起的毫秒>`。新增的行：
  `[启动] 壳开始装配窗口`、`[启动] 端点记录：<档名>`（只给档名——`Live` 里带着引导凭据，
  整份 `Debug` 不许进日志）、`[后台服务] 端点已出现，拉起用时 N ms`、`[退出] 收到退出请求`、
  `[退出] 窗口已隐藏…`、`[退出] 后台服务<结局>，用时 N ms`、`[退出] 收尾结束，壳退出`、
  收尾期间的打开请求与重开。
- 后台服务：`startup-timeline.ts` 写 `[topos-host] phase=<阶段> mono=<performance.now()>ms wall=<ISO>`，
  阶段为 `startup.begin / lock / catalog(mode=structural|full) / plugins(plugins=N) / host /
listening / armed / ready`，收场七个阶段各在**开始之前**记一行 `stop.<阶段>`，以及
  `compile-cache.flush outcome=…`。`startup.begin` 的 `mono` 本身就是 Node 冷启动加载入宿主那一段。
- 不含用户数据：附带取值只许是数目或档位名，没有路径、工作区名、会话内容。**档位的闭集归调用方**
  （`compile-cache.ts` 的 `CompileCacheFlushOutcome`、`@topos/plugin-runtime` 的
  `BundledContentVerification`），日志模块 `startup-timeline.ts` 不认识它们，只约束形状：
  `PhaseValue = number | string`，写出时由 `phaseValueText` 兜底——字符串不像档位名
  （小写 ASCII 开头、只含小写字母数字 `-` `.`、至多 32 字符）就写 `<redacted>`，非有限数同理；
  带空格或 `=` 的文本因此伪造不出别的键。调用方一律经 `PhaseMark` 签名接入，不另造平行签名。

### S2 去掉关键路径上的 `tasklist`

`launch_daemon` 的轮询抽成 `await_endpoint(root, child, alive, timeout)`：每一跳先 `try_wait`，
记录里的进程号**等于自己的子进程号**时，存活就以句柄为准；否则（别人留下的旧记录、开发态经包装脚本
拉起）回到注入的 `alive`（产线是 `process_alive`）。端点判定本身（读原文 → 分档 → 端口不应答降级）
与平时读记录共用 `read_endpoint_with(root, alive)` 这一条管线，`read_endpoint` 就是它配上
`process_alive`；拉起轮询只换判活这一个参数，日后加判据两条路同时生效。它返回读到的那份记录，
`connect_once` 与 `replace_foreign_daemon` 不再拉起之后再读一次。

语义保持：自己的子进程在被回收之前进程号不会被复用，`try_wait` 是比 `tasklist` 更强的判据；
进程号复用与挂住两条判据只对「别人留下的记录」成立，那一侧代码一字未改
（`classify_endpoint`、`hung_daemon_pid`、`stop_hung_daemon_after`）。干净启动（没有 `daemon.json`）
从此一次 `tasklist` 都不起；有残留记录时首次读取与挂住核实照旧要起。

### S1 首轮请求并发

`loadInitial`：`workspace.list`、`model.list`、`plugin.list`、`desktop.settings` 同时发出。
`loadWorkspaceScope`：`workspace.select`、`session.list-all`、`expert.list` 同时发出（后两者自带
工作区标识）；`plugin.commands` 仍排在选中之后（宿主按当前工作区合入保留名）；
`desktop.remember-workspace` 仍在最后。九跳串行变成三到四跳。

保住 `topos-desktop-startup-recovery` 的判据：

- 派发**等四个全部到齐**才开始，顺序与从前相同；任何一个失败在派发任何东西之前整个抛出——部分请求
  成功之后断线不会留下半份快照。
- `plugin.list` 被宿主明确拒绝时的提示，从「请求失败当场派发」改为「其余首轮请求成功之后再派」，
  避免首轮整体失败时还冒出一条插件页提示；文案逐字不变。
- 单次请求超时、断线、业务错误分类都在 `bootstrapConnectedBridge` 的代理里按请求生效，与并发无关。
- 遮罩仍由 `bootstrapped` 判定，`bootstrapped` 仍在全部读完之后置位。

## 3. 不涉及新增界面，故无 UX 初稿

本 change 没有新增或改动任何界面元素、文案、布局或状态：退出只是窗口更早消失（从「后台服务收场后」
提前到「点击当时」），启动只是首轮数据更早到齐、遮罩更早按既有判据退场；收尾期间再次打开时，用户看到
的是既有的启动遮罩与首屏。`control/rules/ux-design-workflow.md` 允许「不改变可见行为的内部重构」在
PR 里写明不涉及界面及依据；这里可见的只是时序，不是界面本身，故不出 UX 初稿。诊断第 7 节第 1 条把这一点
列为待裁决，本 change 按「不需要」处理并在此留痕，评审可推翻。

S1 改了 `packages/topos-app/src/**`，按真机证据规则属于「触及界面路径」，PR 的真机验收段需按该规则处理。

## 4. 已知口子

- `Exiting` 档（收尾已结束、进程正在退出的几毫秒）里来的打开请求会丢失。
- Cmd+Q 路径仍在事件循环最后一次回调里同步等待（理由见上）。
- `reopen_in_place` 的页面重载与窗口显示没有在 Windows 真机上验过。
- Windows 上的实际收益没有实测，靠 tasks 里的日志采集验收。
