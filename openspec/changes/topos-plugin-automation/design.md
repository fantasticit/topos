# 设计

## 一、包边界：哪五个文件搬得动，哪三样搬不动

搬得动的那五个，共同点是**它们今天已经不认识 `ToposHost`**：

| 文件           | 行数 | 它收什么                            |
| -------------- | ---- | ----------------------------------- |
| `types.ts`     | 265  | 什么都不收，纯形状                  |
| `schedule.ts`  | 693  | 一份任务 + 一个读数（`now`）        |
| `task-doc.ts`  | 472  | 一份任意 JSON（自称"一个字节的存储都不认识"） |
| `store.ts`     | 468  | `DocStore` + `EventStore` + 一个钟   |
| `loop.ts`      | 551  | `ScheduleTimerSeam` + 一条 dispatch 接缝 |

搬家对它们是零阻力的：换掉 import 路径，其余一个字节不动。**这也是判断搬家做没做
对的唯一有说服力的证据**——现有 `test/automation/` 那批用例跟着走、内容一字不改，
仍然全绿。改了断言的"通过"什么都证明不了。

搬不动的三样，每样的理由都不是"懒得搬"：

### `dispatch.ts`（248 行）——要 `host.submit` + `applySummon`

它文件头已经自称是「`loop.ts` 与 `ToposHost` 之间那条接缝的唯一实现」。**它已经是
接缝实现了**，本轮只把接缝**类型**搬进插件包，实现留在 host。形状不用改。

### `outcome.ts`（205 行）——订阅 `host.emitStatus`

那个两级状态机（先看到 `running` 才认 `idle`）读的是 `run-driver.ts` 收尾那一句
`host.emitStatus(sessionId, 'idle', failure)`。同上：接缝在插件包，实现在 host。

### `automation-rpc.ts` + `wiring.ts`——与 `memory-rpc.ts` 逐项同构

memory 与 mcp 都把 RPC 薄壳与装配留在 host。不为 automation 破例，理由写在
proposal 的「明确不做」里。

## 二、两个入口，以及它买到的那件东西

照 `@topos/doctor` 的先例（CLAUDE.md：「切成 `.` 与 `./node` 两个入口，好让 webview
里的 app 也引得动纯函数那一半」）：

- **`.`** —— `types` / `schedule` / `task-doc`。纯函数，无 `node:` import。
- **`./node`** —— `store` / `loop` / 两条接缝类型 / 工具与提示词注册。

`.` 那一半让 app 引得动，收益是实打实的：`topos-app/src/automation-draft.ts` 今天
顶着一份**手写的镜像声明**，文件头自认「这里是一份声明上的镜像，不是另一套模型」
——因为 app 不许 `import @topos/host`（`.eslintrc.cjs` 明令）。搬进插件包之后，那份
镜像换成真类型，**字段漂移由编译器管，不再靠人逐条对齐**。

> 实现时要验的一件事：`.` 入口传递依赖到的 `@topos/core` 那部分必须也是浏览器安全
> 的。`@topos/plugin-memory` 的 `.` 入口同样 import core，先照它的边界走；真撞上
> node-only 的东西，就把那一小块下沉到 `./node`，而不是放弃这个切法。

## 三、工具面（四件）

`automation_create` / `automation_list` / `automation_update` / `automation_delete`，
注册在 `./node` 入口，两个组合根各装一次。

六条设计要点，每条对着一个具体的失败模式：

### 3.1 `trigger` 是三选一变体，schema 里堵死 cron

模型的天然倾向是写 `"0 9 * * *"`。`types.ts` 上那段裁决已经把 cron 废掉了，两条
理由：cron 是一整个解析问题（各家方言互不兼容，而分歧不会报错）；`schedule.ts` 想
清楚的夏令时（回拨取第一次、前拨顺移）与相位锚点（`anchorEpochMs` 刻意不经本地
时钟）在 cron 字符串里**表达不出来**。

于是 schema 里直接摆 `calendar` / `interval` / `once` 三个变体，让模型**写不出**
cron 字符串。这与"写出来再报错"有实质区别：后者要靠模型读懂错误再重试，而
schema 约束是在采样那一层就把它排除掉。

### 3.2 `approvedMode` 缺省 `read-only`

两档都给模型（这是本轮的决定），但缺省取窄的那一档：模型要 `workspace-write` 必须
显式写出来。这不削弱任何能力，只让"没想清楚"和"想清楚了"在盘上分得开。

与 `types.ts` 既有的 fail-closed 规矩同源：一份没写完的文档不该自己在无人值守时
以最宽的权限跑起来。

### 3.3 回执必须携带调度器状态

`wiring.ts` 的 `SCHEDULER_ABSENT` 今天那句话是：

> 当前版本尚未提供后台服务，定时任务可以创建和保存，但不会自动执行。

**这句话已经是假的。** 后台服务提供了（`main.ts` 装上探针、`loop.ts` 真的在推进），
今天走到这一档的原因是**这个进程里没起**，或用户没跑 `topos daemon start`。措辞按
三段式重写：

> 任务已保存。本机后台服务当前未运行，因此它不会按时执行。请执行
> `topos daemon start` 启动后台服务。

工具回执带上这一档，模型必须把它转给用户。不带的话，一个命令行用户会以为它明早
九点会跑——**无人值守的场景里，"我以为它在跑"是最贵的那种错**（`wiring.ts` 自己
写过这句）。

### 3.4 `prompt` 那一格要教模型怎么写

这是提示词节的主要负担。模型写这一格时会写成「提醒我检查 CI」——而任务到点时
**没有人在场可以被提醒**。提示词节要明说：这一格是一次无人值守运行的完整指令，
它必须自己产出可留存的结果（写进知识库、生成一份产物），而不是对着空屋子说话。

### 3.5 `taskId` 由模型给，重名即失败

文件名就是标识（`types.ts` 的裁决：标识不写进正文，否则同一个事实有两个真相来源）。
让模型给一个可读的 `daily-report` 比生成随机串好——用户日后要手改那份 JSON。
`task-doc.ts` 的 `assertId` 已经划好字符集（字母数字与 `. _ -`）。重名时**直接失败
要求换名，不静默覆盖**：覆盖掉的是用户可能还在用的一条任务，而没有任何一处会说。

### 3.6 `timeZone` 缺省补 `hostAutomationTimeZone()`

模型通常不知道用户时区，而这一格必填（`types.ts`：不落盘的后果是任务在错误的时刻
跑，而界面、日志、文件三处都看不出哪里不对）。全仓唯一读系统时区的地方已经在
`wiring.ts`，工具层调它。命令行与 daemon 在同一台机器上，这个缺省是准的。

### 3.7 一并作废的两段注释

`types.ts` 的 `AUTOMATION_APPROVED_MODES` 与 `app/src/automation-draft.ts` 上那两段
「它只能是此刻这个人为某一次提交做的决定」，在模型能自建之后就是假话。改写成新
裁决：**上限由 `parseUnattendedPreapproval` 的 fail-closed 守（`danger-full-access`
进不来），谁写下它不再受限。**

留着不改比改错更糟：一句与实现矛盾的注释会让下一个人按它做判断。

## 四、两个组合根的装配差异

装配差异是**宿主自己的决定**，不是缺陷（CLAUDE.md：命令行没有上下文管理与团队
管理面，桌面端没有预览提供方）。

|                              | host        | cli               |
| ---------------------------- | ----------- | ----------------- |
| 工具 + 提示词节              | ✅          | ✅                |
| `store`                      | ✅          | ✅（建/改/查要它）|
| `startScheduleLoop`          | ✅ **仅此** | ❌                |
| `dispatch` / `outcome` 实现  | ✅          | ❌                |
| `automation.*` RPC           | ✅          | ❌                |
| 图形界面                     | ✅          | ❌                |
| `topos automation` 子命令    | ❌          | ✅                |

### 4.1 为什么 `startScheduleLoop` 只能有一处

`store.ts` 文件头第二条：

> 跨进程互斥不由本模块保证。`claimRun` 的"同一个窗口只认领得到一次"靠的是进程内的
> 串行队列……两个 daemon 同时活着的那个窗口里，这两条都会失效。

命令行那一路若也起循环，一个用户同时开着桌面端与一个 REPL 时，同一个窗口会被认领
两次、任务跑两遍，而**沿途没有任何一处会报错**。绕开它的代价是零：命令行本来就不
需要自己跑调度器（`topos daemon start` 拉起的就是 host）。

这条约束要有用例守着——它是"接线时少想一步就会犯"的那种错。

### 4.2 跨进程可见性不是问题（已验证）

`store.ts` 的 `scanTasks` 每次枚举目录、逐条读盘，**不缓存**。命令行进程写下的任务，
host daemon 下一拍就看得见。

### 4.3 `topos automation`

对齐 `topos daemon` 的现成形态：`args.ts` 的动作闭集 + `EXIT_CODES` + `remedyText`
三段式。动作五条：`list` / `show` / `rm` / `enable` / `disable`。

**`list` 必须显示调度器状态。** 一台没跑 `topos daemon start` 的机器上，那张列表
若只显示"下次运行 09:00"就是一句假话——与 3.3 是同一条。

## 五、core 中性化

| 今天                            | 改成                             | 位置                    |
| ------------------------------- | -------------------------------- | ----------------------- |
| `AutomationPreapproval`         | `UnattendedPreapproval`          | `security/types.ts:78`  |
| `parseAutomationPreapproval`    | `parseUnattendedPreapproval`     | `security/approval.ts`  |
| `narrowPolicyForAutomation`     | `narrowPolicyForUnattended`      | `exec/sandbox.ts:392`   |

`ExecPolicy.preapproval` **字段名不改**——`preapproval` 本身已经中性，改它是无谓的
扰动。

正当性不止是洁癖：**「无人值守」本来就比「定时任务」更准。** 任何没人在场的提交都
需要这套东西，定时触发只是其中一种来路。今天的名字把一个通用运行时概念钉死在一个
具体功能上，而那正是 core 不该认得的东西（CLAUDE.md：core 是协议、地基与运行时）。

纯机械改名，编译器守全程。影响面：core `src` 六个文件、core
`test/security/preapproval.test.ts`（文件名不必改，它叫 preapproval 不叫
automation）、host `types.ts` / `host.ts` / `run-driver.ts` / `automation/dispatch.ts`、
host `test/automation/` 两个文件。

### 一条不许越过的线

`task-doc.ts:172-181` 那条裁决：面向用户的那个词是**「执行权限」**（从前叫「预先
批准」，因为同一个解析器上下两句用了两个名字、其中一个在表单上找不到而改掉的）。
它在宿主拒绝语、`sandbox-labels.ts`、app 表单三处对齐，而**界面依赖不到宿主，只能
靠两边说同一个词对齐**。

本轮改名**只动标识符，一个用户可见的字都不碰**。那条裁决原话就是「`preapproval` /
`AutomationPreapproval` 那些标识符不跟着改，它们不是用户读得到的东西」——它管的是
文案不必跟着标识符走，不是禁止标识符改名；反过来这一次同样成立。

## 六、能力块登记与界面降级

第十四块，`requires: []`（不依赖 `work`——定时任务不进工作项树）：

```ts
Object.freeze({
  id: 'automation',
  packageName: '@topos/plugin-automation',
  requires: Object.freeze([]),
  pinned: '已创建的定时任务在停用期间不会执行，任务定义本身不会丢失。',
});
```

**为什么要 `pinned`**：与 `artifact` 那条同构（「停用后这两处将没有任何内容可显示」），
但比它严重一格——关掉之后不只是界面变空，**已经建好的任务会停止执行**。用户有权在
按下开关之前读到这句。措辞按 `rules/user-facing-copy.md`：说清后果，不吓唬，也不
把"任务会丢"这个不为真的暗示留给用户去猜。

界面降级照 `use-mcp.ts` 的现成先例：

```ts
const enabled = nies.some((ny) => ny.id === 'automation' && ny.enabled);
```

停用时那一页显示一句说明而**不是报错**。今天 `nav.ts` 的 `MAIN_ROUTES` 里
`'automation'` 是无条件在的，这是新增行为，要有用例守。

## 七、提示词节

`packages/topos-plugin-automation/prompts/58-automation.md`。

**为什么是 58**：既有排布分族——00–29 是地基（身份 / 循环 / 工具 / 错误 / 工作区），
40–41 是安全与模式，**50 段是"任务与资产"族**（work 50 / approval 51 / memory 52 /
wiki 54 / skills 56），60 段是"多 agent 协同"族（workflow 60 / artifacts 62 /
team-admin 64 / subagent 66 / team 68），70 是 context，90 是语言。定时任务属于前者
不属于后者，取 50 段末尾的空位。排序由 `@topos/core` 那两份内置提示词节用例的排序
断言守住。

正文要交代四件，一件都不能少：

1. **这个能力存在**，以及它的四件工具（今天模型对此一无所知，这是本轮第一个问题的
   直接解）。
2. **三种触发形态**，以及"不要写 cron"（schema 已经堵死，提示词说明为什么，免得
   模型反复尝试）。
3. **`prompt` 那一格怎么写**（§3.4）——无人值守、要留下可读的结果。
4. **建完要把调度器状态转告用户**（§3.3）。

## 八、测试面

### 8.1 新立一份领域无关跳闸用例（硬要求）

`packages/topos-plugin-automation/test/domain-neutral.test.ts`。CLAUDE.md 那张表从
「五个面、六份用例」变成**六个面、七份用例**，文档一并改。

**"进现有用例"物理上做不到**——那几份各自硬绑在本包的目录常量上（core 的
`BUILTIN_PROMPTS_DIR` / `BUILTIN_ASSETS_DIR`、`@topos/plugin-skill` 的
`BUILTIN_SKILLS_DIR`、`@topos/plugin-wiki` 的 `wikiPromptDir()`、`@topos/cli` 的
`srcRoot`），没有一份是跨包扫描的形态；vitest 按包跑、测试 import 走 `@/` 别名，
跨包读别人的目录常量本身违反包边界。

词表从 `@topos/plugin-wiki` 那份逐条搬来（它自己是从 core 的 `prompt-audits` 逐字
搬的，含末尾那个出自 `@topos/cli` 的 `powerpoint`）。**不要往那张表上加自己想出来
的词**：它是"这批代码来自哪个宿主业务"的历史记录，不是通用敏感词表。

扫的是本包的 `prompts/` 整棵。`src/` 不在范围内，与另外五个面一致。

### 8.2 搬家的等价性

现有 `test/automation/` 那批用例跟着文件走，**内容一个字节不改**。见 §1。

### 8.3 新增行为

- 工具四件的参数校验，**重点是"cron 字符串进不来"**
- `approvedMode` 缺省落在 `read-only`
- 回执携带调度器状态，未起 daemon 时那句话在
- 「存得进去的一定跑得起来」对**模型写的任务**同样成立——工具层校验的上下界必须与
  `task-doc.ts` 是同一组数。松一格就会出现"保存成功、然后每个 tick 都在离用户最远
  那一层抛错"的任务（`task-doc.ts` 文件头那条约束，本轮多一个入口，约束不变）
- `startScheduleLoop` 不在命令行组合根上（§4.1）
- 能力块停用时那一页不报错

### 8.4 变异检验

至少对"cron 堵死"与"缺省 read-only"两处各改坏一次，跑用例、记录红了几条、逐字节
还原。这两处是本轮唯一真正新增的判断；杀不死说明断言在没有区分力的那一层，正确
反应是**把断言挪下去，不是放宽它**。

## 九、已知口子（如实记）

- **跨进程互斥仍然没有。** 本轮靠"只有一个进程跑调度循环"绕开，没有解决。两个
  daemon 同时活着时 `claimRun` 仍会失效——那条欠账原样留在 `store.ts` 文件头。
- **命令行上建的任务，要用户自己去起 daemon。** 工具回执会说这句话，但没有任何
  东西会替他起。自动拉起 daemon 是另一件事（涉及开机自启与单实例），不在本轮。
- **`SCHEDULER_ABSENT` 与 `SCHEDULER_SILENT` 两句文案本轮改一次**，而它们与
  `health/probe.ts` 共用常量的那条约束（`wiring.ts` 文件头第二节）必须继续成立
  ——改的时候只能改那一处常量。
