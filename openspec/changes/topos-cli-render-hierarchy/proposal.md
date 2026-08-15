## Why

持续会话与一次性 TUI 的对话区读起来像日志墙：用户行、助手正文、思考折叠、运行结局、工具行、警告全部顶齐第一列，轮次之间几乎没有呼吸感。`topos-cli-repl` 已规定五区分区与「用户底色 / 助手前缀」，但**主轴与元数据的视觉权重、轮次边界**仍未落地，对照 Claude CLI 的结构差距一目了然。

## What Changes

- 在呈现层建立统一的**视觉层级契约**：主轴（用户行、助手正文、工具动作）高对比；次要（思考摘要、运行结局/用量、冻结 note）暗色 + 额外缩进。
- 用户行作为**轮次边界**：加大上边距，保证与上一轮内容之间有空行效果。
- 第一列只留给主轴符号；次要行不得与主轴符号顶齐。
- **REPL 与 `topos run` 共用**同一套排版（共享 `render/*` 组件），避免两套观感。
- 成功结局仍显示（降权，不删除）；不改协议、不改冻结粒度、不引入 `/verbose`。

## Capabilities

### New Capabilities

（无）

### Modified Capabilities

- `topos-repl`: 在既有「界面分区与呈现形态」上补充对话区主轴/次要层级与轮次分隔要求；明确一次性 TUI 与持续会话共用同一呈现规矩。

## Impact

- 修改：`packages/topos-cli/src/render/`（`theme.ts`、`turn.tsx`、`stream.tsx`、`tools.tsx`、`app.tsx`、`artifact-row.tsx` 及对应测试）。
- 不改：`repl/` 循环、协议、`model.ts` / `session-model.ts` 归约与冻结语义、瞬时区通知归属。
- 无新依赖；无 **BREAKING** API/退出码变更。

## Non-goals

- 不按轮次聚合 Static 项（方案 3）。
- 不改用户行为圆角方框；不换成 Claude 的 `>` 符号（除非另开变更）。
- 不做 `/verbose` 或环境变量切换详细度。
