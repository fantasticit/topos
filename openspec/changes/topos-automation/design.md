# 设计

## 一、daemon 是**桌面端**唯一执行者——这个限定词是本轮改过的

三个候选，两个否掉：

- **两个进程并存**（daemon 跑定时、sidecar 跑交互）：**否**。会话锁、模型限流账本
  （`host/rate-limit-registry.ts`）、预算（`host/budget.ts`）、插件授信**全是进程级单例**。
  两份各记各的 → "我只跑了一个任务，配额却少了两份"。会话锁那一层更坏：两个活着的进程
  都合法，`isHolderAlive` 判不出问题，`parent-watchdog.ts` 开头描述的那个最难查故障会从
  偶发变成常态。
- **daemon 只当闹钟**，到点唤起桌面 app：**否**。这把"定时任务能不能跑"重新绑回
  "桌面 app 开着没有"。

### 但"这台机器上唯一"是句假话，本节原先写错了

`@topos/cli` 是**独立的组合根**，自己 `createProcessContext` + `createAgent`，
且 `grep session-lock` 与 `grep RateLimiter` 在 `topos-cli/src` **双双零命中**：
命令行不取会话锁、不限流、不依赖 `@topos/host`。daemon 起来之后，一句 `topos run`
就是第二个执行者——**而上面否掉"两进程并存"用的正是同一条理由**。

**处置：改口，不扩范围。** 说法收缩成"**桌面端**唯一的执行者"，并接受
`topos run` 仍会让账本分叉。理由：把 CLI 也变成 daemon 的客户端要新增一条 CLI→host 的
依赖边，并把"命令行能不能离线单跑"绑死在守护进程上——那是命令行今天最有价值的性质。

**这条认账要落到用例上**：tasks 里"断言不存在第二个持有者"只在 host 包内自证，
不得声称覆盖 CLI。

### 代价：三重保护被拆掉，只补回一条不够

今天的保命逻辑是"壳 spawn sidecar，watchdog 盯着壳，壳没了 sidecar 自己收场"，
外加壳侧的 `supervise` 重启循环（退避有上限、"活够久才算成功"、界面上报 restarting/failed）
与 stderr 转发进 `sidecar.log`（带轮转）。改完之后**这些全部不成立**，替代品见 §2 与 §6。

## 二、单实例互斥、退位时序、自启

### 2.1 互斥不能用 `DocStore`

`store/types.ts` 明写 `DocStore.write` 是「**后写胜（last-write-wins）**」，
`atomic-write.ts` 是"临时文件 + fsync + rename"——rename **无条件覆盖**，它保证的是
"不会读到半截"，**不是**"只有一个写者能赢"。`session-lock.ts` 的 `acquireLock` 是
先读后写，中间没有任何原子性。

开机时 launchd 拉起一个 daemon、同一秒用户点开 app 也拉起一个 → 两个都读到"没有锁"、
都写、都认为自己赢了。

**做法**：用一个真原语——`open(path, 'wx')`（`EEXIST` 即失败）或抢一个固定回环端口。
**并把这条写进 spec**：`DocStore` 上做不到互斥，不要让下一个人再试一次。

### 2.2 退位：写出完整时序，别留一句口号

`main.ts` 的 `shutdownHost()` 是 `close listening → releaseSessionLocks → dispose`，
**它不等在途的运行**（`dispose` 收的是后台进程池与工作区，不是 agent 循环）。
而 `event-store.ts` 的串行化只在**进程内**的队列上，跨进程零保护
（`session-lock.ts` 的注释自陈"EventStore 层没有任何 fencing"）。

于是两个子故障：

- **重号记录**：旧 daemon 已 `releaseSessionLocks` 但在途的 append 还在飞，新 daemon
  此刻取锁成功并写同一条流 → 两边各自的 `lastSeq` 独立计算 → jsonl 里出现**重号行**。
  `loadStream` 不报错，`readRecords` 把两条同号记录都吐出去。**一条只追加的审计链
  就此有两个互相矛盾的版本，而没有任何一处会说。**
- **接管不了**：旧 daemon 卡住（模型请求挂着、退避里）→ 新 daemon 看到 `isHolderAlive`
  为真 → 抛 `SESSION_LOCKED`，而那条消息里的 `owner` 是硬编码字符串 `'desktop-host'`，
  daemon 化之后对用户是假的（且它本来就是内部标识，违反措辞规则）。

**必须定死的四件事**：① 旧 daemon 收到退位请求后**先停止受理新运行、等在途运行结束**
再松锁；② 等待有超时；③ 超时之后是拒绝接管还是 `force`——选**拒绝接管并把情况告诉用户**，
因为 `force` 就是重号；④ 那段窗口里**写权归旧 daemon**，新 daemon 在拿到锁之前一个字节
都不写。

**用例**：杀壳之后旧 daemon 与新 daemon 不得同时对同一条流 append——可测，
断言 jsonl 里无重号。

### 2.3 自启：谁写那个文件比写什么更要紧

`scope/runtime-access.ts` 的 `HOME_ESCAPE_SEGMENTS` 明文挖掉
`Library/LaunchAgents` / `Library/LaunchDaemons` / `.config/systemd/user` / `.config/autostart`，
理由写着「**下次登录持久化执行**」。自启注册写的就是这三处。

**所以：那次写入必须由壳（Rust）执行，不得由 daemon 内任何 Node 路径做。** 否则一次提示
注入就换来登录持久化执行——而那份黑名单存在的全部理由就是这个。

其余三条逐平台的事实：Linux 上没有 `loginctl enable-linger`，systemd user unit 在登出时
就停，无人值守当场失效；`uninstall` 要 launchd `bootout` + 删 plist、schtasks `/delete`、
systemd `disable --now` + 删 unit，**只删文件不反注册会留一个下次登录报错的幽灵条目**；
`grep -rn "launchd\|schtasks\|systemd" packages/*/src` 在源码里零命中，这块是三平台纯新
代码，没有任何现成抽象——按平台拆三个文件 + 一个薄分派，别塞进一个文件（500 行硬顶）。

### 2.5 一台机器一个后台服务，就是宿主那个（实施期补的裁决）

**实施时长出了两套互不知情的 daemon 运行时**，两套各自完整、谁也没接谁——本仓招牌病
（契约只有一侧）的架构级版本。逐条摆开：

|        | `@topos/host`（**留**）                                  | `@topos/cli`（**收编**）                      |
| ------ | -------------------------------------------------------- | --------------------------------------------- |
| 入口   | `bin/topos-host.mjs` → `startFromArgv` → `startDaemon()` | `daemon-runtime.ts` 的 `runDaemon`            |
| 记录   | `<home>/daemon.json`（v2）                               | `<home>/daemon/instance.json`（**无版本号**） |
| 凭据   | 一次性引导凭据，兑掉即失效                               | **UUID 长期 `controlToken`，落盘**            |
| 控制面 | 全套（含 `automation.*` 五条）                           | **没有**                                      |
| 心跳   | `<home>/daemon-health.json`                              | 自己另一处                                    |

**壳读的是 `<home>/daemon.json`。** 于是壳拉起命令行那套之后的现象是：**成功 spawn、
子进程打印「已启动」、然后壳轮询 30 秒超时**——比"拉不起来"难查得多。

**裁决**：壳改指 `sidecar/bin/topos-host.mjs`（它本来就在包里，不带参数即可工作）；
命令行那套收编成它的**客户端**（`status` / `stop` 管宿主那个）；
`instance.json` 与 `controlToken` 那条路**整个退役**——一把落盘的长期控制面凭证，
与 §4 的裁决直接冲突。

**顺带回退一条走错的修法**：曾经把 `@topos/cli` 加进 `SIDECAR_PACKAGES`（+24.1 MB，
大头是 `es-toolkit` 16.9 MB）以为能解决"包里没有命令行"。**前提是错的**——壳该拉的
从来就是宿主那个入口，而它早就在包里。

### 2.4 卸载路径不是可选的

| 命令                     | 干什么                                    |
| ------------------------ | ----------------------------------------- |
| `topos daemon status`    | 在跑吗、pid、版本、**健康判据**、下次触发 |
| `topos daemon stop`      | 停这一次，不动自启注册                    |
| `topos daemon uninstall` | 停掉 **且** 撤销自启注册                  |

**没有卸载路径的自启是流氓软件的定义。**

## 三、预先批准：两处都要改，且上限不是"卡在 workspace-write"

### 3.1 先纠一个我们自己没核对的前提

`workspace-write` 在这个仓里**不等于"工作区"**：

- `node/writable-roots.ts`：非 Windows 返回 **`[homedir]`**；
- `host/run-driver.ts`：把它当 `extraWritableRoots` 传进去；
- `exec/sandbox.ts` 的 `writableRootsFor`：可写集合 = `workspaceRoot` + 临时区 + `extraWritableRoots`。

**所以 macOS / Linux 上 `workspace-write` 放行整个 `$HOME`，且写它不触发审批。**
唯一还会说话的闸是 `boundary.ts` 的 `delete.bulk`，而那条恰好走审批——无人值守时正是
被预批准放行的那条。完整链路：定时任务读到一段提示注入 → `rm -rf ~/Documents` →
`delete.bulk` → 无人可问 → 预批准放行 → `~/Documents` 在可写集合里 → 执行。

**"上限卡在 workspace-write 所以安全"是假的。**

### 3.2 处置：收窄可写集合 + 按 violation 类别放行（两条一起）

- **收窄**：自动化运行**不沿用桌面交互档的 `extraWritableRoots`**。它的可写集合只有
  `workspaceRoot` + 临时区，**不含 `$HOME`**。这把"workspace-write"收回这个词的字面意思。
- **分类放行**：预批准只对特定 violation 类别生效，**`delete.bulk` 一律不放行**。

单独任何一条都有洞：只收窄挡不住工作区内的 `rm -rf`，只分类挡不住逐个文件覆写。

`danger-full-access` 永远要人当场点，且校验闸必须在**任务文档解析层**、fail-closed、
未知值也拒——因为 `exec/sandbox.ts` 的 `isUnrestricted` 下调用方走**显式分支直接启动
原命令行、根本不进接缝**，`assertConfinedPolicy` 沿途一次都不响；而 TypeScript 对一份
手改的 JSON 帮不上忙（`sandbox.ts` 自己的注释就是这么说的）。

### 3.3 `unavailable` 的接入点在 core，不在宿主

本节原先写"宿主拿到它之后怎么办"。**宿主拿不到**：`loop/pipeline.ts` 的 `attempt()` 里，
任何非 `allowed-once` 的结局当场变成一条 `ok:false` 的工具结果，工具根本没执行；
`TOOLS_PRE_EXECUTE` 排在审批之后，且只能 `deny` / `substitute`。

**做法：改 `loop/pipeline.ts` 这个强制点**（因此它进范围）。不选"注入一个自动放行的应答方"
——那是绕过 core 唯一的强制点，且绕过去之后审计分不清是谁放的行：`answeredVerdict` 的
固定文案是「用户本次允许该操作。」，机器放行与人点头在 `ApprovalOutcome` 里**逐字节
不可区分**。

**两条硬要求：**

1. **新增一项 `APPROVAL_CAUSES`** 把"按预批准策略放行"与"人按下同意"分开；
   `SANDBOX_MODE_SOURCES` 同样新增一项，别让 `modeSource: 'approval'` 从此撒谎。
   （由此，proposal 早先"不新造轴"的说法作废：**是新增了一格来源值**，理由是审计要分得开。）

   > **本条早先写着"（协议次版本，规矩允许）"，那是错的——实施时逐条查证否掉了。**
   > `ApprovalCause` 在 `src/session/` 与 `src/protocol/events.ts` 里**零命中**；
   > `ToolCallOutcome.approval` 只在进程内流转，`loop/step.ts` 的 `resultEventOf` 只取
   > `outcome.result` 的四个字段落日志。`SandboxModeSource` 同理：不在
   > `SANDBOX_TELEMETRY_KEYS` 里，`AgentHandle.modeSource` **全仓零消费者**。
   > **两个闭集今天纯粹是进程内类型，不过线也不落盘**，因此协议面一个字节都没加，
   > 也**不该**抬 `PROTOCOL_MINOR_VERSION`——抬它会在 `version.ts` 的变更史里留一条
   > 假记录，而那份变更史的每一条都在论证"老端忽略即可"。
   >
   > **另一处措辞也要纠**：早先引 `SANDBOX_MODE_SOURCES` 的注释「要记进遥测：运维
   > 需要能回答'这次为什么是可写的'」，读起来像是已经做到了——**那是一句尚未兑现的
   > 期望**。`modeSource` 至今没有任何出口。新增 `'preapproval'` 让它**不撒谎**，
   > 但它仍然谁都看不见。接遥测是 §3 之外的既有欠账。

2. **宽松判据必须键在 `decision === 'unavailable' && cause === 'no-channel'` 上。**
   `PermissionAnswer` 的映射表里含 `unavailable` 一项，也就是说一个**活着的**应答方
   也能回 `unavailable`。只看 `decision` 就会把宽松策略接到一条活着的通道上——那正是
   `security/approval.ts` 文件头明文禁止的事。用例守着 `timeout` / `send-failed` /
   `mismatched` 三条一条都不放行。

### 3.4 预批准文档：模型改不到，要落到目录条目上

`runtime-access.ts` 的 `CRITICAL_DIRS` / `CRITICAL_FILES` 今天只有六项
（`bin/` `plugins/` `desktop/prompts/` `users/` `home.json` `config.json`）。
预批准文档若落在 `<home>/users/<uid>/…` 就继承 `users/` 的保护；落在别处就不成立。

**做法**：把键前缀写进 spec，并**为它加一条 `CRITICAL_DIRS` 条目**（或明确论证 `users/`
的继承）。用例断言的必须是**那条目录条目存在**，不是"这次改不动"——后者会因为错误的
理由通过，下一次有人挪个目录就无声破掉。

> 顺带记两条既有欠账（不在本轮范围，但 daemon 化会放大第二条）：
> `~/.topos/capabilities/disabled.json` 与 `~/.topos/locks/sessions/*.json` 都不在保护名单里，
> 今天就是模型可写的。会话锁在 daemon 化之后从"信噪比"升级成"跨进程互斥的唯一凭据"。

### 3.5 与 `topos-sandbox-consent` 的关系

三种寿命，粒度与撤销路径各不相同：

|                | 谁定             | 粒度                | 撤销                   |
| -------------- | ---------------- | ------------------- | ---------------------- |
| 部署默认       | 部署方           | 一次运行            | 改配置                 |
| 会话同意       | 用户当场点头     | 一次调用 / 一条会话 | 会话结束即失效         |
| **任务预批准** | 用户在创建任务时 | **跨会话、常驻**    | 只能在「定时任务」页改 |

第三种是**对那条判据的补充**，不是它的自然用法。

### 裁决（tasks 0.2）：本 change 先落，sandbox-consent 在它之上写

理由是事实而不是偏好：`openspec/changes/topos-sandbox-consent/` 下**只有 `proposal.md`**
——没有 design、没有 tasks、代码一行没动。它是一份未开工的提案，而本 change 正在实施。
让一份已经动工的东西去等一份没开工的，只会让"先后"变成"不做"。

**但先落不等于可以给它添堵。** 那份提案的核心是把 `exec/policy.ts` 从"一次运行解析一次"
改成**逐调用解析**（原话：「`ToolContext.policy` 今天是运行期常量，往里塞一个会变的集合
等于埋一个『同意在下一次运行才生效』的坑」）。因此本 change 有两条自我约束：

1. **不把"一次运行解析一次"这件事焊得更死。** 预批准是喂给既有三来源合成的一个
   `approvedMode`，它对"这次解析发生几次"不表态——`resolveSandboxPolicy` 仍是唯一入口，
   逐调用解析日后要改的仍然只有那一处。
2. **`unavailable` 的处置点写在 `loop/pipeline.ts` 的强制点上，而不是散在各处。**
   sandbox-consent 要在同一条路上补它的提权通道，一个集中的处置点是它能接得上的前提；
   散成几处的话，它落地那天要先把我们这几处找齐。

**若日后两者冲突**，以 sandbox-consent 那条判据为准（「沙箱决定这次运行的默认边界；
用户的一次点头决定这一次调用的边界；除此之外工具面不得有第二套自己的边界」）——
本 change 引入的第三种寿命是**在那条判据之外新加的一格**，不是对它的修正。

## 四、令牌与端口：daemon 化新增的攻击面

`host/token.ts` 今天逐字写着「一次性进程内凭证：**不落盘**」，靠壳读 sidecar 的 stdout
拿到——**这条通道的前提就是"壳 spawn 了它"**。壳不再 spawn 之后，端口与令牌只能落盘。

而这把令牌是控制面全部方法的权限，含 `session.submit`（任意提示词 → 任意工具）、
`model.upsert`（改端点 → 外发密钥）、**`plugin.kernel.approve`（内核级插件授信——那道闸
防的正是"模型给自己装插件"）**、`session.takeover`、`host.shutdown`。

叠加 §3.1：模型的 `Bash` 在 `$HOME` 里可读可写，而**读一律不设防**
（`CREDENTIAL_FILES` 只逐条列了三个文件）。令牌落在名单外 = 模型 `cat` 一下拿到整个控制面。

**最小限度**：落点同时进 `CREDENTIAL_FILES`（挡读）与 `CRITICAL_FILES`（挡写），
权限 0600，并说清**进程重启后令牌换不换、换了之后已连着的壳怎么办**。

## 五、调度：墙钟重判、宽限窗、幂等键

- **每个 tick 按墙钟重新判**，不要"算出下次时刻然后 `setTimeout(delta)`"。理由：Node 的
  定时器在 Darwin 上不计休眠，跨一次合盖会晚若干小时才醒；跨夏令时会漂一小时。
  按墙钟重判是唯一同时解决这两件事的形状。
- **宽限窗**：醒来时刻落在窗口之后 N 秒内仍算"到点"，超出即"错过"。没有这个判据，
  两种合理实现分别导致"永远不跑"和"醒一次跑一次"。
- **幂等键**：`EventStore` 里那条"窗口 W 已触发"的记录**就是**幂等键。
  "单次任务跑完自动停用"在 `DocStore` 上是 read-modify-write（§2.1：无 CAS），
  跑起来了但写回停用前进程没了就会重跑；退位窗口里两个 daemon 也会各跑一次。
- **错过的窗口跳过，不补跑**。补跑会同时撞上并发上限与限流闸，形态是排队雪崩加 429。
- **测试**：`security/deadline.ts` 的 `TimeoutSeam` 是本仓现成的注入范式（全仓
  `grep useFakeTimers` 零命中，注入就是规矩）。但它只表达**相对毫秒**，表达不了
  "本地 09:00"、更表达不了夏令时里重复/缺失的那一小时——**必须再注入一层墙钟 + 时区**
  （或在用例里设 `process.env.TZ`）。这条要写进任务，否则实现者会去 sleep。

## 六、健康判据与监管：watchdog"换主语"补不上这个洞

`parent-watchdog.ts` 说的孤儿形态是「**看起来一切正常**：握着的会话锁 pid 是活的，
`isHolderAlive` 判不出来」。换主语之后，**一个卡死但活着的 daemon 就是同一个形态**。
而 `status` 要连上它才答得出来，卡死的正是它。

更具体：`listen.ts` 里已 listening 之后出错**只写一行 stderr 就返回**——服务停了、进程
还活着。今天靠壳的 `supervise` 兜（sidecar 退出 → 重启），daemon 化之后这个进程不会退出，
**没有任何东西会重启它**。

**必须补的四样**：

1. **健康判据不是 pid 活着**：心跳文件（含最后一次成功调度的墙钟）、以及一条不经主循环
   的存活探测端点；`status` 读的是这两样，连不上时能区分"没在跑"与"在跑但不健康"。
2. **谁重启它**：自启注册那条路（launchd `KeepAlive` / systemd `Restart=`）承担重启，
   退避与"活够久才算成功"由平台机制表达。
3. **拒绝了自启的用户必须有答案**：那种情形下 daemon 由壳按需拉起，
   且**界面上要说清"关闭应用后定时任务不会运行"**——静默不跑是无人值守最坏的失败。
4. **stderr 的落点**：`session-lock` 的强制接管留痕、`held-locks` 的交还失败、
   `listen` 的监听出错**全部只写 stderr**，今天靠壳转发进 `sidecar.log`（带轮转）。
   壳不再 spawn 之后这条线断了，必须自己落一份日志文件并轮转。

## 七、任务定义与运行记录

- **任务定义**落**用户级 `DocStore`**（可变的具名小文档，用户要能直接看、改、删），
  自带一个**可选**的工作区指向。落点见 §3.4 的保护要求。
- **运行记录**落 `EventStore`，只追加，并兼作 §5 的幂等键。

**后果要接受**：改了任务定义，历史运行记录里记的仍是当时那一份，不会被追溯改写。
运行记录是审计，不是配置的镜子。

## 八、资源：闸的排队那一半今天是死代码

`host/budget.ts` 的 `wait()` **全仓零调用者**（这正是 CLAUDE.md 点名的 `orphanJobsOf`
形态），而 `run-driver.ts` 那句 `host.runBudget.acquire();` **返回值被丢弃**。
唯一的预算判定在 `host.ts` 的 `submitToSession`。

**所以调度器必须走 `submit` 那条路**，不能自己进 driver——否则 `running` 会无声地超过
上限。并且要接受这个形态：十条任务同时到点 → 四条在跑、六条排队，**用户当天第一句话
排在它们后面**。"错过就跳过"救不了这个，因为它们没错过，它们在排队。因此还要定一条
**"排队超过多久算放弃"**。

## 九、界面

- **主路由叫「定时任务」**，不叫"任务"——顶栏 `AppTopbar.tsx` 的 `launchpad` 已经是
  「新建任务」，两格并列用户分不清点哪个。
- **一条路由 = 八个编辑点**：`AppPanes` 或 `App.tsx` 的分支 → `nav.ts` 的 `MAIN_ROUTES`
  → `AppSidebar`（三处）→ `AppTopbar` 的 `ROUTE_TITLES` → `live-state.ts`。
  漏掉 `ROUTE_TITLES` 的现象是顶栏空标题。
- 两个页签：任务列表 · 运行记录。**空态是一句说清下一步的话 + 新建入口**，
  不是我们自己编的领域卡片。
- 编辑页：名称 · 工作区（可选） · 提示词 · 模型/技能/专家 · **预批准档** · 触发形态 ·
  生效区间。**没有连接器那一栏。**
- 桌面通知：`tauri-plugin-notification` 已在依赖里。**失败不发**。
- 与 `topos-plugin-surface` 的时序：那份 change 正要把 app 里这批写死的导航/标签表换成
  插件自带清单，两份要说一句谁先。

## 十、退役清单（Wire 阶段要删掉的东西）

- 壳 spawn sidecar 那条路径，以及 `parent-watchdog` 的"父没了就自杀"语义。
- 壳侧 `supervise` 的重启循环（改由平台自启机制承担，§6.2）。
- `token.ts` 那句「一次性进程内凭证：不落盘」的注释与它的 stdout 传递路径。
- `session-lock.ts` 里硬编码的 `owner: 'desktop-host'`（daemon 化之后是假话，
  且它本来就是内部标识，会出现在用户可见的错误里）。
