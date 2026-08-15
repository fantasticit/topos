## Context

动机见 `proposal.md`。呈现骨架已在 `topos-cli-repl`（五区分区、用户整行底色、助手前缀、通知走瞬时区、`Static` 冻结）。问题在**对话区内部扁平**：主轴与元数据同列同权，轮次贴在一起。

约束：继续只用 ANSI 具名色；不改协议与冻结粒度；单文件 ≤500 行；测行为不测具体色值字符串。

## Goals / Non-Goals

**Goals:**

- 对话区可一眼分清用户 / 助手 / 工具；元数据仍可见但降权。
- REPL 与 `topos run` 共用同一套 gutter / 次要行样式。
- 长会话 `Static` 追加语义不变。

**Non-Goals:**

- 轮次聚合成单个 Static 项；方框气泡；符号换成 Claude；`/verbose`。

## Decisions

### D1. 呈现层契约，不改归约

在 `render/theme.ts` 增加排版常量（主轴 gutter、次要 gutter、用户行上边距），由 `turn` / `stream` / `tools` / `app`（`RunFooter`）/ `artifact-row` 消费。

**备选**：按轮次聚合冻结项 → 结构更像 Claude，但动 ledger/key/测试面过大，本轮不做。

### D2. 三级视觉角色

| 角色 | 内容                               | 呈现                                         |
| ---- | ---------------------------------- | -------------------------------------------- |
| 主轴 | 用户行、助手正文、工具/产出行      | 高对比；用户整行底色；助手/工具缩进 `GUTTER` |
| 次要 | 思考摘要、运行结局/用量、冻结 note | `dimColor` + `META_GUTTER`                   |
| 边界 | 用户行                             | 加大 `marginTop`，制造与上一轮的空行         |

第一列只留给主轴符号（用户引导符、助手 `●`、工具符）。次要行不得顶齐第 0 列与主轴对齐。

### D3. 结局仍渲染（用户选 B）

成功 `OutcomeLine` / `RunFooter` 不删除，统一走次要样式。用量仍可在状态栏出现；对话里是降权副本。

### D4. 共用次要行容器

抽极小的次要行包装（或共享 props 约定），避免 REPL `OutcomeLine` 与 one-shot `RunFooter` 漂移。

### 数据契约（呈现常量）

```ts
/** 主轴相对终端左缘的缩进列数（助手正文、工具行） */
GUTTER: number; // 建议 1–2

/** 次要行相对左缘的缩进（思考 / 结局 / note） */
META_GUTTER: number; // > GUTTER

/** 用户行作为轮次边界的上边距（行） */
USER_ROW_MARGIN_TOP: number; // ≥ 1，目标视觉上空一行
```

不新增协议字段；不改 `FrozenEntry` / `ReplEvent` 形状。

## Risks / Trade-offs

- [窄终端挤正文] → gutter 取小常数，不做卡片/边框。
- [浅色主题 dim 偏淡] → 继续 ANSI + `dimColor`，不写死 RGB。
- [只改 REPL 漏 one-shot] → `RunFooter` 与 `OutcomeLine` 同契约；任务含两边冒烟。
- [误动冻结语义] → 禁止改 `model.ts` / `session-model.ts` 归约。

## Migration Plan

1. 常量 + 组件样式（TDD：结构断言）。
2. 本地多轮 REPL + 一次 `topos run` 肉眼验收。
3. 无协议/配置迁移；回滚即还原 `render/*`。
