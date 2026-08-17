## 1. request-hub

- [x] 1.1 Red：同一张槽能挂 permission 与 input；键是请求帧 id
- [x] 1.2 Green：实现 `request-hub.ts`；退役 `approval-hub.ts`
- [x] 1.3 host 会话表的审批槽换成 request 槽

## 2. 提问通道与 session.answer

- [x] 2.1 Red：桌面路径注入 `ask` 之后 `ask_user` 发出 input 帧
- [x] 2.2 Red：`session.answer` 把 input 答成 `allowed-once` 失败，hub 不动
- [x] 2.3 Green：按存档类型分流；现有只传 `decision` 的 permission 调用仍合法
- [x] 2.4 超时不得写成用户 `rejected`

## 3. app 队列

- [x] 3.1 Red：`pendingRequests` 非空时不能 `session.submit`
- [x] 3.2 Green：`pendingApprovalIds` 换成 `{ id, request }[]`；composer 只绑当前会话队头
- [x] 3.3 attach / 重放只把 hub 还活着的 id 入队

## 4. 转录 request 行

- [x] 4.1 Red：permission 与 input 分流，不再一律 `approval`
- [x] 4.2 Green：`kind: 'request'`；有 `callId` 挂工具行下
- [x] 4.3 变异：把 `input` 再画成 `approval` 必须红

## 5. 动作离开转录

- [x] 5.1 Red：转录卡片上不能提交
- [x] 5.2 Green：只读 `RequestCard`；删除挂在整列底下的 `ApprovalCard`

## 6. composer 应答面

- [x] 6.1 Red：审批回车不提交；kernel 没有允许控件
- [x] 6.2 Red：选择题提交带 `choiceId`
- [x] 6.3 Green：`ComposerAnswer`；有队头卸掉编辑器 / 斜杠 / @ / Plus
- [x] 6.4 `session.answer` 成功后队头出队，hub resolve 一次

## 7. 过程卡片

- [x] 7.1 Red：`work.focus` 标在 task 上，不另造工作流行
- [x] 7.2 Red：subagent 三帧一张卡；`interrupted` 与 `failed` 分值
- [x] 7.3 Green：按 kind 分卡片；退役共用 `ProcessLine`

## 8. 流程与团队页

- [x] 8.1 Red：流程坏模板能打开编辑
- [x] 8.2 Green：连接器流程栏接 `AssetEditor`；删空壳 `WorkflowsPane`
- [x] 8.3 Red：黑板只读；按主题过滤；无团队则无页签
- [x] 8.4 Green：`team.list` / `team.blackboard.read` + 连接器团队页签

## 9. 层边界

- [x] 9.1 app / host 不得 import `@topos/cli`
- [x] 9.2 测行为不测文案 / CSS 颜色
