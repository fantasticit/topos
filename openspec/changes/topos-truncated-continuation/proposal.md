## Why

**一次运行撞上模型的单次输出上限，就整个停在半截，而且没有任何一处会去接它。**

用户在 Windows 上派了一个三人团队做调研，两位成员的工作项终态是 `failed`，黑板上各自躺着
一份被截断的产出。他给的原话是「产出内容在 P2 能力列表 CA-09 之后被截断，未覆盖完整
P2 列表」「成员运行时上下文窗口耗尽，输出被截断」。

根因链是完整的、每一环都在代码里读得到：

1. `model/result.ts:196` —— `stopReason === 'max_output_tokens'` 判为 `truncated`。那一行的
   注释写着「不是完成（答案只有半截），也不是出错（**这一次本可以续写**）」。
2. `loop/run.ts:71` 的 `runTurns` —— 循环靠"还有没有新输入"（`claim()`）决定要不要再开一轮。
   截断时没有工具调用、也没有新输入，于是**当场退出**。全仓没有任何一处实现那句"本可以续写"。
3. `loop/run.ts:137` 的 `STATUS_NOTICES.truncated` —— 对用户说「可以让它从断点继续输出，
   不必重新开始」。这句话是对的，但它是一条 `notice`，**没有任何消费者会照做**。
4. `@topos/plugin-team` 的 `member.ts:456` —— `statusOf(result.status === 'ok', ...)`，
   `truncated` 不等于 `ok`，于是成员工作项落 `failed`。

也就是说：运行时**知道**这次可以续写、**说**了可以续写，然后**停了**。

## What Changes

- **`truncated` 时自动续写**：还有轮次预算就再开一轮，直到模型自己收尾（`end_turn`）或撞上
  预算。续写不注入任何伪造的输入——见 design D1。
- **`lastAssistantText` 跟着改**：续写会产生第二条 `assistant.message`，而
  `composition/conclusion.ts:12` 只取最后一段。**这两件事必须同一次落地**，理由见 design D2：
  只做前者会让子代理与团队成员的产出丢掉前半截，比现在更糟。
- **续写次数有独立上限**：与轮次预算分开计，理由见 design D3。

## Capabilities

### Modified Capabilities

- `topos-agent-loop`：`runTurns` 的退出条件新增一条续写分支；`RunStatus` 的取值与语义**不变**
  （续写成功后这次运行的终态是 `ok`，续写仍未写完才是 `truncated`）。
- `topos-core-foundation`：`lastAssistantText` 的语义从"最后一段"改为"最后一段连续的助手文本"。

## Impact

- **成本**：一次撞上限的运行会多发至少一次模型请求。这是刻意的——它换回的是一份完整的产出，
  而现在那次运行的钱已经花了、结果却不能用。
- **端点兼容性**：续写依赖"请求的最后一条是 assistant 消息"这一形态（design D1）。这是本
  change 唯一一处需要逐个端点验证的地方，验收标准写在 tasks.md。
- **不改协议**：不新增事件类型、不抬次版本。

## Status

**调查已完成，实现未开始。** 本 change 是那次调查的结论与设计裁决；四条根因均已在代码中
逐行核对过（行号见上）。是否实现、何时实现由项目决定。
