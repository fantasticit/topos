# 任务

- [x] 根因调查：导航和主体错误地将智能体页全部归属 team；运行时配置槽位未受 external-agent 开关控制。
- [x] UX-01 初稿图片、可编辑源、设计与规格归档；独立设计提交 `dda42528`。
- [x] 行为测试：导航组合、运行中切换、外部候选端口、宿主直接指令拒绝。
- [x] 实现页面入口、页签及配置槽位的能力门禁。
- [x] Red → Green → Refactor → Wire；三处变异各使一条对应测试变红，还原后相关用例通过。
- [x] 实现对照：浏览器预览检查亮色仅 team、暗色仅 external-agent、520px 窄窗口仅 external-agent；页签数量和操作按钮符合 UX-01。预览使用示例内容，真实目录仍由宿主槽位提供。
- [x] 最终验证：app 相关用例 11 条、team 页面用例 66 条、host 能力用例 8 条通过；app、team、host 类型检查通过，改动文件 ESLint 通过，`impeccable detect` 无发现。现有 Ant Design 弃用提示未影响用例结果。
