# Antigravity 外部代理

## UX v1 · 2026-09-15 · 初稿

![S1–S3 设计](../../assets/ux-light-v1.png)
![S1–S3 暗色窄窗口](../../assets/ux-dark-v1.png)

源：[ux-v1.html](../../assets/ux-v1.html)。交互与状态映射见 [design](../../design.md)。

## 行为

- 新配置包含 Antigravity CLI；旧配置不被自动替换。恢复档案提交 provider=antigravity、command=agy。
- 桌面 @ 与 CLI 委派均调用同一适配器；会话身份持久化并精确恢复。
- 正文分片不重复，工具过程可见，成功文件进入现有产物链路。
- 缺少终态、坏 JSON、非零退出、错误结果、会话串线必须失败；取消必须停止进程树。
- 检测区分缺失、不兼容、认证未知，不借检查调用模型。
- 严格权限无法映射时在启动前拒绝，不静默放宽。
