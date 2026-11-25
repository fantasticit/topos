# Topos 性能审计与优化报告

审计日期：2026-11-25。基线：`7a1b09bf2387ec6474151d82c49d863e6f8ae7d6`；独占分支 `codex/performance-audit`。

本轮确认并消除了三类重复计算：core 展示回执与恢复快照的重复全日志扫描、CLI 分帧的重复前缀扫描、app 已结算轮次的全行扫描。未将微基准外推为端到端任务加速。

## 审计覆盖

| 范围                | 检查入口与证据                                                                                                | 结论                                                                                                                                                                              |
| ------------------- | ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| core 日志存储       | `store/local/event-store.ts`、`event-stream-index.ts`；5,000 条 1 KiB 实际文件读写探测；增量字节成本用例      | 已有稀疏字节索引、增量追尾及并发恢复，保持现有完整性保护，不添加跨读取缓存                                                                                                        |
| core 请求装配       | `session/request.ts`、`loop/history.ts`、`session/derive.ts`                                                  | 已有上一轮命名槽投影优化；两次日志投影承担封印校验，不以删校验换性能；本轮未做模型端到端测量                                                                                      |
| core 展示物化及恢复 | `session/presentation-materialization.ts`、`loop/presentation-materialization.ts`；公开恢复快照与内部校验基准 | 按完成标记索引与序号区间定位，消除每组事务的全日志扫描；不缓存摘要、不跳过重复标记和区间内无关记录校验                                                                            |
| CLI 启动            | 编译后 `bin/topos.mjs --version`，9 次独立进程，临时数据根                                                    | 中位约 221 ms；静态导入整套命令树及运行插件引导为后续调查候选，未证明各部分耗时占比                                                                                               |
| CLI 输出            | `transport/line-stream.ts`、`transport/stdio.ts`；`render/frame-batch.ts`、`use-transcript.ts`                | 已有 16 ms 合批及终态 flush；本轮只扫描新块的换行符，保留半行、CRLF、flush 和已有超限语义；收益适用于公开 stdio API，当前普通 run/repl 命令仍走同进程通道，未证明普通命令输出加速 |
| app 初始加载        | Vite production manifest 的入口静态依赖闭包；`lazy-routes.tsx`、`lazy-overlays.tsx` 与 UI 懒加载出口          | 首屏静态 JS 2,910,683 字节，gzip 906,713 字节；设置、编辑预览等已有分包；体积仍值得进一步归因，不能把包体积直接当首次绘制耗时                                                     |
| app 高频状态        | `bootstrap/envelope-priority.ts`、`transcript/fold-batch.ts`、`transcript-turns.ts`、`transcript-groups.ts`   | 已有 transition、批量去重、线性分组；本轮从尾部定位最后结算，只核对其后的迟到帧归属                                                                                               |
| host 接线           | `history-replay.ts`、`presentation-recovery.ts`                                                               | 真实恢复入口调用 core 快照，优化实际接入；不改变宿主或插件的装配                                                                                                                  |

## 性能复测

Apple M5 Pro，macOS Darwin 27.3.0，Node v24.21.0。每组预热 3 次、测量 9 次，表中为中位数。合成压力负载；输出序列化和 SHA-256 不计入计时。app 场景每个样本调用 100 次；其他场景每个样本一次。app 优化后接近计时分辨率，不宣称巨大加速倍数。

| 场景                        | 优化前 ms | 优化后 ms |
| --------------------------- | --------: | --------: |
| core-receipts-100           |    1.3767 |    0.6368 |
| core-recovery-snapshot-100  |    1.3686 |    0.5441 |
| core-receipts-1000          |   51.1637 |    5.5202 |
| core-recovery-snapshot-1000 |   56.9304 |    5.3620 |
| core-receipts-3000          |  184.6886 |   16.6650 |
| core-recovery-snapshot-3000 |  258.3735 |   16.3018 |
| core-plain-100              |    0.0101 |    0.0092 |
| core-plain-10000            |    0.6420 |    0.5613 |
| cli-fragmented-64KiB        |    0.1005 |    0.0065 |
| cli-fragmented-1024KiB      |   62.1833 |    0.1388 |
| cli-fragmented-4096KiB      |  937.0207 |    0.6128 |
| app-settlement-100          |    0.0570 |    0.0067 |
| app-settlement-10000        |    5.4360 |    0.0015 |
| app-settlement-100000       |   57.0807 |    0.0008 |

14 组输出 SHA-256 一致。普通无展示回执日志没有可宣称的性能收益；不要把微小波动当改善。core 新增索引占用 O(记录数 + 完成标记数) 的临时空间，未测 RSS/堆峰值。正常递增日志不排序；乱序输入惰性排序后恢复输入顺序。单事务内多个调用的匹配成本仍存在，不宣称全部输入线性。

原始数据：`before.jsonl`、`after.jsonl`。基线模式通过 `git show` 读取固定提交，临时模块在进程退出时删除；基线测量和兼容性脚本都会短暂在源码目录写临时模块，因此不要与 Sumi 检查同时运行。

```sh
pnpm exec tsx openspec/changes/topos-performance-audit/benchmark.mts --baseline
pnpm exec tsx openspec/changes/topos-performance-audit/benchmark.mts
pnpm exec tsx openspec/changes/topos-performance-audit/compatibility.mts
pnpm exec tsx openspec/changes/topos-performance-audit/system-probe.mts
```

## 实际存储与启动探测

`system-probe.json` 记录完整环境和原始结果。批量追加 5,000 条 1 KiB 记录约 13.86 ms；新实例首次 `lastSeq` 约 10.47 ms；100 次热 `lastSeq` 合计 31.29 ms；追加一条后从序号 5,000 追尾约 3.37 ms，只得到序号 5,001。这些是单次观察，不是持久化 SLA、冷磁盘基准或优化前后比较。

## 行为验证

- core 直接相关 5 个文件、44 条用例通过，覆盖持久化、恢复、重放、派生与字节成本。
- CLI 分帧和 stdio 实际入口 11 条通过；新增长分块、空块与字符长度超限口径保护。
- 固定种子 2,000 组 CLI 输入，共 100,000 块，与基线逐块对照输出、flush、溢出计数；app 10,000 组结算及迟到帧状态对照旧算法；结果在 `compatibility.json`。
- 原实现的 core 复杂度保护测试失败：400 条记录读取 `value` 83,400 次，超出 16,000 次预算；索引实现通过。该预算控制访问次数，非墙钟期限。
- 变异：将重复完成标记的拒收阈值从 `>1` 改为 `>2`，4 条用例中 1 条失败；逐字节还原并复跑通过。见 `mutation.json` 与 `mutation.log`。
- 源码改动 ESLint 通过；core 类型检查及 app 包级类型检查通过；CLI 生产源码构建及 app Vite 生产打包通过。

## 验证限制与既有问题

- 递归依赖构建被 doctor 既有 `TOOL_OUTPUT_BUDGET_EXCEEDED` 归因映射缺项阻断。该文件未修改。后续按依赖顺序构建必要包后，CLI 生产构建和 app Vite 打包通过；不把它表述为完整递归构建通过。
- CLI 包级类型检查被既有 `test/report/redact.test.ts:421` 的带额外字段强制转换阻断；生产源码构建通过。
- 未运行真实供应商模型任务、macOS 原生窗口帧率/首次绘制、Windows/Linux、长期内存与耗电专项。
- 本轮未修改 JSX、CSS、文案、导航、交互或加载策略，未制作视觉初稿；app 改动仅为纯函数等价计算优化。

## 后续优先级

1. 先解决上述既有构建和类型检查阻塞，恢复完整验证基线。
2. 对 app 2.91 MB 首屏包做模块归因并测真实首次绘制，再决定是否继续分包；已有懒加载资产的体积不能当作首屏负担。
3. 对 CLI 的约 221 ms 启动分离模块加载、catalog 探测、迁移与激活时间，再决定静态版本查询的早退策略；不能破坏动态插件帮助与命令分派。
4. 测真实长会话的峰值内存、主线程长任务和原生帧率；本轮数字不证明这些指标改善。

## 独立评审与原生补验

常规评审 13 项：10 项通过，3 项后续，未发现阻断行为缺陷。独立 reviewer 定向复跑 104 条测试通过，并以真实基线模块对照 67,863 组 App 输入（含无历史状态、仅 durationMs 的结算与多运行归属）和 9,317 组 CLI 输入，输出一致。固定种子兼容脚本的 App 夹具缺少这些分支，故不能仅依赖那 10,000 组随机结果；该证据缺口作为后续项保留。恢复快照重复构建两次临时索引也作为后续维护项，不宣称消除了所有重复计算。评审结果位于本工作区 `.sumi/runs/r20261125152315260-2401e9/review/`。

受影响回执：实现提交 b17044532 对应 tree `5fb03c00bc83420c83d780cd9f63ddcb0ed2a025`，1,176 条测试通过，2 条沿用既有跳过，11 个 BDD 场景、75 步通过。核心、CLI、app、插件边界与桌面包检查均由既有计划选择；不称为全仓测试或全仓类型检查通过。

设备评审首轮按路径触发拒收了原生附件缺失，现补充实现提交 b17044532 的真实 macOS Tauri WKWebView 亮色、暗色和 560px 窄窗截图。独立临时应用标识与数据目录，真实宿主及三轮持久会话；仅模型传输受控替换，无外部模型调用。已退出验收实例。截图证明原生显示和历史恢复，不证明帧率、首次绘制或供应商任务性能。

- [亮色原生窗口](assets/native-light-b17044532.jpg)
- [暗色原生窗口](assets/native-dark-b17044532.jpg)
- [窄窗原生窗口](assets/native-narrow-b17044532.jpg)
- [构建与附件 SHA-256](assets/native-evidence.json)

## 最终门禁记录

源码及三张原生图像在提交 `feb3f40b5` 上通过 Sumi runtime：`r20261125153821145-8bc783`，执行 21 项、待处理 0 项。附件刷新后的受影响回执 tree 为 `5d3ceee2ef96e21272f56efe152e9a140555dcd3`，同样为 1,176 条通过、2 条既有跳过及 11 个 BDD 场景通过。独立补充 1,371 组 core 基线对照一致。

最终交付更正了截图扩展名和像素元数据：工具实际返回 JPEG，原归档误用了 `.png` 文件名并按 PNG 头读取尺寸。现保留全部图像字节与 SHA-256，文件改名为 `.jpg`，按实际解码记录 2560×1600 宽窗和 1120×1600 窄窗。此后的更正仅涉及文档和附件元数据，按 delta 档验证，不重新宣称原生帧率或全仓类型检查通过。
