# 前端 App 与 agent loop 性能优化

## 支持范围

确认日期：2026-11-23。用户在会话中确认“按此范围优化”。

### 支持

- 更新到远端最新 main，优化前端 App 的本地状态处理与 agent loop 本地计算、I/O；以瓶颈证据、前后比较和回归验证验收。来源：用户选择。
- Topos 保持领域无关，组合根和插件公开契约不变。来源：常设边界。

### 不处理

- 不改变界面、产品交互、模型选择和协议，不夹带无关重构或依赖变更。来源：用户选择。
- 平台不引入具体插件知识。来源：常设边界。

### 可接受的异常

- 可选依赖缺失时明确降级，保留可用路径；性能测量区分本地处理与模型服务耗时。来源：常设边界。

### 兼容范围

- 遵守现有协议主次版本规则，保留日志重建、作用域、取消和并发语义。来源：常设边界。

### 人工兜底

- 无法获得的外部模型或原生桌面证据如实记录；合并例外由用户决定并留痕。来源：常设边界。

## 界面适用性

本次仅优化内部数据处理，不修改组件、CSS、文案、导航和交互语义。依照 ux-design-workflow 的内部重构条款，不新增视觉方案；触及 App 源码仍需按门禁补充原生窗口证据。

## 根因与实现

- 前端入口：TranscriptPaneView → transcriptLayoutOf → historicalFilesByBlockOf。旧实现为每个运行过滤全部文件，复杂度为 O(运行数 × 文件数)。抽出该纯计算后，先确定最后一个宿主块，再单次扫描文件按运行分组。保留顺序、归属与 owner 去重，没有修改 JSX 或界面语义。
- 运行入口：runLoop → createRunState 的 assembler → assemble → deriveMessages。命名槽每次更新都过滤全部幸存历史。改用按序号索引且保持插入顺序的 Map，槽删除为 O(1)；摘要仍在幸存历史前，工具事务期间的延迟消息保持顺序。仍独立读取日志两次，并执行请求封印与内容校验，没有缓存日志或跳过安全检查。

## 性能证据

同一台机器、Node 24.21.0，预热 3 次、采样 9 次，记录中位耗时。输入为合成压力负载。基线为 76b54dbee9622bef9e8e22b5dbdb903d765408e2，脚本通过 git show 读取原始实现；优化后从实际生产模块导入。

| 场景                        | 优化前 ms | 优化后 ms |   前/后 |
| --------------------------- | --------: | --------: | ------: |
| app-100-turns-500-files     |     0.385 |     0.065 |   5.95× |
| app-1000-turns-5000-files   |    33.931 |     0.413 |  82.20× |
| app-3000-turns-15000-files  |   291.592 |     0.975 | 299.20× |
| loop-100-turns-300-events   |     0.485 |     0.504 |   0.96× |
| loop-plain-100-turns        |     0.224 |     0.317 |   0.71× |
| loop-1000-turns-3000-events |     6.447 |     3.713 |   1.74× |
| loop-plain-1000-turns       |     1.890 |     2.090 |   0.90× |
| loop-3000-turns-9000-events |    39.539 |    11.182 |   3.54× |
| loop-plain-3000-turns       |     5.908 |     6.166 |   0.96× |

九组输出 SHA-256 逐组一致，涵盖消息顺序、来源序号与文件归属。无命名槽的对照没有可宣称的加速，小规模输入存在 Map 固定开销；收益集中在长历史反复更新槽位及多轮文件归属。这些数字不代表整段任务快同样倍数；模型网络耗时、日志读盘、界面帧率和内存峰值均不在此微基准范围。

复现：

```sh
pnpm exec tsx --tsconfig packages/topos-app/tsconfig.json openspec/changes/topos-app-loop-performance/benchmark.mts --baseline
pnpm exec tsx --tsconfig packages/topos-app/tsconfig.json openspec/changes/topos-app-loop-performance/benchmark.mts
```

原始结果：before.jsonl、after.jsonl。基准不设置机器相关的墙钟测试门槛。

## 原生验收补齐

实现提交 `907c1b88e2d46a2646f69a6a2d39d0ef5e113472` 的 macOS WKWebView 原生亮、暗、560px 窄窗证据已保存于 assets/，详细步骤、构建关系与测量边界见 tasks.md 和 assets/native-evidence.json。未改变产品界面；本次仅补齐原生冒烟证据，不将受控模型会话外推为供应商或整体性能验收。
