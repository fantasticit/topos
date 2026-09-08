# 验证记录

最终交付：PR #96（https://github.com/fantasticit/topos/pull/96）。S2 完整推送门禁退出码 0：应用 2665 条、宿主 1461 条、浏览器 21 条、桌面 JavaScript 117 条及其余 Rust/审计通过。独立复审通过代码提交 af1c936ed810b406d24a202ddefe55a99d1c3af3。未合并、未生成新安装包；下文保留既有队列竞态的复现记录。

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

本机日志：`/tmp/topos-desktop-ux-final-tests.log`、`/tmp/topos-desktop-ux-final-browser.log`、`/tmp/topos-desktop-ux-recovery.log`、`/tmp/topos-desktop-ux-mutation.log`。S1 推送门禁通过：app 2663 条、浏览器 20 条，另有专项 198 条及审计 31 条通过；PR #96 已创建。

## S2 补充修复

设计提交 `0cd9d85c` 先于实现。回到真实 AppComposer 的唯一作答表单，转录记录可展开；宿主外部应答广播真实未决名单，live-state 同步移除。若先展开记录再外部回答，记录也会收起。连接器与 MCP 标签页移除重复大标题。

- Red：输入区唯一作答断言 1 红、宿主回答广播断言 1 红。
- Green：应用请求与状态专项 30 条、宿主应答与通道专项 20 条、浏览器 7 条通过。
- 变异：禁用广播后宿主回归 1 红，逐字节恢复后 20 条通过。
- 宿主类型检查首次缺少依赖包声明，完成依赖构建后通过。
- 独立审查发现「先展开再回答未收起」，修复后补用例通过。
- 本轮模拟外部回答，不连接真实微信账号，不生成安装包。

![输入区提问](assets/implemented-s2-question-light.png)
![窄窗口审批](assets/implemented-s2-approval-dark.png)
![窄窗口多选](assets/implemented-s2-multiple-light.png)

S2 首次全量推送：宿主 1461 条通过；应用两条旧集成断言要求转录表单与跳转按钮，按新位置更新为输入区唯一表单，答案记录和提交行为断言保留。

### 门禁中发现的既有队列竞态

第二轮完整推送中，queued-drain.test.ts 并发哨兵观测到峰值 2（配置上限 1），宿主其余 1460 条通过。此前同一测试曾通过。

定位：dispatchInput 检查预算之后，withSandboxAudit 会等待审计写入，破坏 run-queue.ts 注释要求的同步区间。临时换回 origin/main 的 host.ts，并用受控审计屏障让两轮走过检查后同时放行，复现相同并发超限。实验文件均已逐字节恢复。普通基线独立复跑 5 次通过，因此单次绿色不足以排除时序缺口。

诊断日志：/tmp/topos-s2-queue-baseline-controlled.log。本 PR 未修改队列调度，也未放宽断言；最后一次完整门禁仍保留该用例。最终绿色不表示这条既有竞态已经修复。
