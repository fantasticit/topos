# 首句前过程块的完成态对齐

- [x] 从真实会话日志确认最后一轮 `run.settled: ok` 已落盘，且首句之前存在插件过程卡。
- [x] 追踪 `replayEvents`、`foldSessionReplay`、`groupTurns` 与 `historicalIndexesOf`，定位运行序号错位。
- [x] 复用既有视觉方案，归档 S3 图片、设计源、spec 与状态验收映射；未记为用户确认。
- [ ] 先写失败回归用例，再修正索引，并验证成功、失败和普通会话三档。
- [ ] 完成变异检验、浏览器视觉对照、包级检查、Sumi 检查与独立审查。
- [ ] 推送并创建 PR。
