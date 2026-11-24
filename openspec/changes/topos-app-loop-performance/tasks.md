# 验收记录

- [x] 主工作区快进到 76b54dbee9622bef9e8e22b5dbdb903d765408e2，创建独立 codex/perf-app-agent-loop 分支与 worktree。
- [x] 2026-11-23 用户确认范围，Sumi boundary confirm 已记录。沿用领域中立、插件契约、降级、协议兼容、人工兜底五项常设边界。
- [x] 实测重复扫描并保存 before.jsonl / after.jsonl，九组输出 SHA-256 一致。
- [x] 前端保留最后一个宿主块、运行优先级、owner 去重和文件来源顺序；2 条数据归属用例通过。
- [x] 核心直接回归 46 条通过；扩展 session + loop 回归 395 条通过、2 条既有跳过。
- [x] 核心变异：不删除旧槽，20 条 derive 用例中 2 条失败；前端变异：取消文件去重，2 条用例中 1 条失败；两处均核对 SHA-256 逐字节还原。
- [x] App / core 类型检查、App 生产构建、改动源码 ESLint 与 git diff --check 通过。构建仍有既有大型 chunk 提示，本次未改打包策略。
- [x] 受影响 BDD：session-recovery，2 场景、10 步骤通过。
- [x] Sumi delta 检查通过。
- [ ] Sumi runtime 独立评审与原生桌面验收。当前已安装小搭可打开，但尚未取得可核实构建 SHA 的亮、暗、窄窗截图，不能当成本次改动的原生验收证据。

本次不改变可见界面，无初稿图片的适用性依据见 design.md。没有测试模型服务响应速度，没有测桌面端 FPS / INP / 内存峰值。未创建 PR、未推送。
