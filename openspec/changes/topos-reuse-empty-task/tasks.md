# 任务清单

- [x] 定位普通入口无条件创建的调用链。
- [x] 实现前归档 UX 初稿、源文件和 spec（7421a00c）。
- [x] 回归测试 Red → Green：已有空会话返回新标识、连续点击创建两次分别复现。
- [x] 接入普通新建和工作区新建，使用原始会话数据避开展示占位预览。
- [x] 外部预填入口仍明确创建独立会话；独立审查发现并修正该接线回归。
- [x] 5 份相关用例共 32 条通过；类型检查、改动文件 ESLint、格式和 diff 检查通过。
- [x] 变异检验：禁用复用分支后 3 条失败、12 条通过；finally 逐字节恢复。
- [x] UX 对照：跳转已有会话、不添加列表项；没有修改布局、文案、主题与动画。机械设计检测无报告。
- [x] 应用生产构建通过（最后的外部预填回调调整之前）；最终回调调整通过类型与行为验证。
- [ ] 真实桌面程序连接真实后台的点击冒烟；当前完成的是实际 App 组件 + 模拟 HostBridge 的接线测试，不能等同于实机验收。

## 验证命令

`pnpm --filter @topos/app exec vitest run test/app/composition/workspace-commands.test.ts test/app/composition/new-task-wire.test.tsx test/integration/wire-summon-task.test.tsx test/integration/workspace-switch.test.ts test/integration/external-engine-workflow.test.tsx`

`pnpm --filter @topos/app typecheck`

`pnpm --filter @topos/app build`

对四份修改的应用源码、两份新增测试和两份测试映射执行 ESLint 与 Prettier 检查。独立复审未发现遗留可行动问题。
