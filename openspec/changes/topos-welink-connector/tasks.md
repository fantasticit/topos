# 任务

- [x] 归档 WL-01 与 WL-02 初稿，复用现有主题、扫码流程和键盘顺序。
- [x] 默认分发 WeLink，并从发行目录验证连接器注册。
- [x] 在本地验证扫码响应、消息映射、断线重连、重交和回复。
- [x] 验证桌面换票遇到失效端口后会触发恢复，并防止迟到的请求清除新会话。
- [ ] 用真实 WeLink 账号验证桌面端扫码、收发消息和网关断线后的恢复。

macOS Tauri 原生窗口，构建 `4a3f8e0aa`。核对了 WeLink 与微信同列、二维码展示和取消扫码。二维码由本地模拟授权响应生成。

- [浅色连接器目录](assets/welink-light-4a3f8e0aa.jpg)
- [深色扫码窗口](assets/welink-dark-4a3f8e0aa.jpg)
- [窄窗扫码界面，宽 1041 点](assets/welink-narrow-4a3f8e0aa.jpg)
