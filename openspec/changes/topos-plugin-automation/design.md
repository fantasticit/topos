# 设计

> **本份经过三路只读评审后重写。** 第一版的错误逐条记在各节的「第一版错在哪」小注
> 里——留着是因为它们都是**读了代码却读错**的那种错，下一个人容易重犯。

## 一、切分判据

**判据是「两个组合根需不需要同一份真相」。**

| 谁                                | 两个组合根都要吗                         | 去哪                    |
| --------------------------------- | ---------------------------------------- | ----------------------- |
| `types` / `schedule` / `task-doc` | 要（CLI 校验，后台贡献执行）             | 插件包 `.`              |
| `missed`                          | 要（CLI 的 `list` 也要报错过次数）       | 插件包 `.`              |
| `store` / `loop`                  | store 要；loop 只由进程级后台贡献启动    | 插件包 `./node`（见下） |
| daemon 进程健康记录与判据         | 两个组合根都读                           | **`@topos/core`**       |
| Automation 调度健康记录与判据     | 桌面后台贡献写；桌面 control 与 CLI 都读 | 插件包 `./node`         |
| `dispatch` / `outcome`            | 只有后台贡献要                           | 插件包 `./node`         |
| control / wiring 状态             | 只有插件运行时要                         | 插件包 `./node`         |

> **本表在 `topos-daemon-lifecycle` 落地后校准过一次。** 那一轮往 `automation/` 里加了
> `missed.ts`（推导"应用未运行期间错过了几次"），并把 `wiring.ts` 从 178 行涨到 284
> 行——多出来的是 `AutomationDowntime` 那一组（读数类型、`provideAutomationDowntime`
> 的 `WeakMap`、`captureAutomationDowntime`）。
>
> **`missed.ts` 进 `.` 入口**：它只收任务、两个时刻和一个只读的 store 切面
> （`Pick<AutomationStore, 'hasRun' | 'countRuns'>`），不认识宿主也不认识心跳文件，
> 且 `topos automation list` 同样要报这个数——按本节判据，两个组合根都要。
>
> **后续统一插件边界迁移把 `wiring.ts` 的装配也收回插件。** `AutomationDowntime`、
> `captureAutomationDowntime`、进程态注册表与调度状态探针都由 Automation 后台贡献拥有；
> Host 只保证通用后台贡献先于 daemon 心跳启动。`captureAutomationDowntime` 依赖的
> `daemonHeartbeatPath` 已是 core 的通用进程健康协议，不构成对 Host 的反向依赖。

`loop.ts` 只有桌面进程的后台贡献要，但它跟着 `store` 进插件包：它是**任务定义的消费者**，与
`schedule.ts` 的判定语义焊在一起（`evaluateSchedule` 的 `due` / `missed` 三档都是
它在消费）。留在 host 等于把"定时任务是什么"劈成两半。CLI 装了它但不起它——见 §4。

### 第一版错在哪

第一版的判据是「它今天认不认识 `ToposHost`」。**被 `outcome.ts` 证伪**：它全文件只
import 三样（`AgentEnvelope` 类型 + 两个 automation 类型），订阅那一头早就是注入的
接缝（`outcome.ts:143` 的 `EnvelopeSource`），`host.emitStatus` 只出现在**注释**里。
按旧判据它和 `loop.ts` 处境完全一样，却被分到"搬不动"那一栏。

旧判据还有一个说不出口的毛病：**它解释不了 RPC 为什么留在 host**。新判据解释得了
——RPC 只有一个组合根要。

## 二、`SummonRef` 上移 `@topos/core`

`automation/types.ts:76-78` 引并**再转出** host 的 `SummonRef`，`task-doc.ts:18-19`
引 `HostError` 与 `SUMMON_KINDS`。插件包不能依赖 `@topos/host`（方向反了），这条
"换 import 路径"根本无路可换。

而 `types.ts:206-212` 上躺着一条**明写禁止复制**的裁决：

> 类型直接复用 `session-team.ts` 的 `SummonRef`，不是照抄一份同形状的新类型：……
> 两份声明迟早会漂开，而漂开的那一刻不会有任何编译错误提醒。

所以搬家**必然要回答这条裁决**。上移 core 是唯一同时满足两边的解：「这一段带着一个
专家还是一个团队」是运行时词汇不是宿主业务。

**落点是 `packages/topos-core/src/protocol/summon.ts`**，不是 `expert/types.ts`。
理由是 app 那一侧：它的说明符白名单只有四项（`@topos/core/protocol` /
`@topos/core/observability` / `@topos/core/plugin-commands` / `@topos/doctor`），
**不含 `@topos/core` 裸包名**，且那条用例的注释逐字写着「**不许把 `@topos/core/plugin`
或根入口加进来**」。放进 protocol，app 引得动且**一道白名单都不用改**；放别处则要么
动白名单、要么 app 那份副本换不掉。

`SummonRef` 也够格进 protocol：它是一个 `interface` 加一个 `as const` 闭集，零运行时
依赖，符合那个入口"只有类型与纯函数"的自我约束。

**附带收益**：`app/src/summon-catalog.ts:29-35` 今天已经是**第三份**手写副本，那条
"两份声明迟早漂开"的裁决今天就已经半破。上移之后三处一起收敛，它第一次真正兑现。

**改动面比看上去小得多**：全仓 27 个文件引用 `SummonRef`，但两侧各有一个中转站
——host 的 `session-team.ts`、app 的 `summon-catalog.ts`。只改这两处，其余 25 个文件
一个字节不动。

### `HostError` 照 memory 的先例

插件包抛自带 `code` 的 `AutomationError`（照 `MemoryError`，
`plugin-memory/src/types.ts:197`），`automation-rpc.ts` 加一层 `asHostError()` 翻译
（照 `memory-rpc.ts:131`：`error instanceof MemoryError` → `new HostError(hostCode,
message, { rpcCode: -32602 })`）。

**代价要说清**：`test/automation/store.test.ts:31,134` 那条 `isHostError(error) ?
error.code : '非宿主错误：…'` 的分岔会失效，跟着搬时断言要改成 `AutomationError`。
这直接推翻了第一版「内容一个字节不改」那条验收条款——见 §8.2。

## 三、两个入口，与它的护栏

- **`.`** —— `types` / `schedule` / `task-doc`。
- **`./node`** —— `store` / `loop` / 接缝类型 / 工具与提示词注册 / 时区读取。

### 护栏（这一条是机检，不是约定）

**三条，在新包的 `.eslintrc` 里落成 `no-restricted-imports`：**

1. 引 `@topos/core` **根入口**时只许 `import type`。`types.ts` 要的 `DocKey` 是
   `export type DocKey = string`（`store/types.ts:144`），类型擦除后零残留。
2. 需要**值**时只许引 `@topos/core/protocol`。`task-doc.ts` 要的 `SUMMON_KINDS` 是
   `as const` 数组、是个值，`import type` 引不了它；而 protocol 入口自陈「零运行时
   依赖……只有类型与纯函数，不 import 任何 `node:` 内置，浏览器可以直接引入」，
   且**已有 ESLint 与静态扫描双重强制**守着。
3. 本目录禁 `node:` import。

**别推到下一轮**——它是防这个切法日后无声退化的唯一东西。

> 本节初稿只写了第 1 条，而那一条会把 `task-doc.ts` 挡死：`SUMMON_KINDS` 是值不是
> 类型。护栏比它要挡的东西还窄，就是一条挡不住也放不过的规矩。

### 第一版错在哪

第一版写「照 `@topos/plugin-memory` 的边界走」。**那是错的先例**：
`plugin-memory/src/index.ts` 开头就是 `import path from 'node:path'` 与
`import { fileURLToPath } from 'node:url'`，还有 import 副作用（`./register.js`）；
`topos-app/package.json` 里根本没有它。它的两入口切的是"跨进程写协调实现"，与浏览器
安全无关。

**能类比的只有 `@topos/doctor`，而它成立是有硬条件的**：它对 `@topos/core` 的引用
**全部是 `import type`**，编译后一行 import 都不剩。而 `@topos/core` 的 `.` 是明写的
Node 运行时入口（它自己第一句就说"浏览器侧请引 `@topos/core/protocol`"），那棵树里
`node:fs` / `node:path` 遍地。

第一版的「已知口子」还写着「`.` 入口的浏览器安全性只由'app 能编译过'证明」——
**这不成立**：app 是 Vite 打包的，externalize 之后要到运行时才炸。编译过证明不了。

### 收益（比第一版说的多一份，也比第一版说的小一格）

app 那侧有**两份**镜像，不是一份：

- `automation-draft.ts` —— **声明**镜像（`AutomationTaskFields`）。自陈"这里是一份
  声明上的镜像，不是另一套模型"。
- `automation-time.ts` —— **实现**镜像。自陈「换算规则在这里重写了一遍，**两处的
  语义必须一字不差**」（对应 `schedule.ts` 的 `resolveLocalDateTime`），两边各自
  实现了同一组夏令时裁决。

第二份更值钱：类型漂移编译器管得了，行为漂移管不了。

但收益也被第一版高估了：草稿类型里 `hour` / `minute` 全是 `string` 是**刻意不同构**
的（数字输入框会把越界值悄悄夹回边界），换真类型只换得掉一半。

**必须一并裁**：这一轮合并 `automation-time.ts`，还是留着两份？留白等于把双真相来源
做实——app 会同时引着真类型、又留着一份手写行为镜像，比今天更难看出哪份权威。
**裁：合并。** 它自陈的那两条夏令时用例（`test/automation-draft.test.ts`）改成对着
插件包的实现验。

## 四、调度器状态：健康判定下沉 core

### 4.1 历史问题

`SCHEDULER_ABSENT` 的语义**不是**"这台机器上没在跑"，是"**本进程**没装探针"
（`probe === undefined` → `SCHEDULER_ABSENT`）。旧实现只在 Host `main.ts` 装探针，
命令行是独立进程、永远没有。

于是第一版提议的新文案——「本机后台服务当前未运行，请执行 `topos daemon start`」
——会对一个**正跑着 daemon** 的用户说这句话，给的是他已经执行过的指令。这与要修的
那句假话同类，方向相反。

### 4.2 解法

`health/{record,verdict,probe}.ts` 三个文件**都不认识 `ToposHost`**（`record.ts` 只
引 `node:path`；`verdict.ts` 只引自己的类型，是纯的；`probe.ts` 引 `node:fs` 与两个
同级模块）。按 §1 的判据它们本来就该在共享层。

daemon 进程健康记录与读判**下沉 `@topos/core`**。这条有既有裁决背书——
`cli/src/commands/daemon-records.ts` 文件头自己写着出路：

> **已知欠账，如实记**：`daemon.json` 的字段名因此在本仓有第三个读者……真正的出路
> 是把这份记录的格式挪到 `@topos/core`（三边都看得见的那一层）。

**不做的话**，命令行要么说假话，要么长出 `verdict.ts` 的第二份判定——正是
`topos-automation` design §2.5 点名的本仓招牌病（"两套互不知情、契约只有一侧"）。

留在插件包的是**定时任务专有的那一层**：`scheduler-health.json`、六档健康合并、
`AutomationSchedulerStatus` 四档、`SCHEDULER_ABSENT` / `SCHEDULER_SILENT` 与
`resolveSchedulerStatus`。桌面进程由 Automation 后台贡献安装探针并捕获停机读数；CLI
命令直接调用插件自有读方。两边只共用 core 的 daemon 进程健康协议，不在 Host 写适配器。

### 4.3 `SCHEDULER_ABSENT` 的新措辞

改成不指位置、也不替另一个进程回答：

> 本进程不执行定时任务。是否会按时执行取决于本机的后台服务。

命令行那一路装上探针之后走的是真判定，这一档只在"连探针都没装"时出现。

**只改这一个常量。** `SCHEDULER_SILENT` 一个字不碰——它是 `wiring.ts` 与
`health/probe.ts:87` 两层保险共用的那句（`const PROBE_FAILED = SCHEDULER_SILENT`，
引的是变量不是字面量），改它要连 `verdict.ts` 那几档一起看。

> 第一版的 tasks 5.2 把这两个常量搞混了：`SCHEDULER_ABSENT` 是 `wiring.ts` 的私有
> `const`，`probe.ts` 引不到也没引。

## 五、工具面（四件）

`automation_create` / `automation_list` / `automation_update` / `automation_delete`，
注册在 `./node` 入口，两个组合根各装一次。

### 5.1 参数 ↔ `AutomationTask` 字段对照表

**这张表是本轮"新增行为"的主体，不能留白**——tasks 里"上下界与 `task-doc.ts` 是
同一组数"那条验收，没有这张表无从验起。

| 字段             | 给模型      | 缺省 / 约束                                                |
| ---------------- | ----------- | ---------------------------------------------------------- |
| `name`           | ✅ 必填     | —                                                          |
| `prompt`         | ✅ 必填     | 提示词节教它怎么写（§5.3）                                 |
| `trigger`        | ✅ 必填     | 三选一变体，**cron 写不进来**（§5.2）                      |
| `workspaceId`    | ✅ **必填** | 见 §5.4——可选会让模型建出"存得进、跑必炸"的任务            |
| `timeZone`       | ⭕ 可选     | 缺省补本进程系统时区                                       |
| `approvedMode`   | ⭕ 可选     | **缺省 `read-only`**；`danger-full-access` 解析层就拒      |
| `enabled`        | ⭕ 可选     | 缺省 `false`（fail-closed，`types.ts` 既有规矩）           |
| `graceSeconds`   | ⭕ 可选     | 缺省 `DEFAULT_AUTOMATION_GRACE_SECONDS`，上界同 `task-doc` |
| `summon`         | ⭕ 可选     | 缺省不召唤；值域 = `SUMMON_KINDS`                          |
| `modelProfileId` | ⭕ 可选     | 缺省用装配的默认档案                                       |
| `effectiveRange` | ⭕ 可选     | 缺省无限期                                                 |
| `taskId`         | ✅ 必填     | 模型给可读标识；**重名即失败，不静默覆盖**                 |

`summon` 与 `modelProfileId` 必须给模型：不给的话模型建的任务能力弱于表单
（召唤不了专家团），且 `automation_update` 改不到那两格。

### 5.2 `trigger` 三选一，schema 层堵死 cron

模型的天然倾向是写 `"0 9 * * *"`。`types.ts:42-53` 的两条理由（各家 cron 方言互不
兼容而分歧不报错；`schedule.ts` 想清楚的 DST 与相位锚点在 cron 里表达不出来）评审
复核成立。

schema 里直接摆 `calendar` / `interval` / `once` 三个变体，让模型**写不出**。这与
"写出来再报错"有实质区别：后者要靠模型读懂错误再重试，前者在采样那一层就排除。

### 5.3 `prompt` 那一格要教模型怎么写

提示词节的主要负担。模型会写成「提醒我检查 CI」——而任务到点时**没有人在场可以被
提醒**。要明说：这一格是一次无人值守运行的完整指令，必须自己产出可留存的结果
（写进知识库、生成产物），而不是对着空屋子说话。

### 5.4 `workspaceId` 必填

它在 `types.ts:196` 是可选的，落盘层不拦；拦它的是执行层
（`dispatch.ts` 的 `missingWorkspace`：「未指定工作区，因此本次触发无法执行……请在
「定时任务」中打开该任务」）。

模型建得出一条这样的任务，就是**本设计自称要守的那个失败模式的字面复现**：存得
进去、每个 tick 都在离用户最远那一层抛错。而且那句话的第三段指向桌面界面——一个
命令行用户永远打不开，`topos automation` 的五条动作里也没有 `edit`。

**所以工具层必填。** 不给时当场失败，并把可选的工作区列出来。

### 5.5 回执携带调度器状态

走 §4 那套。模型必须把这一档转告用户。

### 5.6 `taskId` 重名即失败

文件名就是标识（`types.ts` 的裁决）。可读的 `daily-report` 比随机串好——用户日后要
手改那份 JSON。`task-doc.ts` 的 `assertId` 已划好字符集。重名**直接失败要求换名**：
覆盖掉的是用户可能还在用的一条任务，而没有任何一处会说。

### 第一版错在哪

第一版有一节 §3.7 说 `types.ts` 与 `automation-draft.ts` 上「它只能是此刻这个人为
某一次提交做的决定」两段注释"在模型能自建之后就是假话"，要改写。

**读错了主语。** 那两段的主语是 **`danger-full-access` 这一档**——那一档不经沙箱
接缝、无人值守时没人能当场点头，所以在解析层就拒。模型能不能自建任务与它无关，
改动之后它**逐字仍然为真**。

第一版自己写着「留着不改比改错更糟：一句与实现矛盾的注释会让下一个人按它做判断」
——要制造的正是那种注释。**该加的是另一句、在别处**：`approvedMode` 那一格旁边写
"谁写下它不再受限，上限仍由解析层守"。

## 六、两个组合根的装配

|                           | host                               | cli            |
| ------------------------- | ---------------------------------- | -------------- |
| 工具 + 提示词节           | 目录驱动                           | 目录驱动       |
| `store`                   | 插件后台/control 内部              | 插件命令内部   |
| 调度循环                  | 插件 `background-service` 贡献内部 | 不消费后台贡献 |
| 健康探针与停机读数        | 插件 `background-service` 贡献内部 | ✅（§4）       |
| `dispatch` / `outcome`    | 插件后台贡献内部                   | ❌             |
| `automation.*` control    | 插件 `control` 贡献                | ❌             |
| 图形界面                  | 插件隔离 surface                   | ❌             |
| `topos automation` 子命令 | ❌                                 | ✅             |

### 6.1 进程互斥属于宿主生命周期，不是 Automation API

桌面宿主先取得数据根单实例锁，再构造 Host、启动通用后台贡献；抢不到锁会在任何贡献启动前
以 `DAEMON_ALREADY_RUNNING` 拒绝。因此 Automation 的进程级后台贡献运行时，宿主进程互斥
已经成立。

`startScheduleLoop` 不再接收宿主锁句柄。把 `SingleInstanceHeld` 或形似它的接口传给插件，
会把某个组合根的互斥实现固化成插件专用平台 API，也会迫使没有同形锁实现的合法嵌入方伪造
句柄。正确边界是：宿主保证进程级贡献只在其生命周期互斥成立后启动；插件拥有贡献内部的
循环、派发、结局监听、健康记录与完整收场。CLI 不消费进程级后台贡献，因此不会另起循环。

能力停用也不再由 Host 每拍读取 Automation 状态。通用后台服务控制器关闭整个插件贡献，
`close()` 先停表、等待在飞派发收场，再撤销插件私有运行对象；重新启用时重新启动贡献。

### 6.2 跨进程可见性不是问题（已验证）

`store.ts:264-282` 的 `scanTasks` 每次枚举目录、逐条读盘、不缓存。命令行进程写下的
任务，host daemon 下一拍就看得见。

### 6.3 `topos automation`

对齐 `topos daemon` 的现成形态（`args.ts` 动作闭集 + `EXIT_CODES` + `remedyText`
三段式）。五条：`list` / `show` / `rm` / `enable` / `disable`。`list` 显示调度器
状态（走 §4 的真判定）。

**`add` 不做**，`--help` 要写明，否则用户会去找它。

## 七、能力块登记与停用语义

第十四块，**不给 `pinned`**：

```ts
Object.freeze({
  id: 'automation',
  packageName: '@topos/plugin-automation',
  requires: Object.freeze([]),
});
```

### 7.1 为什么不给 `pinned`

`host-capabilities.ts` 的 `selfEnabledOf`：

```ts
if (block.pinned !== undefined) {
  return true; // 用户偏好 disabled 集合根本不看
}
```

字段注释：「停不了的理由。**有值即界面不给开关**」。界面渲染成 `不可停用：{pinned}`。

**`pinned` 的语义是"关不掉"，不是"警示语"。** 第一版给的那句会渲染成「不可停用：
已创建的定时任务在停用期间不会执行……」——一句自相矛盾的用户可见文字，且与"能力块
化、界面上关得掉"这个目标正好相反。

走 `mcp` / `wiki` / `app-theme` 那一路：关得掉，界面降级。

### 7.2 `requires: []`——结论对，理由要换

不是因为"不进工作项树"。真正的理由：一条任务若召唤了团队而 `team` 被停用，
`run-wiring.ts:373` 的 `assertSummonCapable` 会抛 `SUMMON_NEEDS_CAPABILITY`——
**失败是响的、一次运行一条、用户读得懂**。

写 `requires: ['team']` 的后果反而是灾难：`requires` 的语义是级联关闭，用户一关团队，
**全部定时任务连同没召唤团队的那些一起停摆**。正是 `wiki` 那条注释警告的"比事实更
严的图"。

（既有欠账记一笔：那条错误消息的第三段指向桌面「插件」页，命令行用户看不到。本轮把
命令行拉进来之后会被更多人撞上。）

### 7.3 停用要真的生效：关闭整个后台贡献

Automation 的循环、派发、结局监听、手动运行与调度健康写方属于同一个
`background-service` 贡献。用户停用能力时，通用后台服务控制器等待该贡献 `close()`：
先停表、等待在飞派发收场，再撤销其余插件私有运行对象。重新启用时重新启动整份贡献。

不在 Host 里逐拍读取 `capabilities/disabled.json`，也不把能力状态传进 Automation。
前者留下插件专用分支，后者把宿主配置格式变成插件 API。`startScheduleLoop.enabled` 只保留给
直接嵌入循环、且确实需要动态开关的调用方；标准后台贡献不使用它。

### 7.4 停用期间不会攒出补跑（反直觉，要写下来）

`loop.ts` 的游标在内存里、一个进程一份；`evaluateSchedule` 的规矩是"没有历史就没有
错过可言"，`decision.due` **最多一个窗口**（`schedule.ts:148`）。所以重新启用后每条
任务最多跑一次，且只在恰好落进宽限窗时。**不会雪崩。**

代价：停用期间**不留痕**（落盘游标当初被否掉的理由是"只会让一次长停机在重启时刷出
一屏'已跳过'，那是噪音不是信息"）。于是那段空白没有解释，由能力页那句话承担。

### 7.5 界面降级

app 侧照 `use-mcp.ts`：`useMcp` 收 `capabilities: readonly CapabilityRow[]`，
`capabilities.some((capability) => capability.id === 'mcp' && capability.enabled)`，
不启用就返回 `undefined`。`use-automation.ts` 照此。

**host 侧的 RPC 不加闸**：`mcp.*` 在 `control.ts` 也是无条件注册的，只在 app 侧关。
给 automation 单开一种新形态，正是 proposal 拒绝的事。

> 第一版这里引了一段变量名为 `nies` / `ny` 的代码样例，那是假的（真实是
> `capabilities` / `capability`，`od -c` 验过原始字节）。**引代码要引到文件，不要
> 引搜索输出。**

## 八、core 中性化

| 今天                         | 改成                         | 位置                   |
| ---------------------------- | ---------------------------- | ---------------------- |
| `AutomationPreapproval`      | `UnattendedPreapproval`      | `security/types.ts:78` |
| `parseAutomationPreapproval` | `parseUnattendedPreapproval` | `security/approval.ts` |
| `narrowPolicyForAutomation`  | `narrowPolicyForUnattended`  | `exec/sandbox.ts:392`  |

`ExecPolicy.preapproval` **字段名不改**——本身已经中性。

**完整影响面**（第一版漏了一半）：

- core src：`security/{types,approval,index}.ts`、`exec/{sandbox,policy,index}.ts`、
  **`index.ts`（根入口转出）**、**`composition/tools.ts`**
- core test：`security/preapproval.test.ts`、**`composition/preapproval-wire.test.ts`**、
  **`loop/preapproval-enforcement.test.ts`**、**`exec/automation-policy.test.ts`**
- host src：`types.ts` / `host.ts` / `run-driver.ts` / `automation/dispatch.ts`
- host test：`automation/{dispatch,preapproval-wire}.test.ts`
- **app 注释引用**：`sandbox-labels.ts:17`、`automation-draft.ts:81,101`

### 8.1 验收判据：注释才是领域无关真正的载体

改完三个标识符，core 里仍然躺着这些：

- `security/types.ts` 的 jsdoc：「……**只能在「定时任务」里改**」——core 在正文里
  点名了一个**桌面界面的页面名**。
- `exec/sandbox.ts:352` 起 40 行注释，通篇讲定时任务、提示注入、`~/Documents`。
- `scope/runtime-access.ts:105` 的**用户可见拒绝语**：「……工作项与**自动化任务的
  定义**……」，同文件注释还硬编了 `users/<uid>/automation/tasks/<id>.json`。

而五份领域无关跳闸用例**一份都不扫 `src/` 注释**。所以这些不会红，只会在下一个人读
core 时告诉他"这个地基知道自己长在哪个功能上"。

**判据**：改完之后 `rg '定时任务|automation' packages/topos-core/src` **只许命中
`preapproval` 这个词本身**。指向界面页面名的那句改成"由调用方决定它的寿命与修改
路径"。

`preapproval` 这个概念本身留着不算破例（"无人可问时的预授权"通用），**前提是注释不
再点名那个功能**。

### 8.2 一条不许越过的线

`task-doc.ts:172-181` 那条裁决：面向用户的那个词是**「执行权限」**，在宿主拒绝语、
`sandbox-labels.ts`、app 表单三处对齐，而三者之间只有 JSON-RPC。

那条裁决的原话「`preapproval` / `AutomationPreapproval` 那些标识符不跟着改」，宾语是
**上文那次用户可见文案的改名**——即"文案改了，标识符不必跟着改"。它没有对标识符本身
立禁令。本轮反过来同样成立：**只动标识符，一个用户可见的字都不碰。**

## 九、提示词节

`packages/topos-plugin-automation/prompts/58-automation.md`。

**frontmatter 三格必须写全**：

```yaml
---
id: automation
order: 58
when: automation
---
```

> **第一版把排序机制说反了。** `builtin-sections.test.ts:72` 那条用例的名字就是
> 「每一节都在 frontmatter 里显式声明 `order`，**文件名前缀不参与定序**」。真正定序
> 的是 `order:`，插件区间是 `[50, 89]`；`when:` 是能力块门控。照第一版做只会得到一份
> 不排序、也不受门控的节。

**58 这个数是对的**：50 段是"任务与资产"族（work 50 / approval 51 / memory 52 /
wiki 54 / skills 56），60 段是"多 agent 协同"族（workflow 60 / artifacts 62 /
team-admin 64 / subagent 66 / team 68），70 context，90 语言。定时任务属前者。

正文四件，一件不少：能力存在与四件工具 / 三种触发形态与"别写 cron" / `prompt` 那格
怎么写 / 建完转告调度器状态。

## 十、测试面

### 10.1 新立领域无关跳闸用例（硬要求）

`test/domain-neutral.test.ts`。CLAUDE.md 那张表从「五个面、六份用例」变成**六个面、
七份用例**。

"进现有用例"物理上做不到——那几份各自硬绑本包目录常量，vitest 按包跑、import 走
`@/` 别名，跨包读别人的目录常量本身违反包边界。词表从 `@topos/plugin-wiki` 那份逐条
搬来（含末尾出自 `@topos/cli` 的 `powerpoint`）。扫本包 `prompts/` 整棵，`src/` 不在
范围内。

### 10.2 搬家的等价性：**分三档，不是"一字不改"**

`test/automation/` 八份：

| 文件                       | 测什么                     | 去哪                                                          |
| -------------------------- | -------------------------- | ------------------------------------------------------------- |
| `schedule.test.ts`         | 纯 `schedule.ts`           | 跟着走，**真的一字不改**                                      |
| `store.test.ts`            | store + schedule + types   | 跟着走，但 `isHostError` 那两处要改成 `AutomationError`（§2） |
| `loop.test.ts`             | `loop.ts` 的语义           | **跨两边，见下**                                              |
| `dispatch.test.ts`         | `dispatch.ts`              | 留 host                                                       |
| `outcome.test.ts`          | `outcome.ts`               | 留 host                                                       |
| `loop-wire.test.ts`        | `startDaemon()` 真起了循环 | 留 host                                                       |
| `rpc.test.ts`              | `automation-rpc.ts`        | 留 host                                                       |
| `preapproval-wire.test.ts` | 真产线路径                 | 留 host                                                       |

**`loop.test.ts` 是会出事的地方**：它测搬走的 `loop.ts`，但驱动方式是真 `ToposHost`

- host 的 `withHost` fixture + 20 多处 `await withHost(...)`，且文件头自陈为什么必须
  用真 store（"幂等那条规矩的实现在 `claimRun` 里，假件会把它一起假掉"）。

**裁：拆成两份。** 语义那一半（用注入的 store 与 timer 接缝）进插件包；wire 那一半
（真宿主、真产线）留 host。理由：不拆的话二选一都得付出真代价——搬走要插件用例
import host（禁止），留下则插件包的 `loop.ts` 零覆盖。

**`loop-wire.test.ts` 必须仍然绿**，它守的是 `markScheduled()` 那条接线（当初的事故
是它全仓零生产调用者，后台服务 90 秒后永久报 `schedule-stale`）。搬家后接缝两端分属
两个包，中间只剩 `main.ts` 一处产线接线，而 `main.ts` 在覆盖率尺子外。

### 10.3 `task-doc.ts` 搬过去是裸的

`test/automation/` 里**没有 `task-doc.test.ts`**，它 472 行只被 `store.test.ts` 间接
覆盖。而它正是 §5.1 那张表"上下界同一组数"的对照基准。**搬家时补一份。**

### 10.4 跨包格式契约

`idempotencyKeyOf`（`schedule.ts`，搬走）与 `automationSessionIdOf`（`dispatch.ts`，
留守）取同一对坐标，搬家后分属两个包、两条版本线，而**今天没有任何用例跨包对着这两
个格式**。诊断导出靠它认"这条会话是哪次触发开的"。补一条：同一 `(taskId,
windowStart)` 喂两边，断言反解得回来。

### 10.5 新增行为

工具四件的参数校验（重点：cron 进不来、`workspaceId` 必填）；`approvedMode` 缺省
`read-only`；回执携带调度器状态；「存得进去的一定跑得起来」对模型写的任务同样成立；
只有持锁进程起循环（§6.1）；能力块停用后**当拍**不再交付（§7.3）；停用时那一页不
报错。

### 10.6 变异检验

三处各改坏一次：cron 堵死、缺省 `read-only`、**停用后不执行**（§7.3 那个新判断）。
跑用例、记录红了几条、逐字节还原。杀不死如实说，并把断言挪到有区分力的那一层。

**前置**：三张 vitest 别名表（host / cli / app）必须先登记新包。本仓因为
`plugin-mcp` 漏登记已经犯过一次，那段注释记着「改了 `plugin-mcp/src` 里一处判定、
本包用例照绿，而**变异检验因此得出一个假的结论**」。

## 十一、已知口子（如实记）

- **命令行不会替用户起 daemon**，只会如实说本进程不执行、并给出真判定。
- **停用期间没有运行记录**（§7.4），空白由能力页那句话承担。
- **两个不同数据根指向同一棵 `users/` 子树**时，单实例锁管不着。罕见，如实记。
- **`SUMMON_NEEDS_CAPABILITY` 的第三段指向桌面「插件」页**，命令行用户看不到。既有
  欠账，本轮把命令行拉进来之后会被更多人撞上。
- **`scope/runtime-access.ts:105` 那句用户可见拒绝语里的"自动化任务"**按 §8.2 那条
  线不动（它是用户可见的字）。core 因此仍有一处领域词，如实记。

## 十二、实施期校准（§0A / §0B / §0C 三个前置落地之后）

三个前置由三个并发 agent 实施，各自证伪了本份的一处描述。逐条记在这里，**别去改上文
那几节的原文**——那些错误本身是有信息的，改掉之后下一个人只会看到结论。

### 12.1 §4 对 `probe.ts` 的依赖描述是错的，且本节自相矛盾

§4.2 写着「`probe.ts` 引 `node:fs` 与两个同级模块」。实际它还引
`../automation/wiring.js`（`SCHEDULER_SILENT` 与两个类型）与 `../process-alive.js`
——**四样，其中两样是 host 的**。所以 `probe.ts` **整体搬不动**，只有 `readHealth`
那一半下沉得了。

而 §4.2 后半段自己写对了（「翻成四档两个组合根各写一次」）。同一节里两段互相矛盾，
实施时以后半段为准：**翻档那一层是定时任务专有的，不进 core。**

### 12.2 core 有一条结构性约束，§4 没写

**直接碰文件系统的代码只许出现在 `src/store/local/` 与 `src/node/`**
（`.eslintrc.cjs` 的 D4 + `test/store/persistence-boundary.test.ts` 两层落地）。

于是 health 的落点是**两处**不是一处：`record` / `verdict`（纯的，只用 `node:path`）
进 `src/health/`，读盘那一半进 `src/node/health-probe.ts`，由 `@topos/core/health`
这个子入口把两半一起转出。

### 12.3 `readHealth` 的 `isProcessAlive` 改成必填——这是实施期的一条新裁决

本仓有两条**方向相反、各自都对**的 pid 判据：`host/process-alive.ts` 把 `EPERM`
当"活着"（防的是误杀活锁），`daemon-endpoint.ts` 把它当"陈旧"。core 挑一条当缺省
就是替调用方选边；core 自带一份则是**全仓第四份同样的十行**，正是那几处注释点名要
防的事。**两个组合根各把自己那条明写出来。**

### 12.4 §8.1 那条验收判据写错了

原文：「改完之后 `grep '定时任务|automation'` 只许命中 `preapproval` 这个词本身」。
**`preapproval` 根本不含那两个词**，这条字面上不可能达成。

正确的判据分两半：

1. **注释里指名道姓的领域词要清掉**（"只能在「定时任务」里改"这种点名桌面页面的话）。
2. **`topos-automation design §3.3` 这类变更单引用留着**——core 里引 openspec 变更单
   是既有惯例，同形态引用覆盖八个变更单（`topos-observability` 7 处、`topos-artifacts`
   3 处……）。只抹掉 automation 那几条，等于为了过一条 grep 砍掉可追溯性，且与
   `loop/pipeline.ts:214` 里同样的引用自相矛盾。

### 12.5 §2 里"app 白名单四项"的前提已过期

实际 `test/package/core-from-src.test.ts` 的 `SRC_OF` 是**五项**，第五项就是裸包名
`@topos/core`——但注释写明**它只给用例**，`src/` 那一侧仍由 ESLint 与
`dependency-audit.test.ts` 各挡一遍。**结论不变**（`summon-catalog.ts` 在 `src/`，
只能引 `/protocol`），前提要更新。

### 12.6 `SummonRef` 那条裁决**运行期杀不死**，判据必须挪层

变异检验实测：把两个中转站换回"照抄一份同形状的声明"，host 10/10、app 105 条**全绿**，
`typecheck` 也过。原因是结构性的：`SummonRef` 是类型，运行期被擦掉；结构类型下抄一份
仍然处处可换，编译器永远不红；`SUMMON_KINDS` 结构相等，`toEqual` 也分不出。

守它的判据因此挪到两层：**值的同一性**（`expect(SUMMON_KINDS).toBe(coreSummonKinds)`，
`toBe` 不是 `toEqual`）+ **源码断言**（本文件里不存在第二份 `interface|type
Summon(Ref|Kind)`）。跨包扫描做不到（包边界），所以两个包各一份。补完重放同一个变异：
host 红 2、app 红 1。

### 12.8 §2 / §3 落地之后的四处校准

1. **`automationStoreFor` 不留 host**（原计划留）。它的键从前是
   `WeakMap<ToposHost, AutomationStore>`；§5 那四件工具走 `ToolExtension`，插件包够不着
   `ToposHost`，命令行那个组合根压根没有它。而这个缓存不是省开销——`wiring.ts` 自己写着
   它是为了让 `claimRun` 的**进程内串行队列只有一条**，工具那侧另造一个 store 就把"同一个
   窗口只认领得到一次"破了。改成 `WeakMap<ProcessContext, Map<userId, AutomationStore>>`
   （`ProcessContext` 上没有 `userId`，键必须是两者的组合），host 留一个薄封装。

2. **翻成四档那一层也进插件包**（§4.2 写的是"两个组合根各写一次"）。那句话的前提是当时
   没有第三个地方可放；§12.7 把文案挪进插件包之后有了。组合根手里剩下的仍是真正各不
   相同的两件：pid 判据与探针怎么装。

3. **`missed.ts` 对 `AutomationStore` 的引用跨了半个包**：它在 `.`，store 在 `./node`。
   走 `import type`（编译后整条擦除，两道护栏都只拦值导入）。另一条路是在 `.` 里另抄一份
   两个方法的接口，代价是同一个契约有两处声明。

4. **§2.4 那条"接缝类型随 loop 进插件包"落地形态不同**：`loop.ts` 上那两个接缝本来就是
   它自己声明的，跟着文件一起过去了；`dispatch.ts` / `outcome.ts` 里没有第二份接缝类型
   可搬，两份整份留 host。

### 12.7 **core 的 health 里躺着七条领域文案——这是本轮制造出来的**

`core/src/health/index.ts:25` 自己写着：

> core 只交判据——**它不认识"定时任务"这个词，也不该认识**。

而隔壁 `verdict.ts` 有 **7 条**把这个词硬编进去的**用户可见文案**
（`ON_DEMAND_CONSEQUENCE`、`HEALTHY_BASE`、`DETAILS` 那四档、`exitedDetail` 的开头）。
同一个目录里的自相矛盾，且它们不是注释，是给用户看的话。

**跳闸用例扫不到它**——那几份只扫内置提示词节与内置资产，不扫 `src/`。所以它不会红，
只会让 core 在下一个人读它时自称领域无关而实际不是。

**归宿：跟着「翻成四档」那一层走，最终进 `@topos/plugin-automation`。** core 的
`HealthVerdict` 只交判据与事实（哪一档、哪几个时刻），把判据翻成用户读得懂的那句话
是**定时任务这个能力块的词汇**，两个组合根都从插件包引同一份，不各写一份。

**这一条排在 §2 搬家里做**（tasks 2.8），不单独走一个中间态——现在挪回 host、
§2 再挪进插件包，是白搬一趟。

### 12.9 §7.5 与 §4.1 落地的裁决冲突——**取后者**

§7.5 写「照 `use-mcp.ts`，不启用就返回 `undefined`」；而 §4 落地时写进
`host-capabilities.ts` 的注释是「**关掉之后界面一点都不空：那一页照常列得出已建的
任务，只是不再有新的触发被交付**」。两句话给的是两种界面。

**取后者**，两条理由：它更晚、更具体到这一页；而且 §7.5 那种形态会把「没连上宿主」
与「已停用」糅成一档——`useMcp` 不必分是因为它关着时整块管理端口缺席，而定时任务
这一页关着时**照样有内容要画**。

**判定因此比 `use-mcp` 多问一句「表上有没有这一行」**：
`capabilities.some(id === 'automation' && enabled)` 够判"开着"、**不够判"关着"**
——空表有两种来路（还没连上宿主、老宿主不回 `capability.list`），两种都不是"用户
关掉了它"，而那句话用户去插件页一看就能证伪。`useAutomation` 的 `capabilities`
参数因此**刻意不给缺省**：给 `[]` 缺省的话调用点漏传不报错，而漏传的现象恰好是
"永远不下结论"。

### 12.10 合并镜像暴露出一处真 bug

`app/src/automation-commands.ts` 的 `asTaskFields`——**那条要写回文档的路**——用的是
列表那一层宽松的 `asCadence`，任何 `number` 都被当成一周里的那一天。一份手工改坏、
写着 `weekday: 9` 的文档，**用户打开再保存就被静默写成周日**，而那个文件自己的注释
写着「这一层比列表那一层严得多，而且必须严」。

换成插件包的真类型之后 `Weekday` 是闭集，**编译器当场把它报出来**。这是 §3 那句
「类型漂移编译器管得了，行为漂移管不了」最直接的实证：这份镜像存在期间，那道本该
严的闸一直是松的，而没有任何一处会说。

### 12.11 还剩三份欠账，都不在本轮范围里但要记下

1. **`app/src/automation-view.ts` 是第三份镜像**（`AutomationTrigger` / `AutomationCadence`
   / `AutomationApprovedMode` / `AutomationMissedRuns`），文件头自陈「刻意的镜像」，
   还指着 `packages/topos-host/src/automation/` 那个**已经搬走的路径**。它比另外两份
   好办——那是"只镜像界面真的要画的那几栏"的**投影**，不是全量副本，合不合并是另一
   个判断。
2. **`app/test/package/core-from-src.test.ts` 的 `SRC_OF` / `SUBPATHS_OF` 没跟上**。
   那两张表正是"别名真的指到 src"的机检，而 `SUBPATHS_OF` 的注释甚至点名警告过
   `/node` 排在后面会被吃掉。同一条判据暂时写成了 `test/automation-plugin-entry.test.ts`，
   等那两张表下次动时并进去、该文件随之删掉。
3. **`AutomationField.tsx` / `AutomationSchedule.tsx` / `AutomationSaveReceipt.tsx` /
   `AutomationSection.tsx` 在 `affected-test-scope.mjs` 上仍未登记**，改它们仍会撞门禁。

另有一条**既有欠账，不是本轮引入的**：`App.tsx` 单独改会被门禁挡下——把它放进
`INTENTIONAL_FULL_COVERAGE_FILES` 会让 `tools/affected-tests.test.ts` 红，因为那份
用例把它当作"未分类界面文件"的样板逐字钉着。
