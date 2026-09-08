# 验证记录

设计先行提交 `b1bc9641`，之后才修改界面代码。界面沿用现有 Ant Design 主题。

- 外链回归先红：原授权链接未调用桌面命令；修复后成功与失败重试路径通过。
- 审批浏览器回归先红：430px 下左边界为 11，内容列从 24 开始；修复后边界与折叠态上下留白检查通过。
- 目标行为测试 26 条通过；授权与文件筛选恢复验证 8 条通过。
- 浏览器 6 条通过，覆盖授权和成功弹窗视口约束、删除取消/确认、待审批长命令/提交/展开历史边界，以及原有提问与审批操作。
- 变异检验：将外链命令改成无效标识，授权测试 1 条失败，其余 4 条通过；finally 逐字节恢复后通过。
- app 类型、lint 通过；工具门禁规划 111 条通过；Impeccable 检测为空列表。

截图使用实际 React 组件与示例数据，不进行真实外部授权、删除真实连接或发送消息。授权成功/失败通过模拟 Tauri invoke 接口检验；没有构建或运行新的安装包，不能据此声称已经验收打包后的系统浏览器。

![授权布局](assets/implemented-auth-light-1200.png)
![成功状态](assets/implemented-ready-light-1200.png)
![窄窗口暗色](assets/implemented-auth-dark-430.png)
![删除确认](assets/implemented-manage-light-900.png)
![真实转录审批](assets/implemented-transcript-light-430.png)

本机日志：`/tmp/topos-desktop-ux-final-tests.log`、`/tmp/topos-desktop-ux-final-browser.log`、`/tmp/topos-desktop-ux-recovery.log`、`/tmp/topos-desktop-ux-mutation.log`。推送门禁结果随后补充。
