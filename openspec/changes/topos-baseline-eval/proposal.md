> **定位已变（2026-08-14 修订）。** 本 change 写于 Topos 尚不存在时，当时它的作用是**决策前提**——回答「值不值得自研」。那个决策点已经过去：P1 地基、P2 沙箱、P3 循环与工具、传输层迁移、命令行与持续会话都已建成，累计 1391 + 661 个测试。
>
> 它现在的作用是**验收基线**：回答「Topos 跑同一批任务，相对既有引擎质量如何、成本如何」。**「对齐 Claude Agent 能力」这句话至今没有任何数字支撑**，而没有数字，后续每个阶段的「改进」都只是感觉。
>
> 随之而来的两处调整：
>
> - **评测入口改用 `topos-cli` 的非交互模式**（`--json` 逐行输出帧 + 退出码），不再需要为评测另写驱动。退出码本就区分「达到最大轮数」这类伪成功，正是评测要的。
> - **对照组多了一个**：除既有三条引擎外，加入 Topos 自身。控制变量实验（对齐推理预算）仍然要做——它当初要回答的问题依然没有答案。

## Why

自研 Topos 的立论前提是「现有 Claude 路径质量更高、Pi 路径更快，差异来自 harness 结构」。**这个归因目前站不住**：两条路径的推理预算根本不同——

- `apps/backend/src/documents/agent/pi-runner.ts` 的模型描述里 `reasoning: false`、`maxTokens: 8192`
- `apps/backend/src/documents/agent/agent-runner.ts` 走 `effort: config.effort`（默认 medium，SDK 不设时为 high）

而 `agent-config.ts` 里记录的实测数据是：一次 18 页生成总时长 908s，其中**思考 478.8s（53%）**，62 次工具调用的真实执行合计只有 9.4s。

也就是说：**观测到的质量/速度差异，有一大块直接来自一个未控制的变量**。若真实原因是推理预算，那自研一个新 harness 不会带来质量提升，整个 Topos 项目的 ROI 前提就不成立。

同时，「对齐 Claude Agent 能力」这个目标目前**没有验收定义**：没有可重复的任务集、没有打分器、没有基线数字。没有它，后续每一个阶段的「改进」都只是感觉。

## What Changes

- 新增 `packages/topos-core` 之外的独立 eval 工件目录 `eval/`（仓库根），承载黄金任务集与跑分脚本。
- 实现最小 eval runner：对同一任务集分别驱动现有三条引擎（claude / deepagents / pi），记录 `{成功率, 墙钟, token, 轮数, stop_reason, 缓存命中}`。
- 执行控制变量实验：在**同模型同端点**下对齐推理预算（把 pi 的 `reasoning` 打开、把 claude 的 `effort` 调至同档），重跑同一提示词集，产出对照报告。
- 产出 `eval/baseline.md`：Claude 路径的权威基线数字，作为后续所有阶段的验收对照。

## Capabilities

### New Capabilities

- `agent-eval`: 可重复的 agent 质量/成本基线评测能力（任务集 + 跑分器 + 基线报告）。

### Modified Capabilities

- （无）本 change 不修改任何运行时行为，仅新增只读的评测工件与脚本。

## Impact

- 新增：`eval/`（任务集 `cases.jsonl`、runner 脚本、报告）。
- 修改：`apps/backend/src/documents/agent/pi-runner.ts`、`agent-runner.ts` **仅在实验分支上临时改推理参数**，实验结束后不保留改动（若结论要求改默认值，另开 change）。
- 非影响：前端、文档 agent 的线上行为、`ppt-master` 技能正文。

## Non-goals

- 不实现 Topos 任何运行时代码。
- 不做自动化 CI 门禁（本阶段跑分由人工触发）。
- 不做 LLM-as-judge 的主观质量打分（本阶段只测客观可判定的指标，见 design）。
