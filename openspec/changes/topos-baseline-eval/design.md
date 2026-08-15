## Context

三条既有 harness（Claude SDK / Deep Agents / Pi）都挂在 `apps/backend/src/documents/agent/` 下，共用沙箱、技能、prompt 与子进程 env，差异集中在 `AgentHarness` 这一个插槽上（`agent-harness.ts`）。这为「同条件对照」提供了现成的实验台：只要不动 workspace / prompt / env，换 engine 就是换 harness。

本 change 的全部价值在于**先证伪再动手**。Topos 的总体架构见 `openspec/changes/topos-core-foundation/design.md`。

## Goals / Non-Goals

**Goals**

- 拿到一份可重复、可回放的任务集，跑一次就能产出三条引擎的对照数字。
- 回答一个二元问题：**对齐推理预算之后，质量差异还在不在？**
- 产出 Claude 路径基线，作为 Topos 各阶段的验收对照物。

**Non-Goals**

- 不追求 benchmark 的统计严谨性（样本量不足以做显著性检验），只求**量级可辨**。
- 不做主观质量评分。
- 不接 CI。

## Decisions

### 1. 任务集：10 条，全部来自真实历史

`eval/cases.jsonl`，一行一例：

```jsonc
{
  "id": "deck-18p-product-intro",
  "prompt": "……（原样保存用户当时的提示词）",
  "docSeed": "fixtures/blank.json", // 起始文档状态
  "checks": [
    // 只放客观可判定项
    { "type": "pageCount", "min": 12, "max": 24 },
    { "type": "noEmptyPage" },
    { "type": "opsApplied", "min": 1 },
    { "type": "terminatedBy", "eq": "done" },
  ],
}
```

任务来源：从 `.deck-archive/` 与既有 run 日志里挑 10 个覆盖不同形态的真实任务（从零生成 / 局部改版 / 纯文案替换 / 含附件 / 需要提问澄清）。

**只测客观可判定项**是刻意的：页数、是否有空页、ops 是否真的落库、是否以 `done` 收尾。主观「好不好看」本阶段不测——那需要另一套方法，混进来会污染这次的二元结论。

### 2. 指标：`stop_reason` 必须记录

| 指标                           | 为什么要                                                                  |
| ------------------------------ | ------------------------------------------------------------------------- |
| `passed`                       | checks 全过                                                               |
| `wallMs`                       | 墙钟                                                                      |
| `turns`                        | 轮数——速度差异的主导项                                                    |
| `inputTokens` / `outputTokens` | 成本                                                                      |
| `cacheReadTokens`              | 缓存命中率，Topos 阶段的核心优化指标                                      |
| **`stopReason`**               | 区分「做完了」与「撞上 maxTurns」——后者是**伪成功**，不记录就会被算成通过 |

**一条实测得来的教训**：首轮 80 次运行全部以正常终态收场，于是「达到轮数上限」那条分支一次都没被走到。当时把它记成「评测覆盖缺口，不是代码缺陷」——**这个判断是错的**。加难任务集刻意把预算压到一步、逼出那条分支之后，第一次运行就暴露了评测自己的 bug：终止原因的枚举键被手抄错了（下划线抄成连字符），查表落空后被兜底值静默吞掉，看上去一切正常。

> **覆盖缺口不只是「少一个数字」，是那条路上的代码从没人验过。** 没被走到的分支，它的对错是未知的，而不是默认正确。

由此得到两条纪律：

- **枚举键不手抄，机检对表**：直接读上游的取值集合逐一比对，抄错在本地就红。
- **兜底值不能静默归一**：认不出的取值要留成「未识别：原值」，否则同样的漂移下次仍然无声无息。

同理，**契约常量要照抄而不是引用被测方的**——引用等于让它自证。
| `thinkingMs` | 思考耗时占比，本实验的自变量 |

现有 `RunTimeline`（`run-timeline.ts`）已经在产出耗时画像，runner 复用它的分段标签即可，不另造。

### 3. 控制变量实验的两组

| 组        | claude 路径      | pi 路径            | 目的                 |
| --------- | ---------------- | ------------------ | -------------------- |
| A（现状） | `effort: medium` | `reasoning: false` | 复现当前观测         |
| B（对齐） | `effort: low`    | `reasoning: true`  | 把推理预算拉到同一档 |

判读规则：

- **B 组质量差距显著收窄** → 差异主要来自推理预算，harness 结构不是主因。Topos 仍可做（工程自主性、可观测性、插件生态是独立价值），但 proposal 的 Why 必须改写，**不能再声称「自研带来质量提升」**。
- **B 组质量差距依然存在** → 差异来自 harness 结构（技能渐进加载、纪律、禁子代理），Topos 的 ROI 前提成立。

两种结论都要写进 `eval/baseline.md`，包括「结论不利于 Topos」的那种。

### 4. runner 形态：脚本，不是框架

`eval/run.mjs`，Node 脚本，串行跑（并行会让墙钟数字失真）。输出 `eval/results/<engine>-<group>-<ts>.jsonl`，一行一例。报告由 `eval/report.mjs` 从结果文件聚合成 markdown 表。

不引入任何 eval 框架。它的全部职责是：读 cases → 调后端 API 起 run → 消费 SSE 直到终态 → 跑 checks → 落一行结果。

### 5. 凭证与环境

复用 `.env` 现有配置（`ANTHROPIC_BASE_URL` / `AI_DECK_MODEL` / `ANTHROPIC_API_KEY`）。**实验期间三条引擎必须打同一个端点、同一个模型**——这是控制变量的前提，runner 启动时断言，不一致直接拒绝运行。

## Risks / Trade-offs

- **样本量小**：10 条例子的差异可能被噪声淹没。缓解：每例跑 2 次取中位数，且只在「量级差异」上下结论，不解读 10% 以内的波动。
- **第三方兼容端点的 `reasoning` 支持度未知**：Pi 侧把 `reasoning` 打开后端点可能不认。若如此，B 组改为「把 claude 的 effort 降到 low」单侧对齐，并在报告中注明这是不完全对照。
- **改 pi-runner/agent-runner 的实验代码不能漏回滚**：实验在独立分支进行，结论产出后分支不合并，只合并 `eval/` 目录。

## Migration Plan

1. 本 change 完成 → `eval/baseline.md` 有数字。
2. 依据结论决定 `topos-core-foundation` 的 proposal Why 如何表述。
3. 后续每个 Topos 阶段完成时重跑同一任务集，与基线对照。
