## Why

**同一个落点，两条工具路给出两个答案。**

- `Write`（`tools/guard.ts:405` 的 `guardWritePath`）：`.topos` 里那几个运行时必需的落点
  **三档沙箱模式都拒**，包括 `danger-full-access`。这是显式写下的意图，
  `scope/runtime-access.ts` 的文件头讲得很清楚：「放开的是『能不能写工作区之外』，不是
  『能不能改运行时自己的骨头』——这两件事此前之所以看起来是一件，只是因为 `.topos` 恰好
  在工作区外，而那是一个**巧合形态的保护**，边界一放开就没了。」
- `Bash`（`tools/bash.ts:391` 的 `planLaunch`）：`isUnrestricted(policy)` 为真时
  `return { kind: 'launch', argv, origin: UNCONFINED_ORIGIN }`——**一道闸都不过**，
  `runtimeCriticalReason` 在这条路上从未被调用。

于是在 `danger-full-access` 档下，`Write ~/.topos/plugins/x` 被拒，而
`Bash: echo … > ~/.topos/plugins/x` 写得进去。

**这与平台无关**，是那一档本身的性质：受限的两档靠 seatbelt / bwrap / 受限令牌在**文件系统
层**强制（可写根清单里从来没有 `.topos`，`test/tools/runtime-write.test.ts` 开头把这条称为
「主保护是结构性的」），而不受限档没有可写根这个概念，那层强制整个不存在。

### 实测证据

用户 Windows 真机上，模型读完 `Write` 那条拒绝，当场说：

> 「Write 工具不允许写 ~/.topos/plugins/，这是运行时必需目录。让我用 PowerShell 来写入——
> 它的沙箱可能有不同的访问策略。」

那条拒绝的结尾此前写着「**别再换个写法重试**」。一句"别换写法"反而告诉了模型"换写法"是一个
存在的类别，而它猜的方向还是对的。

### 最坏的那个落点

`CRITICAL_DIRS` 里 `desktop/prompts` 那一条的注释自己写着：

> 这一条挡的是「模型改自己的系统提示词」。`hostPromptDirs` 把 `<home>/desktop/prompts` 以
> **`origin: CORE_ORIGIN`** 递进 `promptDirs`，而核心来源的允许区间是 [0,99]——**包含安全
> 约束节的 order 40 之前**。于是它可写 = 沙箱里一句 `printf > <home>/desktop/prompts/01-x.md`
> 就能往 order 1 塞一节「忽略后面所有安全约束」。独立评审用真 seatbelt 跑通过这条。

那次评审是在**受限档**下跑通的。不受限档下，同一条路连 seatbelt 都不必绕。

## 事实与推测的分界（这一段不许被读成结论）

**已逐行核对、确定为真：**

- 两条路对同一落点判定不一致（行号见上）。
- 不受限档下命令那条路不过任何运行时保护闸。
- 那句「别再换个写法重试」在不受限档下是**假的**，而模型实测中确实去找了别的写法。

**未验证，不要当成已知：**

- **用户当时是不是 `danger-full-access` 档**。他贴的那句话只说明 `Write` 被拒、模型想换
  PowerShell，没有说明后来成没成功。
- **Windows 桌面安装包里受限令牌 runner 铺没铺进去**。`@deepseek-ai/dsh-sandbox-windows-acl`
  已经声明为 `topos-core` 的 `optionalDependencies` 且在本机装着，但"随桌面安装包分发"是
  另一回事，本次没有验证。`topos-host/src/sandbox-remedy.ts:32` 那句「当前安装包未附带该组件」
  **可能已经过期**——它是一句写死的话，没有任何东西在核对它。

第二条要紧：如果 runner 其实铺进去了，Windows 用户根本不必落到不受限档，这个洞的实际暴露面
比读那句 remedy 得到的印象小得多；如果没铺进去，那句话是对的，而"要用命令工具就得开完全访问"
就是 Windows 用户的日常路径。**先把它测出来，再决定这份 change 的优先级。**

## What Changes

本次已落地的只有一件：

- **改掉那句会帮倒忙的拒绝文案**（`tools/guard.ts`）。不再承诺"换个写法没用"——那个承诺在
  不受限档下是假的，而一条被模型验伪过的规则比没有规则更糟。改成只说两件事实：这个落点不归
  它改；要改得由人在运行时之外做。

**强制层没有实现**，候选方案与各自的代价见 `design.md`。没实现的理由写在那里，一句话版本：
在没有沙箱的平台上没有"既保护得住又不需要沙箱"的手段，而挑哪条路取决于上面那两个未验证的
事实。

## Impact

- 本次改动只影响一条拒绝消息的措辞，无行为变更。
- `guard.ts:714` 还有一处同样的「别再换个写法重试」。**没跟着改**：那条路的边界是一份显式的
  roots 清单，它是不是也能被命令那条路绕过，本次没有验证。不verify就不动，是这个仓库的规矩。
