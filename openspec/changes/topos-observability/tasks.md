> 前置事实（细化时对照代码复核过，实测样本是用户真实日志）：
>
> - 会话日志里实际只出现七类事件：`system.prompt` / `run.model` / `session.notice` / `memory.injected` / `user.message` / `assistant.message` / `tool.result`。
> - `Usage` 只在 `run.finished` 这条 **agent 事件**里（`protocol/events.ts:117`），不落盘；`topos-host` 全仓只有 `usageScope` 这个配置项碰 usage。
> - 轮次留痕借 `session.notice` 承载，字段只有 `level / message / code / at`（`loop/types.ts:84`）——**失败原因被拍平进 `message`**，且**不带 `runId`**。
> - `expert` 只在 `subagent.started` / `member.started` 的 agent 事件里；落盘的 `subagent.report` 没有它。
> - `MODEL_VISIBLE` 是 `Record<ModelVisibleEventType, true>`（`session/types.ts:278`），漏登记编译即红；**记账事件不进这张表**，新增时投影规则自动不受影响。
> - `topos doctor` 三项探测住在 `topos-cli/src/commands/doctor.ts`，桌面一行用不上。`collectSandboxFacts(env, homedir)` 已经是导出的纯探测，`EndpointProbe` 已经是可注入的——**顺着它自己的接缝切**。
> - app 跑在 webview 里，没有 `spawn`、没有文件系统，**探测不了任何东西**。
> - 协议次版本现在是 13（`protocol/version.ts:164`）。

## 第一刀 · 让事实落盘

### 1. 协议三处改动

- [x] 1.1 Red：`run.settled` 事件能写能读，且 `isModelVisible` 判它为 **false**——模型永远看不到自己烧了多少
- [x] 1.2 Red：`MODEL_VISIBLE` 登记表**一行都没改**（结构审计。这是 D2 论证的关键前提，改了说明设计判断错了）。断言的是**整个集合恰好还是那八种**而不只是"不含 run.settled"——后者在有人往表里多塞一个类型时照样绿，而那正是这条论证垮掉的方式。变异检验：把 `run.settled` 塞进登记表 → 红 2 条
- [x] 1.3 Red：`subagent.report` 带 `expert` 时读得回来，缺省时不炸（老日志里没有这个字段）
- [x] 1.4 Red：`tool.result` 带 `code` 时读得回来，缺省时不炸
- [x] 1.5 Green：三处类型 + `BookkeepingEvent` 联合加 `RunSettledEvent`
- [x] 1.6 Green：`PROTOCOL_MINOR_VERSION` 13 → 14，并在 `version.ts` 的变更表里写清这一版加了什么
- [x] 1.7 **`topos report` 的脱敏表要跟着登记**（`topos-cli/src/report/redact.ts`）。这张表是 `Record<SessionEventType, FieldMap>`，少一个键就编译失败——**设计如此**，因为未登记的事件在运行时是「整条静默丢弃」。没当场红只是因为 cli 的 tsc 解析 `@topos/core` 走的是过期 `dist`。已补 `run.settled` 与两个新字段

### 2. 落盘接线（**Wire，这一节没做完前面全白写**）

- [x] 2.1 Red：跑完一次运行，日志里有一条 `run.settled`，`runId` 与那次的 `run.model` **对得上**
- [x] 2.2 Red：**失败的运行也落**——`status='error'` 时 `errorCode` 有值，且 usage 不是空的（失败那次的用量恰恰最要紧）
- [x] 2.3 Red：被中止的运行落 `interruptedBy`，与 `run.finished` 那条**同源**（不是第二处判定）。实现上是把 `interruptedByOf(...)` 的结果提成一个 const，**同一个对象**同时展进落盘事件与 `run.finished`
- [x] 2.4 Red：工具失败时 `tool.result.code` 是结构化错误码。**用今天那个真实场景**：cwd 不存在 → `launch-failed`。用例是**真进程真 ENOENT**（透传沙箱 + `createNodeProcessRunner` + 不存在的工作区根），不造替身结果
- [x] 2.5 Red：子代理报告落 `expert`，取自 `spec.expert`——与 `subagent.started` 同源
- [x] 2.6 Green：`loop/run.ts` 的 `recordSettled()`；`loop/step.ts` 的 `resultEventOf` 此前把 `outcome.result.code` 丢了，补上
- [x] 2.7 变异检验（六次）：删掉 `recordSettled` 调用 → 红 5；`errorCode` 写死 `'RUN_FAILED'` → 红 1；丢掉 `tool.result.code` → 红 1；丢掉 `expert` → 红 2；把 `interruptedBy` 改成第二处判定 → 红 1。**其中一次杀不死**：`errorCode` 写死成最"像"的那个常量 `'TOOL_EXECUTION_IMPOSSIBLE'` 时 0 条红——正确反应是把断言挪到有区分力的那一层，补了一条走完全不同失败路径（端点 401 → `MODEL_UNAUTHORIZED`）的用例，重跑红 1

## 第二刀 · 从日志重建事实（`@topos/core`）

### 3. 折叠器（纯函数，不碰 IO）

- [x] 3.1 Red：`foldStats` 喂一组事件数组，逐项断言数字（会话数、轮次、消息、工具排行、技能、模型分布、token）
- [x] 3.2 Red：**连续天数**的判据——跨天、断档、同一天多次、跨时区边界各一条。这是最容易算错且最容易"错了也绿"的一项
- [x] 3.3 Red：`mergeStats` **可结合**——`merge(merge(a,b),c)` 与 `merge(a,merge(b,c))` 逐字段相等
- [x] 3.4 Red：只有轮次留痕带 `at`，所以时间轴**只能**从它来。构造一份消息事件全无 `at` 的日志，断言日历仍然算得出来
- [x] 3.5 Green（`src/observability/{types,calendar,stats}.ts`，窄入口 `@topos/core/observability`）
- [x] 3.6 变异检验：判据 `=== 1` 放宽成 `>= 1` → 红 2 条；merge 的连续天数改成取两边最大值 → 红 1 条（**结合律那两条没红**，因为 `max` 本身可结合——这正是它测不到的那一层）

> **变异检验捞出来的一条**：`longestStreakOf` 里原有一步 `new Set` 去重，删掉之后一条用例都不红
> ——折叠出来的日历键天然唯一，而判据「差恰好为 1」自己就扛得住重复。它不是防御是死代码，已删；
> 同时补了一条直接打在 `longestStreakOf` 上的用例（它是转出去的，调用方可能递重复键），
> 该用例杀得死「`=== 1` 放宽成 `<= 1`」这个变异体。

### 4. `inspectRun`

- [x] 4.1 Red：按 `runId` 取出这次运行的工具调用序列、轮次数、token、失败点
- [x] 4.2 Red（**D3 的不变式**）：交错日志三态各一条——同一 `runId` 重开（`reopened`，**只取最近一段**）、段内插进别的未闭合 `runId`（`overlapping`，数字照给但**带标注**）、首尾相接（**不报警**，它不是并发）。`RUN_INSPECT_ISSUES` 是码不是文案，措辞留给宿主
- [x] 4.3 Red（**D4**）：递归汇总子会话的 token，`ownTokens` 与 `totalTokens` 每一层都分开给；派了子代理的场景下两者不相等。子会话按 `subagent.report.subagentId` 归属，**别的运行派出去的不算在这次头上**
- [x] 4.4 Red：老日志（没有 `run.settled`）上 inspect 不炸，token 两个字段**整个缺席**（不是一堆 0），并报 `unsettled`
- [x] 4.5 Green（`src/observability/inspect.ts`）
- [x] 4.6 变异检验：`segments[last]` 改成 `segments[0]`（取最早一段）→ 红 1 条；删掉子会话的归属过滤 → 红 1 条；`totalTokens` 不再汇总子树 → 红 2 条

## 第三刀 · `@topos/doctor` 新包

### 5. 建包与接线（**漏一条就是白干**——参照 koffi 那次：包从没进过 sidecar，而失败是静默的）

- [x] 5.1 `packages/topos-doctor/` + `package.json`（**双子路径 exports**：裸包名零 Node 依赖、`/node` 才是探测）
- [x] 5.2 `tsconfig.json` / `tsconfig.build.json` / `eslint` / `vitest.config.ts`
- [x] 5.3 vitest 别名指到 `src` 不是 `dist`，且**子路径要排在裸包名前面**（上一轮刚踩过：host/cli 的用例读的是 core 的 dist，改坏 core 的 src 全绿）
      —— 机检落在两处 `core-from-src.test.ts`（`topos-host/test/package/` 与 `topos-cli/test/`），两处都扩到覆盖 `@topos/doctor` 的两个入口
- [x] 5.4 加进 `pnpm-workspace.yaml`；根 `pnpm test` / `lint` / `typecheck` 的 scope 覆盖到它
      —— `packages/*` 这条 glob 已经覆盖，`pnpm ls -r` 认得出 `@topos/doctor`；根脚本是 `pnpm -r`，新包的六个脚本名与其余包对齐
- [x] 5.5 **`build-sidecar.mjs` 把新包铺进 sidecar** ← 最容易漏的一条。漏了桌面端运行时找不到模块，而现象是"诊断页一片空白"
- [x] 5.6 `test/package/` 结构审计（按本仓惯例）：裸包名那一半**不许 import 任何 `node:*`**——这条不写，webview 里一崩就是白屏
      —— 多守一条：**非相对导入必须是 `import type`**，否则整个 core 运行时会跟着进 webview 的产物
- [x] 5.7 Red：从一个模拟 webview 的环境 import 裸包名，不炸
      —— `test/package/webview-runtime.test.ts`：起一个子进程，`module.registerHooks` 挂一个 `resolve` 钩子把**任何 Node 内置模块的解析当场抛掉**，再把 `process` / `Buffer` 换成碰一下就炸的 Proxy，然后在那段窗口里 import `src/index.ts`（**读源码不读 `dist/`**，钩子顺手把 `./x.js` 重定向到 `./x.ts`）并真调四个模块的导出。
      **两个对照组是这条的命门**：同一环境里 `import 'node:fs'` 与一个值导入 `@topos/core` 的模块必须炸——墙是假的，主用例的绿就一文不值。
      变异检验（六次，各自逐字节还原）：`src/facts.ts` 塞 `import { readFileSync } from 'node:fs'` → 红 4；把 `import type { SandboxEnforcement }` 的 `type` 去掉（Node 的类型剥离不做类型感知消除，值导入会真留下来）→ 红 4；`src/report.ts` 里 `await import(['node','os'].join(':'))` → 红 4，**而静态审计 22 条全绿**；`doctorVerdict` 里 `globalThis[['pro','cess'].join('')].cwd()` → 红 4（炸在**调用时**，import 是成功的），静态审计同样全绿；把钩子改成不拦 `node:` → 对照组红 2；把全局的陷阱撤掉 → 红 1。后两次证明这条用例的自检不空转。
      **还剩一条没验到**：这里跑的是**源码 + Node 的类型剥离**，不是 app 真正加载的那份 `dist/`（读 `dist/` 就意味着改坏 `src/` 而用例照绿）。`tsc` 的产物与源码的模块图漂移这一段，仍由编译产物旁证与 §5.5 的 sidecar 冒烟守着

### 6. 探测搬家（**探测只此一份**）

- [x] 6.1 Red：三项探测在新包里跑得通，沿用 doctor 已有的注入替身
- [x] 6.2 Green：`collectSandboxFacts` / `EndpointProbe` / 技能列举搬到 `@topos/doctor/node`
      —— 落成 `probeSandbox` / `probeEndpoint` / `probeSkills` / `probeDoctor`，**只吃已解析好的输入**（沙箱接缝、工作区标识、端点地址与出处）
- [x] 6.3 Wire：`topos-cli` 的 `doctor.ts` 改为这个包的**消费者**，设置解析留在 cli
      —— cli 只剩三件事：`loadSettings`、退出码、那一行版本抬头。`SettingSource(s)` 的定义也搬进 doctor（桌面也要报出处，两份定义必然漂移）
- [x] 6.4 Red（结构审计）：全仓**只有一处**沙箱探测。两处各写一遍正是 doctor 注释警告的那条
      —— 判据：同时出现 `.confine(` 与词元 `enforcement` 的源文件，除 `@topos/core`（接缝的实现方）外全仓只许有 `topos-doctor/src/node/sandbox.ts`
- [x] 6.5 Red：`topos doctor` 的输出**一个字没变**（搬家不是改行为）
      —— 正文四种形态逐字钉在 `topos-cli/test/commands/doctor.test.ts`「输出契约」一档

### 7. 失败归因（doctor 没有的那一层）

- [x] 7.1 Red：读 `run.settled` + `tool.result.code`，按根因分类。**用今天那个真实场景**：`launch-failed` → 「沙箱根不在盘上」→ 下一步
      —— 十四类根因（`FAILURE_CAUSES`）。**分类不在这里重算**：「`launch-failed` 属 never-ran、因此整轮终止」是循环做过的判断，它的结论就是日志里那个 `TOOL_EXECUTION_IMPOSSIBLE`；本包读那个事实，不照 `ToolErrorCode` 再写一张分类表。工具码只作**证据**用来细化（是没有后端，还是工作目录不在盘上）
- [x] 7.2 Red：归因**不解析文案**——把留痕的 `message` 整个换成别的句子，归因结论不变
      —— 钉了两条：留痕与工具正文整个换成乱码后归因**逐字段**相等；以及让文案**说谎**（留痕写"沙箱不可用"而码是 `launch-failed`），归因认码不认话。措辞那一侧再钉一遍端到端：文案换掉后连给用户的话都一个字不变
- [x] 7.3 Red：认不出的错误码**如实说认不出**，不猜（与 `UNKNOWN_STOP_NOTICE_CODE` 同一条规矩）
      —— 分三档：运行错误码认不出（`unrecognized-run-error`）、never-ran 那一档里工具码认不出（退回笼统的 `tool-execution-impossible`，**不猜成 `launch-failed`**）、失败却一个码都没落下（`unrecorded-run-error`，与"认不出"分开）。收到的字符串一律原样带回并进措辞
- [x] 7.4 Green（`src/attribution.ts` 判定 + `src/attribution-report.ts` 措辞，两半都在裸包名那一侧；已从 `src/index.ts` 转出）
- [x] 7.5 变异检验（九次）：按文案归因（读 `output` 里的 ENOENT 而不是读 `code`）→ 红 8，含 7.2 那两条；未知运行码猜成 `model-call-failed` → 红 2；未知工具码猜成 `launch-failed` → 红 1；证据取"最后一条失败结果"而非 never-ran 家族里的第一条 → 红 1；`failureClass` 无条件给 `never-ran` → 红 1；`interrupted` 终态改成看错误码 → 红 2；措辞表多一类要接平台那段话 → 红 1；认不出时不再原样带码 → 红 2。
      **其中一次杀不死**：删掉 `run.settled` 那一刻的清账（`toolErrorCodes = []`）→ 0 条红，因为每一次运行前都有 `run.model` 也在清。正确反应是把断言挪到有区分力的那一层——补了一条「`run.settled` 孤零零出现」（`inspectRun` 明确认得的形态：日志被截断 / 宿主只递了后半截）的用例，重跑红 1

## 第四刀 · 宿主与界面

### 8. 控制面

- [x] 8.0 **接线前置**：host 的 vitest 别名加了 `@topos/core/observability`，排在裸包名 `@topos/core` **前面**；机检 `test/package/core-from-src.test.ts` 的两张表都扩到覆盖它（漏别名时会落回 `dist`，而那不报错）。app 那一侧属于第 9/10 节
- [x] 8.1 Red → Green：`stats.overview` 跨全部工作区。遍历沿用 `searchAllArtifacts` 的先例（`src/session-logs.ts`），**逐个会话 `foldStats` 再 `mergeStats`**。回 `{ workspaces, conversations, stats }`——`conversations` 是**用户开的对话数**（`isDerivedSessionId` 滤掉 `--sub-` / `--member-`），而 `stats` 折的是**全部**日志：合成一个数字的话，只折用户会话则 token 少一大截，只报总数则「对话次数」凭空多出一堆裸标识
- [x] 8.2 Red → Green：`doctor.check` 回 `DoctorFacts`。设置解析在宿主（`src/doctor-check.ts` 读 `config.json` 的模型档案，**不是 cli 的 `loadSettings`**），探测仍只此一份。`requiredEnforcement` 从 run driver 里那个字面量提成 `HOST_REQUIRED_ENFORCEMENT`——自检说达标而运行时按另一档装工具，是最能误导人的那种不一致
- [x] 8.3 Red → Green：`run.inspect` 按 `runId` 回明细。子会话由宿主**从盘上找出来读好**再传给 `inspectRun`（D4）：`--sub-` / `--member-` 两个记号问 core 的构造器要，不抄字面量；只认**直接**孩子，孙子辈递归挂在各自父亲底下
- [x] 8.4 Red（**D7 规模用例**）：3 个工作区 × 100 个会话，**主判据是操作次数，不是墙钟**。
      第一版拿墙钟当门禁（基线 75ms、预算 500ms），单独跑绿，根目录 `pnpm test` 六包并行下**实测 1228ms 直接红**——差十六倍，任何「留几倍冗余」都吃不住。这与 `topos-team-runtime/handoff.md` 里 app 把 `testTimeout` 从 5s 抬到 20s 是同一个病，而那份 handoff 自己写着「没治本」。**正确反应不是放宽预算，是把断言挪到有区分力的那一层。**
      现在的判据：把实例上的 `workspaceOf` 换成计数壳（遍历的真正收口——列会话每个工作区问一次、读日志每个会话问一次），断言**恰好 303 次**（3 + 300）且**只拿到 3 个不同的上下文对象**。次数是确定性的，并行不影响，且比墙钟更有区分力：多一趟全扫在墙钟上只是 75ms→150ms（照样在预算内），在次数上是 303→603。仍然**先断言「三百份都折了」再断言开销**。
      墙钟那条**保留但降级**：单独一条 `it`，上限 10s（并行实测 880ms / 1228ms 的八到十一倍）。它守的是计数看不见的那一类——操作次数一条没变而折叠本身变超线性（例如合并时对越滚越大的日历重算连续天数），也就是 D7 那句「点开页面转圈」的字面情形；它**不守**「慢了一两倍」
- [x] 8.5 Green：本包 330 条全绿（根目录 `pnpm test` 六包并行下同样全绿），覆盖率 94.13 / 88.67 / 96.44 / 94.13（棘轮 93 / 87 / 95 / 93）
- [x] 8.6 变异检验（六次，五杀一活后补测）：
      跨会话折叠改成「拼一个数组喂 `foldStats`」→ **红 2**；
      `run.inspect` 不读子会话（`children: []`）→ **红 1**；
      三个方法从 `METHODS` 表里摘掉（Wire）→ **红 5**；
      `HOST_REQUIRED_ENFORCEMENT` 由 `partial` 改成 `full` → **红 1**；
      声明一个没有消费者的依赖 → **红 2**（新加的「每一个运行时依赖都有非测试的消费者」那条真的咬得住）；
      **`directChildOf` 去掉「孙子辈不算直接孩子」那道判定 → 第一次 0 条红**。
      原因查清了：孙子辈挂在 `--sub-` 底下时，抠出来的 `subagentId` 不在段内被报告过，
      core 的归属过滤顺手把它挡了。**够不着的只有一种形状**——成员底下的孙子辈
      （`s1--member-w.k1--sub-a3`），那一路没有 `subagentId`、按 `caller` 收下、不被过滤，
      于是双计。按规矩把断言挪到有区分力的那一层：用例补了这条形状，重跑 **红 1**
- [x] 8.7 规模判据重做后的变异检验（三次，全杀）：
      `statsOverview` 改成两趟全扫（先扫一遍数对话、再扫一遍折统计，**回出来的数字一模一样**）→ **红 1**（303→603），而墙钟那条**照样绿**——这正是墙钟当门禁抓不住的那一类；
      `readSessionRecords` 改成每个会话自己 `openWorkspaceContext`（绕开缓存收口）→ **红 1**（303→3），墙钟那条又是绿的（那一跑折叠花了 2430ms，仍在 10s 上限内）；
      `ToposHost.workspaceOf` 的缓存判定改坏（`!cached.disposed` → `cached.disposed`）→ **红 1**（不同上下文对象 3→303）

### 9. 个人资料页

- [x] 9.0 **补 `streakEndingOn`（当前连续天数）**。§3 有意没写它——那时没有第二方，而本仓刚为 `orphanJobsOf`（有实现、有用例、零调用者）付过学费。**这一节就是那个调用者**：用户要的正是截图里那个「当前连续天数」，而 `longestStreakOf` 只答得出「最长」。写在 `src/observability/calendar.ts`，与最长那条共用日历键
      —— 函数与用例上一刀已落，但**没从窄入口转出**，于是它仍是零产线调用者。本节补了 `src/observability/index.ts` 的那一行 `export`（core 侧唯一的改动），第一个调用者是 `topos-app/src/profile-stats.ts` 的 `profileViewOf`
- [x] 9.0b **接线前置**：app 的 vitest 别名此前**一条都没有**（`@topos/core/protocol` 一直解析到 `dist`）。别名表提成 `vitest.alias.ts`（机检 `test/package/core-from-src.test.ts` 要读它而不能 import 整份 vitest 配置——那条链上的 esbuild 在 jsdom 里会因 `TextEncoder` 不同源自爆），子路径排在裸包名前面。`@topos/doctor` 进 `dependencies` 与依赖白名单
- [x] 9.1 Red：数字从 RPC 来并显示得出来
      —— `stats.overview` 的 `timeZoneOffsetMinutes` **由浏览器给**（`-getTimezoneOffset()`），宿主不读本机时区。派生全在 `src/profile-stats.ts` 这一层纯函数里
- [x] 9.2 Red（**D8**）：token 那一栏**带起算日**；一条 `run.settled` 都没有时那一栏**整个不显示**，而不是显示 0——0 是个断言，"没有数据"不是
      —— 判据是 `tokens.runs === 0` 而不是"四个数字都是零"：一次真实的运行完全可能四项全零（端点不回传用量）。记了账却没有 `since` 时那一栏**照常出现**、并明说起算日不明——把它与"一条都没有"混成一档会让一份真实用量凭空消失
- [x] 9.3 Red：颜色走 token，不写字面量（`control/rules/frontend-theming.md`），亮/暗两套都验
      —— 热力图五档色阶 `--heat-0..4` 加进 `tokens.css`（集中定义），档位靠**同一色调叠不同透明度**做，色调本身已按亮/暗各调过一遍；只有"没有活动"那一档单独给了暗色一份（黑底上 7% 的黑等于没有）。**亮/暗是按 token 审的，不是拿眼睛看的**——见「已知口子」
- [x] 9.4 Green（`ProfileCenter.tsx` + `profile-center.module.css` + `profile-stats.ts`）

### 10. 诊断页 + inspect

- [x] 10.0 **失败清单从哪儿来**：宿主没有「列出所有失败运行」这个方法，而**帧流里本来就有**（每一帧带 `runId`，`run.finished` 带终态与错误码）。因此新增 `src/run-ledger.ts` 这份运行台账，接在 `applyEnvelope` 上。此前界面连一次运行的标识都说不出来——`runId` 一路带到了转录里，只被拿去拼 React key
- [x] 10.1 Red：三项探测结果显示得出来，「重新检测」能重跑
      —— 三态（过 / 没过 / **不知道**）：端点没配全时一个请求都不发，那时连通性是"没问过"，显示成失败会让用户去查一个根本没发生过的请求
- [x] 10.2 Red：失败归因列表 + 下一步。沙箱那一类复用 `sandboxRemedyOf`，**不重写措辞**
      —— 那段话按平台分叉、住在 Node 侧，而 app 在 webview 里拿不到平台，所以由宿主随 RPC 带过来：`topos-host/src/doctor-check.ts`（**唯一改动的 host 文件**）在 `DoctorFacts` 上加 `sandboxRemedy`，**无条件带**——归因说的是*某一次运行*为什么停，那次可能发生在几天前，与此刻的探测结果无关
- [x] 10.3 Red：从一次失败的运行点进 inspect，看得到工具调用序列、轮次、token
      —— 归因喂的是 `RunDetail`（`runInspectViewOf` → `attributeRunFailure`），不是让 `attributeSessionFailures` 再扫一遍日志。因此明细这一侧的归因**比清单那一侧准**：它拿得到这一段的工具错误码，「有工具没能执行」能细化成 `sandbox-unavailable` / `tool-launch-failed`；清单只有运行错误码，只能给笼统那一档，且**如实说认不出细节**
- [x] 10.4 Red：`自己烧的` 与 `含派出去的` 两个数字都在（D4）
      —— 外加差额（派出去的那部分）。没记账时**三格整个不在**，不是一堆 0
- [x] 10.5 Green（`DiagnosticsCenter.tsx` / `RunDetailCard.tsx` / `run-inspect-view.ts` / `run-ledger.ts`）
- [x] 10.6 变异检验（八次，**全部杀死**）：
      D8「没数据时不显示」改成显示 0 → **红 2**（纯函数一条 + 界面一条）；
      D4 两个 token 数字合并（`grandTotal = sumOf(ownTokens)`）→ **红 2**；
      界面上摘掉 `自己烧的` 那一格 → **红 1**；
      `当前连续天数` 改取 `longestStreakDays` → **第一次红 1**——另一条用例的两个数字恰好相等，杀不死。按规矩把断言挪到有区分力的那一层（把 fixture 的 `longestStreakDays` 改成与当前连续天数不同的值），重跑 **红 2**；
      归因不再接宿主给的平台说明 → **红 2**；
      `stats.overview` 不带时区偏移 → **红 1**；
      失败清单把"还没收场"也算成失败 → **红 1**；
      两格从 `AppSettings` 的导航表里摘掉（Wire）→ **红 16**

## 已知口子

- **历史数据补不回来**（D8）。`run.settled` 落地之前的 token 与失败码永久缺失，不是实现问题，是数据当时就没留下。
- **`inspectRun` 的并发前提**（D3）依赖「同一会话至多一次运行」。本 change 用用例把这条不变式**写下来**，但没有在运行时强制它——真放开并发时红的会是那条用例，那正是它存在的意义。
- **成员的专家名不落盘**，从 `TEAM.md` 反查。团队配置改过之后历史记录的专家归属会跟着新配置走。与「专家名是不透明标签、至多决定一个标签」的既有处置一致，但确实是个近似。
- **本仓没有 CI**（CLAUDE.md 既有欠账）。本 change 新增一个包，等于多一处只靠本地钩子守的地方。
- **成员会话的归属只能靠调用方担保**（§4）。子代理有 `subagent.report.subagentId` 可以精确对上，成员没有——父日志里没有指向成员会话的结构化链接（结论走黑板，`expert` 只在 agent 事件里）。因此 `ChildSessionLog` 不给 `subagentId` 时按 `attribution: 'caller'` 收下：**同一会话跑过多次、每次都派了成员**的场景下，成员的 token 会算到调用方指定的那一次头上，而不是自动分开。
- **日界用固定时区偏移**（`FoldStatsOptions.timeZoneOffsetMinutes`），不处理夏令时。有夏令时的地区在切换那两天可能把日界切偏一小时。不读 `Intl` 是刻意的：折叠是纯函数，读一次机器状态就等于同一份日志在两台机器上给出不同的连续天数。
- **折叠不从根入口 `.` 转出**，走 `@topos/core/observability` 窄入口。`src/index.ts` 已经顶到 `max-lines` 的 500 行上限（`./skills` / `./deploy` 当初就是这个理由），且这一半零运行时依赖、webview 直接引得动。宿主接线时**别去引 `dist/observability/...` 深层路径**。
- **技能工具名 `'Skill'` 在折叠里是一处硬编码**。常量住在 `src/tools/skill.ts` 的工具定义里且没有转出，改名那天技能统计会静默漏算。
- ~~**`@topos/host` 声明了 `@topos/doctor` 但还没有代码消费它**（§5.5）~~ **已还**（§8.2）：`src/doctor-check.ts` 是它的第一个产线消费者。`test/package/dependency-audit.test.ts` 里那段欠账说明换成了一条机检——**声明了就必须有非测试的消费者**，否则它只是一份被 `build-sidecar.mjs` 老实铺进桌面产物的死重。
- **「工作区里一个技能都没有」那句措辞今天够不到**。`workspace.skills.list()` 把 `@topos/core` 自带的那批也列进来，清空工作区目录之后仍有十几个，因此 `probeSkills` 里 `names.length === 0` 那一支在真工作区上到不了。搬家不许顺手改行为，所以措辞原样留着——但别把它当成验过的分支。
- ~~**归因的段落语义比 `inspectRun` 简单**（§7）~~ **口子连同代码一起删了**（code review 第 7 条）：`attributeSessionFailures` 只做「`run.model` 开一段、`run.settled` 闭一段」这一遍扫，**不识别同一 `runId` 重开与两次运行交错**——那套判定 core 的 `inspectRun` 里有一份，两处各写一遍正是本 change 一直在防的事。它因此被**唯一可能的消费者按设计拒绝**（`run-inspect-view.ts` 明写着"那条路这里不走"），落到了「有实现、有二十几条用例、有导出，全仓零产线调用者」——与 CLAUDE.md 拿来当反面教材的 `orphanJobsOf` 同一个形状。留着它就是第二份分段真相，而第二份真相不会有人去对。**删**，用例一并删；从一份日志出发的正路是 `inspectRun` 划段 → `RunDetail` 喂给 `attributeRunFailure`，那也是桌面今天走的路。**要还的代价**：随它一起没了的还有那两条「把留痕与工具正文换成乱码，归因逐字段不变」的端到端用例——今天扛这条不变式的是 `RunFailureInput` 的签名（里面根本没有装得下一句人话的字段），比用例更硬，但**它管不到未来某个自己去扫日志的调用方**。
- ~~**`sandboxRemedyOf` 还没接上**（§7 / §10.2）~~ **已还**（§10.2）：`doctor-check.ts` 把它随 `doctor.check` 的回包带出去（`sandboxRemedy` 字段），`run-inspect-view.ts` 的 `adviceOf` 在 `needsPlatformSandboxRemedy` 为真时把那段话原样接到下一步末尾。**宿主没带这段话时界面不编一句**——编出来的多半是另一个平台的做法，而用户会照做。
- **诊断页的失败清单只认「这次连上宿主之后见过的」运行**（§10.0）。它来自客户端自己维护的运行台账（`run-ledger.ts`，喂料是帧流），因为宿主没有「列出所有失败运行」这个方法。后果说清楚：**重开桌面之后清单是空的，而盘上的日志仍在**——那时 inspect 的入口就没有了（`run.inspect` 本身照样答得出话，只是界面上没有地方点）。真要补，得在宿主加一个「按工作区列出最近的运行」的方法，那是下一刀的事。
- **失败清单那一侧的归因比明细那一侧粗**（§10.3）。台账只记得下运行错误码（`run.finished.error.code`），拿不到这一段的工具错误码，因此 `TOOL_EXECUTION_IMPOSSIBLE` 在清单里只能给笼统的 `tool-execution-impossible`；点进 inspect 之后才细化成 `sandbox-unavailable` / `tool-launch-failed`。这不是 bug，是**如实说认不出**（与 `UNKNOWN_STOP_NOTICE_CODE` 同一条规矩），但两处显示不同的根因确实会让人愣一下。
- **亮/暗两套是按 token 审的，不是拿眼睛看的**（§9.3）。两份新 `module.css` 里零颜色字面量、全部走 `hsl(var(--…))`，热力图色阶集中在 `tokens.css` 且暗色单独覆盖了"没有活动"那一档；但**没有在真桌面里把两个主题各看一眼**。视觉回归本仓本来就不在单测里（`no-presentation-assertion` 明令禁止断言颜色），所以这一条只能靠人看，而它还没被人看过。
- **桌面的 `SettingSources` 分不出「命令行参数 / 引导文件 / 桌面配置」**（§8.2）。`resolveStartup` 认 `--user`、`TOPOS_USER`、引导文件三条路，而 `ToposHost` 只拿到解析后的那个值。今天的处置是：`TOPOS_USER` 有值报 `env`，其余非默认值一律报 `file`。它只进展示、不参与任何判定，但**别把那个 `file` 当成"写在配置文件里"的证据**。
- **`stats.overview` 每次全扫，且没有分页**（D7）。三百个会话 75ms，量级再大一个数量级就该考虑增量——那时红的会是 §8.4 那条规模用例，这正是它存在的意义。预算数字是本机（darwin/arm64）实测的，换机器要重新校。
- **中间层会话没有日志时，孙子辈会挂错一层**（§8.3）。子会话树是按**标识前缀**推的：`p--sub-a` 崩在开日志之前的话，`p--sub-a--sub-b` 会被当成 `p` 的直接孩子。`--sub-` 那一路被 core 的「声明了 `subagentId` 就必须被报告过」挡住（多算不了），**`--member-` 那一路挡不住**——那一路本来就按调用方担保归属。真出现时的现象是 token 归到了上一层，总数不变。
- ~~**模拟 webview 的运行时冒烟没做**（§5.7）~~ **已还**：`test/package/webview-runtime.test.ts` 在一个真正取不到 `node:` 内置模块的加载器里 import 裸包名并真调导出，两个对照组守着"墙是不是真的"。**剩下的那半条口子**：它读的是 `src/`（经 Node 的类型剥离），不是 app 真正加载的 `dist/`——`tsc` 产物与源码的模块图漂移仍只有编译产物旁证 + §5.5 的 sidecar 冒烟。另外这条用例依赖 `--experimental-strip-types`，Node 哪天把它拿掉，用例会以子进程非零退出的形式当场红（不会静默变绿）。
- **`mergeStats` 在会话数与活跃天数上是乘积级的**（§8.4 返工时发现）。`longestStreakDays` 是每次合并都从 `calendar` **现算**的——那是可结合性的代价（存着的话两份 stats 合并时无法从两个标量推出合并后的最长连续段），但它意味着每合并一次就重扫一遍越滚越大的日历。今天量级下毫无影响（三百会话 × 十几个日键），一个天天用了三年的重度用户是 `会话数 × 1095`。**计数门禁对它完全隐形**（操作次数一条没变），这正是 §8.4 保留那条降级墙钟的唯一理由。真要治，得让 merge 保留「首尾日键 + 段长」而不是重算——那时可结合性要重新证一遍。

## 第五刀 · code review 与返工

四个维度并发审（静默失败 / 规范符合性 / 类型设计 / 注释准确性），**每一条我都对照代码复核过**再分派修复。这一节记的是审出来的东西与处置，不是过程。

### 11. 用户当场看得见的（全部已修）

- [x] 11.1 **措辞里的 Markdown 强调符与反引号会字面显示**。`attribution-report.ts` 的措辞串带 `**…**` 与反引号，而两个消费者都是纯文本节点——用户屏幕上是字面的 `**别去查 PATH。**`。已全文扫掉（**修复时又发现 5 处 review 没点到的**，含 `whatOf()` 里包错误码的那对反引号，那是每次「认不出」都会显示的一句），并加了机检用例。**连带**：旧用例的 `not.toContain` 判据要跟着改，否则它会变成空转的假绿
- [x] 11.2 **热力图色阶的分母是全部历史**，而注释写的是"这半年"。后果：半年前有过一次爆肝日的用户，此后半年的格子全落第 1 档，图看起来像"我几乎没用过"。峰值改为取自窗口内
- [x] 11.3 **诊断页把"没问过"显示成红叉**。端点没配全时一个请求都不发，`probeEndpoint` 给的是 `undefined`，而界面的三元把它强制成 `false`——`unknown` 与那个图标分支在产线里**到不了**。注释与 tasks §10.1 明写"显示成失败会让用户去查一个根本没发生过的请求"。已让三态活过来
- [x] 11.4 **英文码被拼进中文句子**：「环境自检 · sandbox-unavailable」「归属推断遇到了 overlapping」。`DoctorVerdict` 与 `RunInspectIssue` 是仅有的两个被直接渲染给用户、却没有措辞登记表的枚举。已各补一张**全量 `Record`**（新增一档编译红），码保留在 `data-*` 上给机器读
- [x] 11.5 **措辞许诺了界面不显示的东西**：`interrupted` 那一档写着"那个标识跟在这条归因里"，而两个组件都不渲染 `interruptedBy`；它也不是"标识"，是一句中文。**成因是两处各写一遍排版**，因此修法是抽 `AdviceBlock` 共用——共用之后不会再各漏各的

### 12. 正确性缺陷（全部已修）

- [x] 12.1 **子树 token 兜零，把本 change 自己最核心的裁决拆了**。`child.totalTokens ?? ZERO_TOKENS` 把「没有数据」读成「烧了零」，而类型文档明文写着缺席即无记账。用户会看到「派了三个专家出去、他们一个 token 都没烧」。处置选**数字照给 + 报 `child-unsettled`**（与 D3「不拒绝也不默默给」一致；传染式会让一个孩子出问题就弄没整棵树的合计）。**判据刻意是 `ownTokens` 而不是 `totalTokens`**——自己没记账但孙子记了的孩子，按后者判会漏掉，这条是变异检验逼出来的（第一次红 0）
- [x] 12.2 **`runInspect` 把"日志坏了"报成"没有这次运行"**。读日志的容错让 `CORRUPT_SEGMENT` / `EACCES` 变成 `[]`，于是错误信息把用户指向"台账记错了"。而"一个坏会话不该连坐整份统计"这条理由**在 inspect 上根本不适用**——用户点的就是这一条。已拆成 `readSessionLog`（抛）与 `readSessionRecords`（容错）两个函数
- [x] 12.3 **命令行侧的沙箱根建错目录**——`mkdir(paths.files)` 而非 `scope.root`，两者只在没有自定义落点时相等。**这是今早修的那个 bug 的另一半**：配了自定义根的工作区上，命令行会建一个没人用的目录，而真正的沙箱根仍不在盘上 → `launch-failed` → 整轮终止。改动前实测 `[root 存在, files 存在] === [false, true]`
- [x] 12.4 **`tool.result.code` 的计数口径两处不一**：`stats.ts` 不看 `isError` 就计码，`attribution.ts` 看。于是 `FailureStats` 自己注释里承认的那个差额**会反号**。已统一判据并补 `sum(toolErrorCodes) <= failedToolCalls` 的用例
- [x] 12.5 **`neverRanCauseOf` 的兜底取"最后一条"**，正是它自己注释说"会指向一个与终止无关的原因，而那种错误看着毫无破绽"的做法。改成兜底**什么码都不给**——曾考虑"只给确属 never-ran 家族的那个"，被否：那依赖"喂料方交出了全部失败码"这条本包验不了的不变式，一旦被破坏，失效方式恰好就是我们在修的这个 bug
- [x] 12.6 **`listSessions` 只滤子代理不滤成员**，成员会话会出现在用户的会话列表里。核实为**漏的**（`isMemberSessionId` 全仓只有一个调用者，而宿主这一侧确实会开出成员会话），已改用 `isDerivedSessionId`
- [x] 12.7 **统计遍历跳过读不出来的日志而用户看不出少了什么**。「对话次数 16 / 会话总数 9」，token、热力图、连续天数全部静默偏小——**而资料页的说明文字正好会告诉用户这两个数字本来就该不等**，真正的缺失被一句合理的解释盖住。已加 `StatsOverview.unreadable: readonly UnreadableLog[]` 并在资料页显示「下面的数字是下界」

### 13. 注释与代码不符（本仓视为重大缺陷，全部已修）

- [x] 13.1 **一句被引用最频繁的裁决，出处标错了**。「判定各写一份的下场是同一台机器上两个客户端给出不同结论，而那种分叉不会有人发现」——它**不在** `sandbox-remedy.ts`，原话在 `core/src/node/command-capability.ts`。误引散布在 4 处代码 + 3 处 spec（本 change 的 `design.md` 两处、`proposal.md` 一处，**均由主会话写下**）。D6 整节建立在这条之上，后人顺着去查会找不到，进而怀疑整段论证是编的
- [x] 13.2 **`sandbox-root.ts` 的收尾论证是错的**（主会话写的）。原文说"补不上时用户仍会撞上 `launch-failed`，而那条路上的话指向的是同一件事"——实际上 `launch-failed` 与 `sandbox-unavailable` **共用同一个运行错误码**，于是 cwd 没了的时候转录里弹的是「去查你的 seatbelt 二进制」，一个字没提工作目录。正是这个文件开头痛斥的那类线索。已改注释**并**修 `remedyFor`：新增 `run-remedy.ts` 按工具错误码分流、复用 doctor 已有的措辞（一句都没新写）
- [x] 13.3 **「只有轮次留痕带 `at`」已被本次改动自己作废**。`run.settled` 现在无条件带 `at`，而同一个文件下方就在读它算起算日。D0 那张表是动手前的实测快照，错在把它当成仍然成立的不变量。改成如实说法：日历**只认**轮次留痕是设计决定，不是对现状的观察
- [x] 13.4 **`stats.ts` 声称有一道机检守着 `'Skill'` 改名，那道机检不存在**——用例自己写死字符串，改名照绿而技能统计静默归零。**一条声称机检存在的注释比没有注释更危险**，它让下一个人跳过人审。已补真机检（从 `createSkillTool({...}).name` 取名字）
- [x] 13.5 `overlapping` 的契约文档说"未闭合"，代码不看闭合与否（完整嵌套照样报）。改注释，行为不动——宁可多报
- [x] 13.6 `redact.ts` 里 `subagent.report` 的 JSDoc **被主会话插入的 `run.settled` 条目挤开**，挂到了一个既没有 `text` 也没有 `locator` 的事件上。已挪回。同处「全是标识与数字，没有正文」也不准（`interruptedBy` 是中文整句）
- [x] 13.7 「六态原话」引错（原文是「其余五态」）

### 14. Wire 缺口

- [x] 14.1 **`attributeSessionFailures` 删除**。它有 20+ 条用例、零产线调用者，而唯一可能的消费者明文写了"那条路这里不走"。它不是"暂时没接"，是**被按设计拒绝**——而拒绝的理由（分段语义比 `inspectRun` 弱）意味着留着它就是**第二份分段真相**。代价如实记：随它一起没的还有「把留痕与工具正文换成乱码、归因逐字段不变」那两条端到端用例；今天扛这条不变式的是 `RunFailureInput` 的签名（没有任何字段装得下一句人话），比用例硬，但管不到未来某个自己去扫日志的调用方
- [x] 14.2 **`toolRank` 接上界面**（不删）。理由：明细的序列区是滚动的，一次调几十个工具时「哪个用得最多」（典型症状：一整轮在反复跑同一条命令）从序列里读不出来，而那是排障第一个要问的
- [x] 14.3 `VERDICT_LABELS` 落地当轮即接上 app，不留过夜的零调用者

### 15. 顺手修掉的既有 flaky（不属本 change，但被本 change 逼现形）

- [x] 15.1 `topos-cli/test/commands/repl-persistence.test.ts` 单跑 3/4 红，**且在 HEAD 原始版本上同样红**（换回 HEAD 版跑四次验证过）。根因：它轮询等的是 `topos.turn.ended`，而协议 14 新增的 `run.settled` 写在**它之后**——两次快照之间多出一条，以「盘上多了字节」的形态假红。等待条件改成 `run.settled`

### 16. 本轮明确推迟的（类型加固，独立一轮做）

类型审查给了六条能把约定升成编译期强制的改法，**这一轮不做**：它们跨三个包、会牵动所有读侧，而收益是"防未来漂移"；手上有五条用户当场撞得到的 bug 时，两种改动混在一批里，出问题分不清是谁造成的。

- [ ] 16.1 `ToolResultEvent` 改成按 `isError` 判别的联合。今天 `{ ok: true, code: 'command-failed' }` 是可表示的，`stats.ts` 与 `attribution.ts` 的口径分叉就是从这儿来的（12.4 只做了最小修法，把两处判据对齐）。改完 `stats.ts` 那一行会**编译当场红**，线上形状一个字节不变
- [ ] 16.2 `TokenTotals.runs` → `settledRuns`。它与 `ModelStat.runs` **同名不同义**，且 `ModelStat` 结构上可赋值给 `TokenTotals`——`addTokens(x, modelStat)` 今天就能编译通过，结果全错且方向正是"把发起次数当成记账次数"
- [ ] 16.3 抽 `RunOutcome` 接口 + 一条 `Exclude<keyof RunFinishedEvent, keyof RunSettledEvent | 白名单> extends never` 的类型哨兵。今天两者的三个重叠字段是**两份独立声明**，有用例钉住同值，但没有任何东西防止将来漂移
- [ ] 16.4 `RunToolCall` 改成按 `outcome` 判别的联合（`inspect.ts` 的 `scanSegment` 今天在 `isError` 缺席时照样挂 `code`）
- [ ] 16.5 `ModelStat` 去掉 `model` 字段——它是 map 键的第二份真相，`{ 'a': { model: 'b' } }` 没有任何东西会报错
- [ ] 16.6 `run-ledger.ts` 加 `RUN_STATUSES.includes` 守卫。今天未知状态会被谎报成 `RunStatus`，碰巧安全（落在非成功一侧），但那份安全是运气不是设计

### 本轮 review 新增的已知口子

- **子会话日志读不出来时报不出去**（§12.7 的边界）。`RunDetail.warnings` 的 issue 是 core 的闭集，宿主加不进去，于是「含派出去的」那个数字会偏小而没有任何提示。让它往外抛更糟——父运行自己的数字是好的，整页却会空白。
- **通知码仍叫 `SANDBOX_REMEDY`**，而它现在也承载 `tool-launch-failed` 那一档。全仓无消费者（app 不读这个码），所以没改；但按"报码不报文案"的规矩，这个码名已经名不副实。
- **`composition/member.ts` 的 `postToBoard` 两段注释互相打脸**（既有代码，非本 change，**未修**）。第一段说「失败也要写——一片空白的黑板与"它还没说话"在团长那边不可分辨」，第二段说「写失败一律咽掉」——而咽掉的结果**正是空白黑板**。「结局本身已经经事件报出去了」这条辩解也不成立：那三帧是 agent 事件（帧流），而**团长读的是黑板**，模型一个字都看不到。盘满时所有成员的结论会同时消失，而界面上每一个都是绿的。正确形态是 `loop/run.ts` 的 `recordSettled`：写失败不上抛（终态铁律），但发一条带码的 notice。改它要动成员执行体的收尾路径，与本轮不成比例，**值得单独立项**。
- **`sandboxUsable` 能力门在 host 与 cli 各写一份**，且错误处理已经与 `probeSandbox` 不一致（前者只认 `SANDBOX_UNAVAILABLE`，后者 catch 一切）。属既有欠账，`single-sandbox-probe.test.ts` 明写把能力门排除在射程外并给了理由。不算本次违规，但**诊断页上线之后，「自检说没沙箱、运行时说有」这种分叉第一次有了用户看得见的出口**。
- **`NeverRanToolErrorCode` 定义在 doctor 而非从 core 导出**。要从 core 导出得改两个桶文件（`loop/index.ts` 与 `src/index.ts`），那是最容易与并行改动撞车的地方。它仍是单一定义、单一来源（`import type { TOOL_FAILURE_CLASSIFICATION }` + `typeof`），只是住的位置不理想。
