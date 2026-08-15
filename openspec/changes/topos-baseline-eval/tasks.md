## 1. 任务集

- [x] 1.1 从 `.deck-archive/` 与历史 run 中挑出 10 个真实任务，覆盖：从零生成 / 局部改版 / 纯文案替换 / 含附件 / 需澄清提问
- [x] 1.2 写 `eval/cases.jsonl`（含 `prompt` / `docSeed` / `checks`），每例的 checks 只放客观可判定项
- [x] 1.3 准备 `eval/fixtures/` 起始文档快照

## 2. 校验器（Red → Green）

- [x] 2.1 Red：为 `pageCount` / `noEmptyPage` / `opsApplied` / `terminatedBy` 四类 check 各写一个失败用例
- [x] 2.2 Green：实现 `eval/checks.mjs`，四类 check 全绿
- [x] 2.3 Refactor：check 注册表化，新增类型只加一个函数

## 3. Runner

- [x] 3.0 **Topos 侧走命令行非交互模式**：`--json` 逐行帧 + 退出码。退出码本就区分「达到最大轮数」这类伪成功，不必另写驱动
- [x] 3.1 `eval/run.mjs`：读 cases → 起 run（既有引擎走后端 API，Topos 走命令行）→ 消费到终态 → 跑 checks → 落一行结果
- [x] 3.2 启动断言：三条引擎的 `baseUrl` / `model` 必须一致，否则拒绝运行
- [x] 3.3 指标采集：`wallMs` / `turns` / token 三项 / `stopReason` / `thinkingMs`
- [x] 3.4 串行执行；每例跑 2 次，结果各记一行（报告阶段取中位数）

## 4. 控制变量实验

- [x] 4.1 开实验分支，A 组（现状参数）跑满三条引擎 × 10 例 × 2 次
- [x] 4.2 修改 `pi-runner.ts` 的 `reasoning: true`、`agent-runner.ts` 的 `effort: 'low'`，跑 B 组
- [x] 4.3 若端点不支持 pi 侧 `reasoning`，退化为单侧对齐并在报告注明
- [x] 4.4 实验分支**不合并**，只把 `eval/` 目录 cherry-pick 回主干

## 5. 报告

- [x] 5.1 `eval/report.mjs`：从 results 聚合成 markdown 对照表（引擎 × 组 × 指标）
- [x] 5.2 `eval/baseline.md`：写入 Claude 路径基线数字 + 控制变量实验结论
- [x] 5.3 结论明确回答：**对齐推理预算后质量差距是否显著收窄**；两种结论都如实写，包括不利于 Topos 的那种

## 6. Wire

- [x] 6.1 `package.json` 加 `eval` / `eval:report` 脚本
- [x] 6.2 `eval/README.md`：如何跑、如何加一个 case、结果怎么读
- [x] 6.3 依据结论更新 `topos-core-foundation/proposal.md` 的 Why 表述
