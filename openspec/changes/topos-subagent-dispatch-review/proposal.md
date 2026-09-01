# 派子代理之前那一次确认：评审后的收口

## 背景

`feat(subagent): 派子代理之前先问用户一句`（`1bf155f`）让 `subagent_start` 在建容器项、
起子代理之前经 `ask` 通道问用户一句，展示专家名与任务说明全文。两个组合根都接上了，
插件包、桌面宿主与命令行三侧各有用例。

那一版之后做了一次独立评审，回报九条。**本 change 记的是其中四条必修、三处不实注释，
以及两条只记不修的口子。**

## 这一轮改的四条

1. **S1（高）桌面端「回车 = 同意」。** 确认卡的选项写成 `[开始执行, 暂不执行]`，而桌面那张
   选择卡（`topos-app` 的 `ComposerChoiceCard`）高亮项初值就是 `choices[0]`、卡片一出现即
   抢焦点、空草稿回车直接提交高亮项——**用户随手一个回车就把子代理派出去了**。同一个回车
   在命令行上（空输入、无 `choiceId`）判的却是拒绝：一道闸在两个宿主上语义相反，而相反的
   那一边是危险的那一边。裁决：**不同意排 `choices[0]`**，与本仓既有的「一个歧义的点头比
   明确的拒绝危险得多」同向。（`ComposerAnswer` 对 `permission` 请求 `preventDefault` 掉
   Enter，守的是同一件事。）

2. **S2（高）桌面无人值守会永久卡死，并占死一格并发预算。** 定时任务触发走同一条
   `host.submit`、同一个 `ask`，而那条会话**没有任何客户端在看**：产不出 `unavailable`
   （`pending-request.ts` 只对 `$unknown` 请求回它）、没人 `answer`，而 `dropSession` 与
   `runBudget.release()` 都在运行收尾的 `finally` 里——运行正卡在这一步。四条这样的任务
   之后整个桌面宿主不再接新运行。裁决：`run-driver.ts` 以 `submit.preapproval !== undefined`
   为「无人值守」判据，那一档的应答方**恒回 `unavailable`**，落到既有分支上，与命令行
   非交互模式一字不差。

3. **S3（中）确认卡把最有判断价值的三样丢在手边。** `await options.resolveExpert(expert)` 的
   返回值被整个丢弃，而 `ResolvedExpert` 带着 `description` 与 `mode`。用户被问「要不要派」，
   屏幕上却只有一个内部标识。裁决：带进确认正文，**零额外 IO**（同一个按名缓存的解析器）；
   档位翻成那张唯一档位表上的词，`toolNames` 不摆（一串内部标识）。

4. **S5（中低）「问排在所有入参校验之后」只被验到一半。** `dispatchRefusal` 排在
   `retryProblem` 之后是对的，但没有任何用例钉住这一段——把它提到前面，整套用例照绿。

## 不改行为、只改注释的三处

- `tools.ts` 的 `SUBAGENT_DISPATCH_CHOICES`：「宿主界面……得按同一个 id 认人」与事实不符，
  界面是把请求里的 id 原样回递的，产线代码零引用。
- `suite.ts` 递 `signal` 那段：称「不递的话用户按停之后那道题还挂在界面上」——**两个组合根
  的应答方都只接 `request` 一个形参、丢掉了 `context.signal`**，桌面靠 `dropSession` 兑现中止。
- `reasonOfAnswer` 只看 `choiceId`，而 `InputResponder` 返回类型里还有 `choiceIds`。当前请求
  不带 `multiple`，两端都产不出那个形状——**顺手守住了**（多认一个字段一行，漏掉的现象是
  模型读到一串按钮名）。

## 只记不修的两条

见 `tasks.md` 的「已知口子」。
