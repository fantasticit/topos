# 任务

- [x] 诊断：卡头判据只看工作项状态，运行收场无人重发（诊断记录在主会话，结论摘入 proposal）。
- [x] UX 初稿 S1 v1（亮 / 暗 PNG + 可编辑源 `assets/prototype.html`、`assets/render-ux.mjs`），单独提交，早于实现；用户已确认（2026-10-30），确认时追加裁决 5（活动面板同一判据）、裁决 6（新一轮起跑即重算）。
- [x] Red：插件单元（`test/display/work-card-settled.test.ts` 5 条全红；`work-card-settle-wiring.test.ts` 1 条红）。
- [x] Red：验收 `work-cards-wire` 改期望 + 正常结束 / 用户停止两条集成用例（3 条全红，期望 `list-checks`、实得 `circle-notch`）。
- [x] Red：App 轮次收纳只认 `running` 标记（`plugin-card-activity-turn.test.tsx` 新增 2 条，1 条红）。
- [x] Green / Wire：`presentation.ts` 判据、`presenter.ts` 收场重发、`agent-extension.ts`（自 `runtime.ts` 拆出，行数上限）总装 `settle`、`AppTranscript.tsx` 收纳判据。
- [x] 变异检验四项（结果见 PR / 交接）。
- [ ] 裁决 5：活动行与清单卡条目共用 `itemShapeOf`；活着翻转时连活动行一起重发（Red → Green → 变异）。
- [ ] 裁决 6：`workAgentExtension` 的 `prepare` 起跑即记活着并重发（Red → Green → 变异；验收用真实 Host 证明帧到达）。
- [ ] 真机验收截图（亮 / 暗 / 窄窗，注明构建短 SHA）——本次未做，需在桌面端真机补拍。

## 未决

- 后台作业项在运行结束后收场时，收场写入经那一次运行的存储发帧；运行已结束后这条帧能否到达界面未核实
  （既有问题，不由本次引入）。若到不了，作业项的卡头会一直转到下一次有人动它。

- ~~活动面板里停在进行中的本会话项仍显示「运行中」~~：用户 2026-10-30 裁决 5 一并处理，见下方任务。
