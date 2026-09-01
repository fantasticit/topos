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

- [x] 核实 `session.replay` 对派生会话可直接复用；不能复用才新增读取路径
- [x] 子代理卡片上的只读入口，在飞与已收尾都在
- [x] 只读转录视图（优先复用既有的覆盖层，不要重建被撤销的右侧面板布局）
- [x] 用例：拉的是子代理自己的会话标识（钉住 `childSessionIdOf` 的拼法）/ 两种状态下入口都在 /
      拉不到时明确降级

## 2b. 历史会话里也看得见（裁决见 `design.md` D7 / D8）

- [x] `core/session/replay.ts` 给 `subagent.report` 加投影规则；**只搬运日志里有的四样**，
      不抬次版本、不带专家名
- [x] `dispatchToolIds` 的闸从"有没有子代理行"收紧成"有没有一行接得住工具卡的内容"
      （`workTitle`），历史里两块并存
- [x] 卡片标题的退路去掉 `preview`——历史里那是含包裹说明的报告全文
- [x] 用例：历史回放后有子代理行 / 标识拼得出子会话 / 入口在历史卡片上也在 /
      没有报告时不造行 / 历史里工具卡不让位、实时照旧让位

## 3. 收口

- [x] 变异检验：两块各改坏一处，记录杀死数
- [x] `pnpm lint` / `pnpm typecheck` / 受影响包的 `vitest run` 全绿

## 已知口子

- 一次分工派多个专家会连续求证多次。本期不做开关，理由见 `design.md` D5。
- `continuable` / `subagent_ask` 仍是死代码，本 change 不碰它们的去留。
- **历史卡片上没有专家名**：`expert` 在日志里，但不在线上的 `subagent.report` 上。
  消掉它是一次独立的次版本变更，理由见 `design.md` D7。
- **收起的历史卡片，摘要行是那段包裹说明**（含一个不透明的子代理标识）。治本要让报告
  事件把结论与包裹分开落盘，见 `design.md` D8 末尾。
- **`topos replay` 那一路什么都不显示**：命令行的 `translateEvent` 对三个 `subagent.*`
  一个分支都没有（增补这条投影规则之前，它显示的是一条正文就是 `subagent.report`
  这七个字的提示）。给它补分支会同时改变实时 `topos run` 的输出，那是一次独立决定。
