# 任务

## 1. 派发前确认

- [x] `SubagentToolsOptions` / `SubagentSuiteConfig` 接一个可选的 `ask`，不给即整块不装
- [x] `subagent_start` 在解析专家名之后、建容器项之前求证；不同意即 `command-failed`，
      理由原样进工具结果
- [x] 桌面组合根把 `runWiringOf` 那份 `ask` 传下去
- [x] 命令行组合根：`respondersOf(channel).ask` 经 `pluginWiringOf` 递下去——**接上了**，
      配套裁决见 `design.md` D6（非交互模式恒回 `unavailable`，那一档照常派）
- [x] `prompts/66-subagent.md` 与 `subagent_start` 的工具描述：告诉模型被拒绝时先改任务说明，
      不要换个说法重试（**文件名是 `66-`**；`tools.ts` 与 `prompts.test.ts` 的注释里那个
      `34-subagent.md` 是陈旧写法，顺手改准）
- [x] 用例：同意后照常派 / 不同意时树上零记录 / 码是 `command-failed` / 理由原样回传 /
      不给 `ask` 时行为一字不变 / `unavailable` 照常派

## 2. 子代理可观察性

- [ ] 核实 `session.replay` 对派生会话可直接复用；不能复用才新增读取路径
- [ ] 子代理卡片上的只读入口，在飞与已收尾都在
- [ ] 只读转录视图（优先复用既有的覆盖层，不要重建被撤销的右侧面板布局）
- [ ] 用例：拉的是子代理自己的会话标识（钉住 `childSessionIdOf` 的拼法）/ 两种状态下入口都在 /
      拉不到时明确降级

## 3. 收口

- [ ] 变异检验：两块各改坏一处，记录杀死数
- [ ] `pnpm lint` / `pnpm typecheck` / 受影响包的 `vitest run` 全绿

## 已知口子

- 一次分工派多个专家会连续求证多次。本期不做开关，理由见 `design.md` D5。
- `continuable` / `subagent_ask` 仍是死代码，本 change 不碰它们的去留。
