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

## 2026-09-21 独立检视后的修复

- [x] Red：远程转录已存在时仍返回旧会话；后台核对拒绝时仍返回旧会话；新 RPC 初始返回 UNKNOWN_METHOD。
- [x] 前端使用用户转录事实排除候选，其余候选要求后台明确确认空会话，查询期同样合并在途请求。
- [x] 后台读取实际日志及内存运行状态；不存在、不可读、已使用、忙碌、归档均不复用。新建会话尚无日志但内存记录有效是允许的正常状态。
- [x] 复用前同步后台工作区，保留专用入口独立创建。
- [x] v2 初稿与 spec 在实现前提交；修正“跨会话草稿恢复”的超额承诺，仅承诺当前空会话重复点击保留输入。
- [x] 本轮专项：app 三份 / 36 条通过；host 两份 / 13 条通过；两包类型检查与改动文件 ESLint 通过。
- [x] 本轮变异检验：禁用后台 user.message 判定后 2 条失败、6 条通过；finally 逐字节恢复。
- [ ] 最终独立复审与完整推送门禁。

真实后台日志用例使用 ToposHost + dispatchControl + 临时真实存储，并验证写入用户消息前后的返回变化；不是固定 RPC 回包。仍未进行桌面实机与后台联合点击冒烟，不将组件测试等同于该验收。
