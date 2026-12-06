# 任务

- [x] 静态追踪扫码适配器的不可用返回与弹窗无条件关闭。
- [x] 记录支持范围及 UX 初稿 v1；spec 引用初稿。
- [x] 初稿在 `2c73bcbaf` 单独提交，之后实施界面修复。
- [x] 15 条相关回归通过，覆盖点击配置、多入口选择、失败反馈、OAuth 和取消；恢复旧关闭行为后 4 条回归失败，源码逐字节恢复。
- [ ] 原生亮、暗、窄窗验收及构建 SHA 证据。
- [ ] Sumi 检查与独立评审。

## 验证资料

- 原始执行输出：`.sumi/verification/connection/red.log`、`green.log`、`mutation.log`、`typecheck.log`。
- 类型检查、ESLint、Prettier 与实现阶段 Sumi delta 通过。
- 原生验收使用隔离的临时用户目录；保持用户正在运行的发行应用和实际连接配置不变。
