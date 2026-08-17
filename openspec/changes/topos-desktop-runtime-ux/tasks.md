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

## 已知口子（两轮独立审查之后仍在）

这几条是审查提出、且**审查者本人建议单独跟进**的；没有混进那一批修复。

- **`isRecordWithId<T>` 的断言不成立**（`composition/system-config.ts`）。它只验
  `id` 是字符串就断言成 `ModelProfile` / `WorkspaceEntry`，而前者有四个必填字段、
  后者有 `name`。断言没有消除，只是从 `JSON.parse(raw) as Partial<SystemConfig>`
  挪了个位置。下游已经在逐个字段打补丁（`cli/commands/settings.ts` 的 `sharedFill`），
  `baseUrl` / `model` / `displayName` 一个都没补：一份 `{id:'p1'}` 的档案被选中时，
  `createOpenAITransport({ baseUrl: undefined })` 会以另一种形态炸，只是从启动路径
  挪到了模型路径。要么把校验做全，要么把返回类型诚实地写成 `Partial<T>[]`。
  **现在这个中间态最糟：类型说安全，运行时不安全。**
- **`sessionArtifactsOf` 的去重键太糙**（`app/session-files.ts`）。键是
  `${bytes}:${去目录去后缀的名}`，于是 `docs/notes.md` 与 `src/notes.md` 同为
  9100 字节时会被判成同一份，另一份在转录与 @ 提及清单里**彻底消失**。
  去重的动机是真的（同一内容走 `artifact_publish` 与目录收录两条路），
  但判据该是内容哈希或 blob id。
- **工作区里的旧技能会盖住新装的**。安装落点改到用户级之后，
  `skill add <名> --force` 对早先装进 `<ws>/skills` 的同名技能是**静默无效**的：
  命令打印成功，而叠加顺序（工作区 > 用户级）让 `Skill` 加载到的仍是旧那份。
  至少该在 stderr 说一句"工作区里还有一份同名的，它会盖住这一份"。
- **转录每帧全表过滤**（`app/AppTranscript.tsx`）。`surfaceRows(全部 rows)` 之后
  再取尾窗，把 O(窗口) 变成了 O(整份转录)，而它落在 delta 热路径上（每秒几十帧）。
  几千行的会话下可感知。该在 `TranscriptState` 里维护已过滤视图，或反向扫描
  凑够 N 行就停。
- **`wait_for_exit` 不取走 Child 这条性质没有用例**（`desktop/src-tauri/src/lib.rs`）。
  它需要一个 `AppHandle`，单测造不出来。关停协议本身（`stop_child`）已经有两条
  真起子进程的用例，缺的是"它在真实装配下拿得到 Child"这一环。
- **core 子代理测试线偶发两条红**（`subagent-driver` / `subagent-frame-firewall`）。
  一次独立审查在全量并行 + 并发 `tsc` 下撞到过；本地 5 轮同样条件 + 隔离下 20 次
  重复**都没能复现**，根因未定，因此没有"修"它。已处理的是两处能独立验证的
  结构性弱点：硬编码 1.5 秒轮询预算（到点会伪装成"内容为空"）、被中断时
  `reason` 可能整个缺席。
