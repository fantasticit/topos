# 实施与验证

- [x] App：先写激活前读取、广播后重读的失败用例；覆盖目录状态、启用行、配置缺口、模型槽和配置入口。首次 Red：6 条中 1 条因能力行仍是旧值失败。
- [x] App：单次成功响应共用投影；补重读失败保留两张旧表的用例。`use-catalog-invalidation` 保持按修订号触发；`live-state` 的 `hydrate` 只覆盖传入字段，失败时不派发两表。
- [x] Host：合成插件用可控 Promise 阻塞激活，核对激活中 `plugin.list` 的 `enablement`、放开后的广播与再次读取。补建 `@topos/host...` 后，`daemon-lifecycle.test.ts` 25 条通过。
- [x] 变异检验：将失效重读临时改回只更新 `pluginCatalog`，App 局部 6 条中 1 条失败；恢复后 `host-commands.ts` 的 SHA-256 与变异前同为 `b4709c7a36cc998025b0cf9f0f253f9917cd489f0a0886a819ad198b48e83d1d`。
- [x] App 全包测试：补建 `@topos/ui`，更新旧行为断言后，560 个文件、3508 条通过。
- [x] App/Host typecheck、lint 与 Sumi `run check`：全部通过。App typecheck 首轮因 `@topos/plugin-ui-api` 缺构建产物失败，补建后复跑通过。
- [ ] Host 全包测试：232 个文件中 228 个通过；1353 条中 1344 条通过、9 条失败。失败集中在 4 个进程夹具用例文件，原因是当前沙箱 `spawnSync ps EPERM`，无法在此环境完成这项门禁。

## 未决

消息通道连接与插件开关的关系待用户确认，不属本次修复。

用户实际安装包、插件页截图与对应日志尚未取得；本次只确认并修复已复现的界面状态旧值缺口。
