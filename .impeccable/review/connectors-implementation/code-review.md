# 连接器实现独立代码复审

**最终代码 disposition：APPROVE。本轮已确认的 P1/P2 实现问题全部关闭，没有仍需修改的代码发现。**

验证 disposition：宿主专项 19 条通过；连接器专项目前 10 条通过、1 条新测试超时，根因是测试夹具的第二次 readSecret 被永久阻塞，已通知作者修正。该测试修正并重跑前，不得把本报告解读为所有测试均已通过。

审查对象：`codex/connectors-spec` 当前未提交源码与未跟踪文件。复审期间作者持续修正，以下结论均在最后读取最新实现后确认；reviewer 未修改源代码。

## 发现处置

| 发现                             | Disposition | 当前证据                                                                                                                                                                                                      |
| -------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1 暂停期间消息恢复后执行        | CLOSED      | `ConnectorManager.updateNow` 暂停时关闭适配器；恢复设置 receiveAfter；engine.ingest 丢弃时间不晚于阈值的消息。微信读取 create_time_ms，企微接收时标时。覆盖原复现场景，不扩大承诺平台缺失时间字段的补发行为。 |
| P1 通知不可用阻止定时任务        | CLOSED      | registerAutomationDelivery 仅写登记，不再因发送暂停/连接删除抛错；任务提交与通知可用性分离，失效通知保留结果。                                                                                                |
| P2 企微明确失败 ACK 判 uncertain | CLOSED      | adapter.send catch 检查官方 SDK rejected frame.errcode，明确负 ACK 进入 failed，无 ACK 仍 uncertain。                                                                                                         |
| P2 外部收不到人工交互提示        | CLOSED      | 按更新的远程交互规格，needs-input 将具体问题送到原 binding，经同会话 RequestHub 作答。                                                                                                                        |
| P1 旧答复可能批准后续新问题      | CLOSED      | `InboxItem.answerRequestId` 在 ingest 时持久化，answer 按原 ID 查槽并检查 sessionId；槽失效只通知过期。                                                                                                       |
| P2 同一答复被并发 drain 消费两次 | CLOSED      | routeAnswers 在 store.update 内条件 claim pending→running；独立并发实验得到消费次数 1。                                                                                                                       |
| P2 needs-input 仍发常规心跳      | CLOSED      | sendQuestions 暂停 activeProgress，成功答复后恢复；finish 停止计时器。                                                                                                                                        |
| P2 重启/完成后补发过期进度问题   | CLOSED      | 恢复的 settled/中断分支先 cancelTransientNotices；结束取消 progress/request；waiting-user 已加入 cancelDeliveries 可取消集合。                                                                                |
| P2 取消和发送认领交错使心跳复活  | CLOSED      | sendOne 在读取凭据后以持久 pending 条件 claim sending，取消后无法再 claim；独立交错实验输出 `{sends:0,state:'cancelled'}`。                                                                                   |

## 重点核对

- 普通任务与答复用途分开，answer 不进入 runBinding；重启后中断的 answer 回 pending，过期槽不会被转成新任务。
- 权限只接受精确“同意”/“拒绝”，只映射 allowed-once，没有授予 workspace 长期权限。
- 来源白名单与稳定 binding 仍是入口条件，问题和答案都限定原会话；外部包装正文在提交前写入会话事件。
- 开始回执 ID 稳定；心跳 generation 唯一、计数递增，正文只包含存活与约略用时，不泄漏流式正文或工具参数。
- 结束清理不会篡改 accepted/uncertain 的事实；已进入在途发送的通知不能声称撤回。
- token/context 留在 secrets.json，core 凭据读取和关键写入保护仍在；本轮未发现新增泄漏凭据通路。

## 独立验证

运行宿主专项：

`PATH=/Users/zhaoxu/.nvm/versions/node/v24.20.0/bin:$PATH pnpm --filter @topos/host exec vitest run test/connectors/remote-interaction.test.ts test/connectors/wire.test.ts test/automation/dispatch.test.ts`

结果：3 文件，19 用例通过。

运行连接器专项：

`PATH=/Users/zhaoxu/.nvm/versions/node/v24.20.0/bin:$PATH pnpm --filter @topos/connectors exec vitest run test/engine.test.ts test/manager.test.ts`

当次结果：10 用例通过；新增「取消与发送认领交错时，已取消的心跳不会被改回发送中」超时。当前测试 readSecret wrapper 对 credential/context 两次读取都等待新的 release，但只释放第一次，故第二次永远等不到。该测试需仅阻塞 credential 或首次调用；此夹具问题不证伪已独立实验确认的发送 CAS，但必须修正并重跑。

补充最小实验使用 TypeScript 转译当前源码，不修改实现：并行 drain 对一个 answer 仅消费一次；在 readSecret 期间取消 pending 心跳，最终 sends=0 且保持 cancelled。结论来自当前代码、真实 SDK 契约与实际实验，不以已有测试通过代替正确性判断。
