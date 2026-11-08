# WeLink 连接器

## ADDED Requirements

### Requirement: 桌面默认提供 WeLink

WL-01、WL-02 · v1 · 2026-11-08 · 初稿。[可编辑源](../../assets/welink-setup.html)

![WeLink 目录及授权初稿](../../assets/welink-setup.png)

#### Scenario: 从目录建立连接

- WHEN 用户选择 WeLink 并扫码授权
- THEN 进入已有工作区和消息来源配置，明确成员与群名单的作用。

#### Scenario: 网关断开后恢复

- WHEN 网关握手失败或已建立连接断开
- THEN 下一次收发可建立新连接，连接失败会关闭旧套接字，尚未确认的接收批次保留。
