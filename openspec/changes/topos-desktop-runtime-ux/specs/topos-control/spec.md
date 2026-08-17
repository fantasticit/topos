## Purpose

控制面把 `session.answer` 按存档类型分流，并把团队黑板的只读查询收进不占 agent seq 的 RPC。

## ADDED Requirements

### Requirement: session.answer 按存档类型分流

`session.answer` MUST 根据 hub 里该 id 的 `request.type` 解释参数，MUST NOT 听客户端自称的类型。id 对不上或跨会话 MUST 返回失败且 MUST NOT resolve hub。队里还有下一条 MUST 保持 `needs-input`；空了才回到 `running`。

| 存档类型   | 合法参数                                                        |
| ---------- | --------------------------------------------------------------- |
| permission | `decision`: `allowed-once` \| `rejected` \| `cancelled`         |
| input      | `outcome`: `answered` \| `cancelled`；可选 `value` / `choiceId` |

现有只传 `decision` 的 permission 调用 SHALL 继续合法。

#### Scenario: 把提问答成允许必须失败

- **GIVEN** 队头是 `input`
- **WHEN** 客户端以 `decision: allowed-once` 调用 `session.answer`
- **THEN** 调用失败，AND hub 仍挂着该 id

#### Scenario: 答完还有下一条

- **GIVEN** 同一会话 hub 里有两条 pending
- **WHEN** 成功回答队头
- **THEN** 队头出队，AND phase 仍为 `needs-input`

### Requirement: 团队黑板只读查询

控制面 SHALL 提供 `team.list` 与 `team.blackboard.read`。二者 MUST NOT 占用 agent 协议 `seq`。MUST NOT 提供写黑板的控制面方法。

#### Scenario: 列出团队名

- **WHEN** 工作区有团队目录或已装 `TOPOS_TEAM`
- **THEN** `team.list` 返回团队名（坏的也列）

#### Scenario: 按主题读结论

- **WHEN** 调用 `team.blackboard.read` 并带 `topic` / `sinceSeq`
- **THEN** 返回该范围内的 `{ seq, by, topic, content, at }`，AND 不改黑板内容
