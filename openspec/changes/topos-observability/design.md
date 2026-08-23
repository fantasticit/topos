# 设计

只记**需要论证的那几条**。形状与影响面在 `proposal.md`，逐条清单在 `tasks.md`。

## D0 · 现在到底有什么（这是全部设计的地基）

在动手之前逐条查过，实测样本是用户真实的会话日志
（`~/.topos/users/local/workspaces/测试/sessions/*/events-*.jsonl`）。会话日志里实际出现的
事件只有七类：`system.prompt` / `run.model` / `session.notice` / `memory.injected` /
`user.message` / `assistant.message` / `tool.result`。

| 要统计的                     | 现在能不能从日志重建 | 依据                                                                        |
| ---------------------------- | -------------------- | --------------------------------------------------------------------------- |
| 会话数、轮次数、消息数       | ✅                   | 会话目录 + `topos.turn.started/ended` + 消息事件                            |
| 活动日历、连续天数、最长时长 | ✅                   | **只有轮次留痕带 `at`**（`SessionEventBase.at` 是可选的，消息事件实测没落） |
| 工具使用排行                 | ✅                   | `assistant.message.toolCalls[].name`                                        |
| 技能：已探索数 / 调用总数    | ✅                   | `Skill` 调用的入参                                                          |
| 模型分布                     | ✅                   | `run.model`                                                                 |
| 子代理次数                   | ✅                   | `subagent.report`                                                           |
| **token 消耗**               | ❌                   | 只在 `run.finished` 这条 agent 事件里，不落盘                               |
| **专家名**                   | ❌                   | 只在 `subagent.started` / `member.started` 的 agent 事件里                  |
| **失败原因**                 | ❌                   | 结构化字段在 `run.finished`；落盘的 notice 只有 `message` 这句人话          |

**这张表是三处协议改动的全部理由。** 能算的一律不新增落盘——多记一份就是第二份真相，
而两份真相迟早对不上且没有任何东西会报错（本仓到处写着这一条）。

## D1 · `run.settled` 一条事件，不是 `run.usage` 加别的

第一版方案是加一条 `run.usage` 只管 token，失败归因另想办法。查完 D0 那张表之后
它站不住了：**token 与失败原因缺的是同一样东西**——`run.finished` 那条 agent 事件里
`status` / `usage` / `error` / `interruptedBy` 全是结构化的，只是没落盘。

拆成两条事件的代价不是多写一行，是**两条事件的时序与配对成为新的不变式**：一次运行
只落了 usage 没落 status，或者反过来，都得有人定义那意味着什么。合成一条就没有这个问题。

```ts
export interface RunSettledEvent extends SessionEventBase {
  readonly type: 'run.settled';
  /** 与 `run.model` 同一个值。一头记用了谁，一头记怎么收的场。 */
  readonly runId: string;
  readonly status: RunStatus;
  readonly usage: Usage;
  /** 发起过几次模型请求。 */
  readonly steps: number;
  /** 错误码，**不是文案**。归因据它分流。 */
  readonly errorCode?: string;
  /** 谁掐的。仅 `status === 'interrupted'` 时有意义，与 `run.finished` 同源。 */
  readonly interruptedBy?: string;
}
```

**失败的运行也要记。** 它一样烧了 token，不记等于账目对不上；而且失败那次的 usage
恰恰是排障最需要的（撞上上下文上限、模型反复重试，都体现在这个数字上）。

## D2 · 为什么不借 `session.notice`

`TURN_NOTICE_CODES` 立过一条相反的裁决，原话是「借 `session.notice` 承载而非新增一种
会话事件类型：新增类型要动 `src/session/`，而模型可见性、投影规则、不变量全挂在那套
类型上——为了记一条'这一轮开始了'去动它，代价与风险都不成比例」。

**这条裁决没被推翻，它讲的是另一类东西。** 它的对象是*过程痕迹*；`run.settled` 是
_一次运行的固有事实_，与 `run.model` 同类——而 `run.model` 当初正是新增了一种会话
事件类型，理由是「重放时'当时用的是哪个模型'答不出来」。同一句话原样适用于
「重放时'那次花了多少、为什么停'答不出来」。

技术上还有一条更硬的：**notice 放不下结构化数字**。它的字段是 `level / message / code`。
要塞六个 token 数，只有两条路——

- 塞进 `message` 让消费者解析文案。那正是那条裁决自己明令避免的（「不必匹配文案」）。
- 给 notice 加一个万能 `data?: Record<string, unknown>`。**这才是真正代价不成比例的
  改动**：它会让 notice 变成什么都能塞的口袋，此后任何人想记点什么都往里塞，而
  「这个字段里会有什么」永远答不上来——一个说不清内容的字段等于没有 schema。

风险也比当年评估的低得多：记账事件由 `isModelVisible` 的**登记表**自动排除
（`MODEL_VISIBLE` 是个 `Record<ModelVisibleEventType, true>`，漏登记编译就红），
新增记账事件时那张表一行都不用改，投影规则自动不受影响。

## D3 · 轮次归属靠位置推断，且这是一条要钉住的不变式

轮次留痕（`topos.turn.*`）的字段是 `level / message / code / at`，**不带 `runId`**。
所以 `inspectRun(records, runId)` 只能这样界定范围：

> 带该 `runId` 的 `run.model` 之后、带同一 `runId` 的 `run.settled` 之前的所有事件，
> 属于这次运行。

这条成立的前提是**同一会话同时至多一次运行**。今天成立（宿主有 `runBudget`，会话表有
相位，`session.submit` 撞上 running 会被拒），但它是个**没有被任何东西钉住的隐含前提**
——哪天为了并发放开它，inspect 会开始把两次运行的工具调用混在一起，而且不会报错，
只是数字变得莫名其妙。

因此本 change 要补一条**明写这条不变式的用例**：构造一份交错的日志（两个 `run.model`
没有配对的 `run.settled` 就又来一个），断言 `inspectRun` 的行为是**明确的**——
要么拒绝，要么只取最近一段并把这件事报出来。不许它默默给一个混起来的数字。

给留痕加 `runId` 是另一条路，代价是每条 notice 多一个字段、且要动 `loop/turn.ts` 的
留痕构造。**不走**：位置推断在不变式成立时是精确的，而不变式本来就该被钉住。

## D4 · token 必须递归汇总子会话，且两个数字都要给

子代理与团队成员各有自己的会话日志和自己的运行
（`composition/subagent.ts` 的 `--sub-`、`composition/member.ts` 的 `--member-`）。
只报父运行的 usage，界面上那个数字**就是在骗人**——派了三个专家出去的那一轮，
大头全在子会话里。

父子关系从会话标识就能推，两个记号是现成的且**刻意分开**的（`member.ts` 的注释：
「两者的日志住在同一个 `<ws>/sessions/` 目录里，而任何一处'把这个目录列出来'的地方
都要分得清它们不是用户开的对话」）。

界面上**两个数字都给**：`自己烧的` 与 `含派出去的`。只给后者的话，"这一轮我自己
其实没干什么，全是子代理在跑"这个真实且重要的判断就做不出来了。

## D5 · doctor 独立成包，且切成两个子路径

`topos doctor` 的探测本身很扎实（三项都真的去问，不靠推断），问题只在于它住在
`topos-cli` 里，桌面一行也用不上。它自己的注释已经把风险写死：「**同一份探测，
两个消费者**——自检说 partial 而归档说 full 是最能误导人的那种不一致，而两处
各写一遍探测正是它的来路」。

**app 跑在 webview 里，没有 `spawn`、没有文件系统，探测不了任何东西。** 所以包必须
切成两半，照 core 已有的子路径惯例（`@topos/core/deploy`、`/protocol`、`/skills`）：

```
@topos/doctor        类型 + 纯函数：facts → 人话、失败归因、措辞。零 Node 依赖
@topos/doctor/node   真探测：发请求、confine、列技能目录。只有 cli / host 引
```

依赖方向 `core ← doctor ← {cli, host, app}`，无环。

**设置解析不进这个包。** 命令行的配置来自环境变量 + 配置文件（`loadSettings`），
桌面的来自 `config.json` 里的模型档案（`readModelDoc`）——两边不可能共用，也不需要
共用。共用的是**探测**，而探测函数只接受已解析好的输入。这不是新发明的接缝：
`collectSandboxFacts(env, homedir)` 已经是导出的纯探测，`EndpointProbe` 已经是可注入的，
等于顺着它自己的形状往下切。

分成两半还有一个不那么显然的好处：「partial 低于要求要不要报警」这类**判断**落在纯函数
那一半，命令行与桌面共用同一个结论，只是一个渲染成文本行、一个渲染成界面。判断各写
一份正是 `sandboxRemedyOf` 那条注释警告过的分叉。

## D6 · 折叠在 core，措辞在 doctor

切分不是按「统计 / 诊断」，是按**事实与判断**：

- `core` 回答「日志里发生过什么」——`foldStats` / `inspectRun`，纯折叠，零部署知识
- `doctor` 回答「这台机器行不行、下一步该干什么」——探测与措辞，全是部署知识

先例是现成的：命令能力的**判定**在 core（`node/command-capability.ts` 的
`commandCapabilityOf`），**措辞**在宿主（`topos-host/src/sandbox-remedy.ts`），
后者的注释写着「判定在这里，措辞在宿主……判定各写一份的下场是同一台机器上两个
客户端给出不同结论，而那种分叉不会有人发现」。

折叠必须是**纯函数**，签名只吃 `readonly StoredRecord<SessionEvent>[]`，不碰 IO。
理由是本仓反复吃过的那个亏：聚合逻辑一旦和文件遍历长在一起，「连续天数怎么算」这种
真正有内容的判断就只能靠造一棵临时目录树来测，而那种用例**在算错的时候照样绿**。
纯函数版本可以直接喂事件数组断言数字，变异检验才杀得死。

`mergeStats(a, b)` 要**可结合**（结合律要有用例）：跨工作区折叠是 `reduce`，
不可结合的合并函数会让"先合 A B 再合 C"与"先合 B C 再合 A"给出不同总数。

## D7 · 先全扫，但要有一条规模用例

当前规模：用户 16 个会话，日志合计约 200KB，全扫是毫秒级。不建缓存
（YAGNI，且缓存是第二份真相，要处理失效）。

但"现在够快"不能靠感觉留着。补一条**规模用例**：造出量级明显更大的日志
（几百个会话），断言折叠在一个明确的预算内完成。它的价值不在于那个具体数字，
而在于**量级变化时会红**——等用户点开页面转圈才发现，那时已经晚了。

`stats.overview` 跨全部工作区，沿用 `searchAllArtifacts` 已有的那条跨工作区先例。

## D8 · 起算日必须显示

`run.settled` 落地之前的所有运行，token 与失败码**永久缺失**——数据当时就没留下，
没有任何办法反推。

因此个人资料页上 token 那一栏**必须显式标出起算日**。一个只说"累计 N"而不说
"从某日起算"的页面比不显示更糟：它让人以为自己看到了全貌，而基于半份数据做出的
判断（"我这个月用得比上个月少"）是错的。

起算日怎么来：取该用户全部日志里**最早的一条 `run.settled`** 的 `at`。没有任何
`run.settled` 时那一栏整个不显示，而不是显示 0——0 是个断言，"没有数据"不是。

## 已知口子

- **历史数据补不回来**（D8）。这是数据本身的缺失，不是实现问题。
- **`inspectRun` 的并发前提**（D3）依赖「同一会话至多一次运行」。本 change 用用例把
  这条不变式写下来，但**并没有在运行时强制它**——真放开并发时，红的会是那条用例，
  这正是它存在的意义。
- **成员的 token 归属**：成员结论走黑板、有自己的会话日志，因此 token 能按 D4 汇总；
  但**专家名**在成员那一侧不落盘（只在 `member.started` 这条 agent 事件里）。
  本 change 从 `TEAM.md` 反查成员名 → 专家，而不为它再改一处协议。代价是团队配置
  改过之后，历史记录里的专家归属会跟着新配置走——这与"专家名是不透明标签"的既有
  处置一致（`protocol/subagent.ts`：「专家名至多决定一个标签」）。
