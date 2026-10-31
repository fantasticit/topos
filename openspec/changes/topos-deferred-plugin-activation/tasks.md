# 任务

- [x] 运行时 `deferActivation`：不激活、报 `activating`、经启用集合激活。
- [x] 宿主闸与后台激活，激活结束广播目录失效。
- [x] 壳上限维持 30 秒；超时保留进程句柄。
- [x] Windows 真机复测（换包后第一次连上约 6.3 秒、插件约 14.3 秒就绪；第二次约 2.4 秒、约 4.4 秒）。
- [ ] Windows 重启后的最冷启动复测：上一版同类启动 29.6 秒，新版尚未覆盖。

## 已知口子

- 激活期间发消息会等到激活结束，输入框没有专门的提示。冷启动最长约 10 秒。要提示须先出 UX 初稿。
- 插件入口（侧栏、设置页）在激活结束后才出现。
- 后台激活走 `#switch` 的串行路径，主干的分层并发 import（`plugin-import-schedule.ts`）只作用于同步激活路径，这里用不上。
- 激活期间打开历史会话也要等：`session.replay` 依赖插件的事件回放项，不在放行名单。
- 模块载入 4.2 秒仍在关键路径上；`@topos/core` 在 `sidecar/` 与 `plugin-catalog/` 各载入一份。
- 这组数字量自与 `topos-desktop-quit-and-startup-latency` 合并之前的构建，合并后尚未在 Windows 复测。日志读法见那份 change；本 change 新增 `phase=plugins.settled` 与 `plugin-trace` 两种行，`host-console.log` 记后台服务的 stderr。
