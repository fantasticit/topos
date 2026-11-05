# 任务

- [x] 定位通知入口绕过宿主与开关的问题。
- [x] 保存 S1–S3 UX 初稿和行为规范，设计提交 c1e5a0b58 早于界面实现。
- [x] 回归测试 Red → Green，接入真实入口；旧浏览器直发路径已删除。
- [x] 行为验证：app 58 条、calendar 8 条、contract 4 条通过；插件边界 58 条通过。
- [x] 变异检验：移除通知开关判断，3 条通知用例中 1 条失败；按原始字节恢复后 3 条全过。
- [x] 三个受影响包类型检查通过；改动文件 ESLint 与 Prettier 通过。
- [x] app、calendar、contract 构建通过；测试映射工具 158 条通过、7 条平台条件跳过。
- [x] Sumi 最终检查通过：check#r20261105113243812-134f8e，tier=delta。
- [ ] 原生窗口亮暗及窄窗验收；实际 Windows 系统通知弹窗尚未验证。

## 根因与验收记录

关闭开关不调用通知或权限 API，也不写已通知回执。运行中切换开关由 AppWorkspace 的实时状态经 PluginFeedbackLayer 和 PluginSurfaceHost 进入共用请求裁决，不重挂插件。日历独立挂载入口调用 notification.deliver；失败提示按本轮结果重新计算。系统投递成功但回执失败时，仍只重试回执。

自动化验证使用 jsdom 与受控桌面 API，不作为原生窗口或操作系统弹窗验收证据。
