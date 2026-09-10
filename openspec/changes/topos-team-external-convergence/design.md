# 设计：团队成员与外部 Agent 的调度合流

## 上下文

用户实测里的一句话：「单独 @ 外部 agent 可以看到明确的消息和使用轨迹，但是 team 里看不到，
这里 team 里也要统一，也要能看到，**调度方式要和 external-agent 实现一致，不要写两套逻辑**。」

### 两套此刻各是什么

|               | `@topos/plugin-external-agent`                                                   | `@topos/plugin-team`（成员）                                                           |
| ------------- | -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| 调度          | `ExternalManager.executor`（`WorkExecutor`），工作项 `assignee.kind='extension'` | `createMemberStarter`（另一个 `WorkExecutor`），`assignee.extKind='topos.team.member'` |
| 记账          | 每次派活一个 `ExternalTask`：turns、usage、logs、git diff、可取消可恢复          | 只有一句 `member.progress` 的 note + 最终 `summary`                                    |
| 展示          | 执行卡 + 执行详情弹窗（消息增量、用量、日志、文件差异）                          | 团队黑板卡上一行任务标题                                                               |
| 与 CLI 的接线 | `ProviderAdapter`（stdin 交付、分片解析、进程树）                                | **同一份**（本仓 `member-external-delegate.ts` 已经改成调它）                          |

**执行层已经统一了**（本分支第一个提交）：team 的成员不再自建 argv 与流式读者，改调
external-agent 的 provider。剩下没统一的是**任务层**——谁记账、谁展示。

### 为什么现在能合

`task-manager.ts` 早就把 external 的执行做成了**工作项执行体**：

```
public readonly executor: WorkExecutor = { start, cancel }   // assignee.kind === 'extension'
```

也就是说两者本来就是同一个机制（`@topos/plugin-work` 的 dispatch）的两个实例，
并列在同一张执行体注册表里。合流不需要新造调度，只需要让 team 的成员把**执行那一段**
交给 external 的任务，而不是自己跑一遍 provider。

## 裁决

### D1. team 的成员执行体不消失，它交出去的是「跑 CLI」这一段

保留 `topos.team.member` 这一支执行体。它继续负责四件 team 独有的事：

1. **谁领这件活**（成员名 → Agent 档案 → 授权档位）；
2. **结论上黑板**（`postToBoard`），这是团长唤醒后取结论的唯一通道；
3. **唤醒团长**（`memberAwareClaim` 的名册票据）；
4. **工作项落终态**（`ticket.settle` → 宿主的 `settleMember`）。

**不把成员项的 `assignee` 直接换成 `extension`**：那样成员项就从"某某领的活"变成"某个外部
任务的一条指令"，team 手上再没有一个可以挂黑板与名册的对象，上面四条全部落空。

### D2. 跑 CLI 那一段改成 `manager.dispatch` + `manager.wait`

`member-external-delegate.ts` 现在直接调 `ProviderAdapter.run`。改成：

```
const task = await manager.dispatch({ profile, text, project, ownerSessionId, sessionId, workspaceId }, authorize)
const settled = await manager.wait(task.id, ownerSessionId, ticket.signal)
```

换来的正是用户要的那一半：turns、usage、logs、git diff、执行卡与详情弹窗**一份都不用重写**，
它们本来就是围绕 `ExternalTask` 长的。

### D3. 授权那一格照传，不许自动放行

`AuthorizeTask` 是 external 那条路上"用户点了同意"的闸。团队派活的授权来源不同——用户
组建团队、给成员配 Agent 与档位时就已经授权过一次，而**派活的是团长（一个模型）**。

因此这一格由**宿主装配点**决定，与它给 `@` 那条路的实现同源；team 插件自己不造一个
恒真的回调。少了这条，一个模型就能让本机命令行跑任意目录，而屏幕上不会有任何一处说得出来。

### D4. 结论从 external 的消息流回收，不另开通道

`ExternalTurnSummary.text` 是**指令**不是回复；最终回复走 `ProviderEvent` → `notify`。
宿主装配时已经有 `notify` 出口（`external-agent-runtime.ts` 的 presentation），
合流时在同一处旁路收集这条 task 的文本，交回 team 用于上黑板。

**不让 team 直接订阅 provider**：那就是第二套接线，与本次要消灭的东西同形。

### D5. 中止两条路合成一条

team 的成员中止走会话级名册（`ticket.signal`）；external 的取消走 `manager.cancel`。
合流后：名册信号一到就调 `manager.cancel`，由它去掐进程树——**进程的主人只有一个**。

## 已知口子（如实记）

- 团队里并发多位成员时，每位各起一个 `ExternalTask`，容器工作项因此会多出几条。
  它们是真实存在的执行单位，但团队看板要不要展开它们，本 change 不裁。
- `member-external-delegate.ts` 在 D2 落地后只剩"档位与目录的翻译"，它是否并进
  `manager.dispatch` 的入参构造，留到实现时按行数决定。

## 补裁（实测之后）

完整取证见同目录的 `diagnosis-team-dispatch.md`。落地之后实测出两条，原裁决各差一格：

### D6. 成员任务带 `origin: 'member'`，只做收窄

D2 让成员那一段走 `manager.dispatch`，但没说这条任务在**派活方的对话面**上算什么。
默认答案是「算一条 @ 出来的外部任务」，于是两件坏事同时发生：

- 结论落进团长的收件箱，被 `deliverExternalInbox` 读空并删掉（`finish()` 里写收件箱与
  `resultReady` 之间没有任何人替成员留一份）——**确定顺序，不是竞态**；
- 团长手上的 `external_agent_cancel` 够得着它，实测两次在任务起跑 5 秒与 18 秒后
  把自己派出去的人停掉了。

因此任务上加一格 `origin`。它**只收窄不放行**：不进派活方的对话收件箱、不接受按任务标识
发起的外部 Agent 工具动作。授权、档位、指纹一格未动。

### D4 修正：结论从任务的结果 blob 取，不从收件箱取

D4 原文说「在 `notify` 那一处旁路收集」，实现落成了「`wait` 之后读收件箱」——
而收件箱属于 `@` 那条路，团长的每一步都会把它读空。改成读 `settled.result`：
那是 `finish()` 写收件箱时用的**同一份字节**，不另开流，也不再与任何人抢。

### D7. 失败说明的分工：执行方答「发生了什么·为什么」，团队答「下一步」

两边各写一遍的实测后果：一段话里「重新指派」出现三次，中间夹着一个由两处各收一次尾
拼出来的「。。」，整段还被无条件套进括号——而跑砸时它是这一轮唯一的产出。
`plugin-team/src/member-failure.ts` 是这段话唯一的拼接处。
