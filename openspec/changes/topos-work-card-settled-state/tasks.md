# 任务

- [x] 诊断：卡头判据只看工作项状态，运行收场无人重发（诊断记录在主会话，结论摘入 proposal）。
- [x] UX 初稿 S1 v1（亮 / 暗 PNG + 可编辑源 `assets/prototype.html`、`assets/render-ux.mjs`），状态：初稿，按用户 2026-10-30 裁决落图；单独提交，早于实现。
- [ ] Red：插件单元（待办不转、收场重发停转、停止后的本会话项停转、后台作业项照转）。
- [ ] Red：验收 `work-cards-wire` 改期望 + 进行中被收场的集成用例。
- [ ] Red：App 轮次收纳只认 `running` 标记。
- [ ] Green / Wire：`presentation.ts` 判据、`presenter.ts` 收场重发、`workAgentExtension` 总装 `settle`、`AppTranscript.tsx` 收纳判据。
- [ ] 变异检验四项。
- [ ] 真机验收截图（亮 / 暗 / 窄窗，注明构建短 SHA）。

## 未决

- 活动面板里停在进行中的本会话项仍显示「运行中」（活动行未按运行状态降级）；是否一并处理待裁决。
