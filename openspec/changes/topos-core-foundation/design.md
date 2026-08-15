## Context

**本文件是 Topos 全项目的总体设计**，后续各阶段 change 的 design 引用此处，不重复。

Topos 是自研的通用 agent 运行时。NSlide 是它的第一个消费者，但包内**不含任何 NSlide 领域知识**。目标是对齐 Claude Agent 的能力面：沙箱、审批、多 agent、长程任务、分级记忆、上下文压缩、多模态、插件生态、可观测性。

诚实前提：这是**多阶段、跨月的工程**，不是一个可 archive 的 change。对照物 DeepSeek Harness 有 100+ 包。本 change 集按阶段切分，每阶段独立可验收。

## Goals / Non-Goals

**Goals**

- 通用：配置模型即可运行，与宿主业务解耦，可独立发布。
- 安全优先：沙箱是地基而非补丁；高风险操作经用户审批；凭证不下发给 agent。
- 长程稳定：工作项、记忆、压缩、恢复，为跨小时任务设计。
- 可观测：每次模型调用一个 span；对话历史落 jsonl。
- 可扩展：三方插件进程外运行，manifest 声明能力。

**Non-Goals（全项目级）**

- 不引入任何 agent / graph / chain 编排框架。**API 客户端与终端渲染库不在此列**——禁的是规定 agent 怎么想的东西，不是所有第三方依赖。模型接入用官方 SDK（见 `topos-agent-loop` D3.5），命令行 TUI 用 ink（见 `topos-cli` D2.5）。
- 不把三方插件跑在主进程内。
- 不做分布式调度与队列。

## 全项目架构

### 1. 包划分

```
packages/topos-core/          # 协议 + 运行时（核心）
  src/protocol/               #   零依赖，前端与 CLI 可直接引入
  src/registry/               #   能力接缝与三域事件
  src/session/                #   append-only 日志与投影
  src/store/                  #   分片式持久化
  src/prompt/                 #   分节式系统提示词
  src/loop/ src/model/ src/tools/ src/security/ src/exec/  # 后续阶段
packages/topos-cli/           # 命令行工具：协议的第一个消费者
```

`topos-cli` 存在的意义不只是好用——它是**协议设计的验证器**。CLI 两天能接完，等 Web 全接完才发现协议不对，代价是两端返工。

### 2. 作用域四层

```
user (身份、长期记忆、偏好)
 └─ workspace (文件根 + 技能 + 专家 + 记忆命名空间 + 沙箱边界)
     └─ session (对话日志 jsonl + 会话记忆 + 工作项)
         └─ run (一次任务 + span 树)
```

**`workspaceRoot` 就是 `SandboxPolicy.workspaceRoot`**——工作区切换即沙箱边界切换，两者是同一个事实，不允许存在两份配置。session 的 cwd **不可变**，否则 agent 可以先 `cd` 再让边界跟着走。

**`workspaceRoot` 指向 `<wsid>/files/`，不是 `<wsid>/`。** 这一条是安全边界而非组织偏好：若取整个 `<wsid>/`，agent 就能改写自己的 `skills/`、`memory/` 与 `sessions/*.jsonl`——直接击穿「会话日志是唯一真相来源」。日志、记忆、技能必须在 agent 可写范围之外。

**路径判定只是第一道防线，不是边界本身。** 判定与实际使用之间存在时间窗（TOCTOU），真正的强制必须靠内核机制（Landlock / Seatbelt / 受限令牌）。任何「路径检查通过了所以安全」的推理都是错的。

`AGENT_HOME` 布局：

```
<AGENT_HOME>/
  users/<uid>/
    profile.json
    memory/*.jsonl
    workspaces/<wsid>/
      workspace.json
      files/                      # ← 沙箱 workspace-write 的根
      skills/<name>/SKILL.md
      workflows/<name>/WORKFLOW.md
      teams/<name>/TEAM.md
      experts/<name>.json
      memory/*.jsonl
      work/*.jsonl                # workspace 级工作项
      sessions/<sid>/
        events-00000.jsonl        # 分片
        spans.jsonl
        spill/<callId>.txt
  plugins/<pkg>/
```

### 3. 两个文件系统，不能混

|              | `ctx.workspaceFs`                         | `ctx.store`                 |
| ------------ | ----------------------------------------- | --------------------------- |
| 管什么       | agent 可见的工作区文件                    | AGENT_HOME 持久化           |
| 受沙箱约束   | 是                                        | 否                          |
| 需要语义     | 随机读写、exec 位、symlink、rename 原子性 | append、按前缀 list、读整段 |
| 可换对象存储 | **不能**（Bash/ripgrep/LSP 要真文件系统） | **能**                      |

### 4. 能力接缝（seam）

一个 seam 有三个角色：**Service Definition**（声明接口）、**Service Provider**（实现）、**Consumer**（使用，通常是面向模型的工具）。单独一个角色不构成 seam；新增能力意味着三者都设计。

回报：文件系统与子进程 provider 共享同一执行世界，把它们指向远程沙箱，Bash / PTY / LSP 一起跟过去，不需要 fork 任何 provider。

已规划的 seam：`llm` / `workspaceFs` / `subprocess` / `sandbox` / `approval` / `memory` / `spill` / `subagent` / `store`。

**第四个角色：适配层（adapter）。** 三角色模型漏掉了「对宿主平台能力的具体调用集中在哪里」。持久化边界与操作系统边界是**两条不同的规则**，早期把它们合成一条会导致非持久化的 OS 能力（realpath、readlink、进程启动、时钟）无处安放：

| 目录               | 允许                 | 理由                                             |
| ------------------ | -------------------- | ------------------------------------------------ |
| `src/store/local/` | 文件系统读写         | 持久化边界：store 接缝的本地实现                 |
| `src/node/`        | Node 内置能力        | 操作系统边界：路径解析等非持久化 OS 调用的集中点 |
| `src/protocol/`    | **连 `node:*` 都禁** | 零运行时依赖，浏览器可引入                       |
| 其余 `src/`        | 全禁                 | 一切经接缝                                       |

两个豁免不可合并：把 realpath 塞进 `store/local/` 会让「store 是唯一碰盘的地方」变成谎话，还会逼 `src/scope/` 反向依赖 `src/store/`。

### 4.1 组合根

接缝定义了「谁提供什么」，但没定义**谁把它们装配起来**。缺这一节，P3 的循环、CLI、后端适配器会各自 `new` 一套实现，接缝形同虚设。

- **组合根是唯一允许具体化接缝的地方**：它按配置选择 provider（本地盘还是对象存储、本地执行还是容器），装配出一个上下文对象。
- **上下文的生命周期挂在作用域上**。层级错配是长程任务泄漏的主要来源：

  | 层     | 持有                                                                              |
  | ------ | --------------------------------------------------------------------------------- |
  | 进程   | 存储**提供方**、`DocStore`、`BlobStore`、路径解析器、注册表、沙箱提供方           |
  | 工作区 | `EventStore` **实例**（根随工作区变）、`workspaceRoot`、清单快照、memory、library |
  | 会话   | 会话日志、不可变 cwd、流标识                                                      |
  | 运行   | 中止信号、遥测上下文                                                              |

  注意 `EventStore` 是工作区级而非进程级：它的根是 `<ws>/sessions`，注册成进程级单例会让第一个多工作区宿主读到别人的会话日志。进程层只持有**提供方**（按配置选本地盘还是对象存储），实例由工作区层创建。

- **只向上引用，失效向上问**。下层持有上层引用，上层不持有下层集合——于是「忘记从集合里摘掉」这件事不存在。失效判定是「自身或任一上层已失效」，这个传播不需要上层知道下层存在；做成「上层通知下层」就必须让上层持有下层，恰好违反前一条。

  **这条设计有个必须写明的代价**：既然上层不持有下层，那么「忘记释放某个下层上下文」**在任何数据结构里都不显形**——没有集合会因此变长，没有计数会因此不平。宿主若要验收「每轮/每次都释放了」，只能自己开一个观察口把开启与释放记下来，且判据必须是**下层确实进入了已失效状态**，而不是「调用过释放函数」——后者在异常路径上照样记成功。这不是缺陷，是分层设计的固有代价，但使用方需要提前知道。

- **上层失效不级联中止下层在飞的异步工作**，只让下一次断言失败。真正的中止在运行层，谁开的谁关。要「关会话即杀掉在飞的运行」，需要一个不违反上述两条的显式机制。
- **除组合根外，任何模块只接收已装配好的接缝，不自行构造**。这条要能被机检——构造函数不从公开入口导出，加一条扫描源码树的测试限定具体工厂的调用位置（比 lint 的模块粒度更准，且能覆盖动态导入）。

三处布局补充：

- **内容寻址存储放 `<home>/blobs`**，进程级、跨工作区去重。代价是删一个工作区不能顺手删它的对象，回收要靠引用扫描——这是内容寻址的固有取舍，不是疏漏。
- **`<ws>/files/` 由谁物化要明确**。组合根不碰文件系统，`DocStore` 只有文档语义，`workspaceFs` 接缝要到 P3 才有，于是 `workspaceRoot` 当前指向一个可能不存在的目录（边界判定容忍这一点）。在 `workspaceFs` 落地前，第一个写文件的人负责创建。
- **运行标识由调用方传入**，组合根不生成——协议帧里本就带着它，让组合根去 `node:crypto` 生成会给它一个不必要的平台依赖。

### 5. 三域事件

| 域                                    | 语义                     | 用途                     |
| ------------------------------------- | ------------------------ | ------------------------ |
| Session events                        | 追加进日志的**持久事实** | 事实必须在重载后存活     |
| Agent events (`agent/*`)              | 携带活的 agent           | 观察或拦截**在飞**的工作 |
| Capability events (`fs/*`、`tools/*`) | 挂策略与适配器到 seam    | 不 import 循环就能加策略 |

`agent/pre-step`、`agent/request`、`llm/stream`、`tools/pre-execute|execute|post-execute` 是**瀑布事件**（监听器必须调 `next()` 委托），构成拦截器链。审批、压缩触发、工作项注入、异常分级全部挂在这里，**不动主循环一行**。

三条补充规则：

- **会话域禁止瀑布事件**。会话事件是既成事实，允许拦截等于允许「日志里有、现实中没有」——正是 §7 不变量要防的漂移。注册会话域的瀑布事件应当直接报错。
- **`next()` 允许被调用多次且不做记忆化**。重试类拦截器需要这个能力；代价是下游副作用可能重复执行，由拦截器作者负责。
- **瀑布事件名需要一份公共清单**。各处自行声明限定名会因拼写漂移悄悄挂到不同事件上，而机器检不出拼错的名字。清单在循环阶段（P3）随第一批具体事件一起建立。

### 6. 协议

> **v1 已冻结**（主版本 1，次版本 4）。冻结的前提是它被第一个真实消费者完整消费过一次——命令行接入过程中逼出四条增补（文本段显式结束、工具进度、运行开始带运行标识、工具结束带工具名），全部在冻结前落地；随后在真实端点上端到端走通了一次真实审批（允许与拒绝两态）。
>
> 冻结之后：**主版本内只接受次版本增补**——新增事件类型、新增字段、新增枚举值，旧端经逃生舱或「忽略未知字段」安全降级。任何会让旧端解不出、或改变既有字段含义的变更，必须抬主版本。
>
> 冻结不是「不再改」，是「改的代价从此由所有消费者共担」。

传输无关的双向帧。CLI 走 stdio JSON-lines，Web 走 SSE + POST（或 WS），插件走子进程 stdio——**同一套帧**。

```ts
/** v 是 number 而非字面量：解码前它可能是任何值，版本校验必须先于载荷解析。 */
interface FrameBase {
  v: number;
  runId: string;
  seq: number;
  ts: number;
}

type ServerFrame =
  | (FrameBase & { kind: 'event'; event: AgentEvent })
  | (FrameBase & { kind: 'request'; id: string; request: AgentRequest });

/** 两个方向都带 seq/ts：客户端帧在断线重连后同样会重发，服务端需要稳定序号做幂等去重。
    两个方向各有独立计数器。 */
type ClientFrame =
  | (FrameBase & { kind: 'reply'; id: string; payload: ReplyPayload })
  | (FrameBase & { kind: 'interrupt'; reason?: string })
  | (FrameBase & { kind: 'resume'; fromSeq: number });
```

**前向兼容（决策）**：版本拆 `major.minor`。major 不同则拒绝；**minor 不同则接受，且未知的事件类型、请求类型与未知字段一律忽略而非报错**。`AgentEvent` / `AgentRequest` 各带一个逃生舱分支，未知 type 原样保留载荷交给上层。

这条不是可选项：三方插件注定会发出宿主不认识的事件，没有逃生舱就没有插件生态；而没有 minor 语义，两端就无法协商「此处出现未知是合法的」。界面对未知事件降级为一行通用提示，不得崩溃。代价是解码结果的类型不再 100% 精确——这个代价必须付。

`resume` 有两种失败态：请求位置已滚出缓冲（`gap`）、客户端位置超前于服务端（`ahead`）。协议层只负责如实报告，**客户端收到 `gap` 后如何恢复（重建会话还是全量重放）由会话阶段定义**。

提问请求同样需要结局四态的同构物（`answered` / `cancelled` / `unavailable`）。**`unavailable` 一律由运行时产生**——只有它知道是否存在应答通道，宿主不得伪造该状态。

`seq` 单调递增，`resume{fromSeq}` 只补差量。**现状 `run-store.ts` 的 subscribe 是「重放全部再接直播」且无 seq**，断线重连会把文本重复拼接——这是本设计顺带修掉的现存缺陷。

`AgentRequest` 只有两种：`permission`（携带枚举化的 `BoundaryViolation`）与 `input`（提问）。审批结局四态：`allowed-once` / `rejected` / `cancelled` / `unavailable`——`unavailable`（无 UI 可问）是明确状态，不伪装成拒绝。

**三条由第一个真实消费者暴露出的增补**（均属次版本变更，旧端经逃生舱忽略）：

- **文本段需要显式的结束信号。** 界面要把「已完成的内容」冻结进静态区以避免长会话重排，而结束点目前只能靠「消息标识变了」反推；标识本身还是可选的，缺省时连这条线索都没有，只能退到「下一个工具开始」或「运行收尾」这两个次优点。**推断出来的结束点不足以支撑一条架构级的纪律**，必须有显式事件。
- **工具执行中需要进度事件。** 目前只有开始与结束两个点，于是一条跑几分钟的命令在界面上是一整段纯静默——而这恰恰是最需要反馈的场景。载荷为自由文本增量，由工具自行决定发不发（瞬时工具不发），节流由发送侧或渲染侧负责。
- **运行开始事件应携带运行标识。** 帧头有它而事件没有，导致视图层为了同时呈现两者必须跨层去取帧头。冗余一个字段的成本是一次性的，跨层取的成本是持续的。
- **工具结束事件应携带工具名称。** 协议已经为「续传后的消费者可能没见过开始事件」而重复携带了工具类别——**同一理由对名称一字不差地成立**。缺了它，续传后接入的界面只能显示一个无意义的调用标识（实测撞见过）。

**第二个消费者暴露的其余问题，记录在案但不属于协议帧：**

- **运行标识在落盘后就没了。** 帧头与运行开始事件都带它，但两者都是在途的；持久化的会话事件不含运行标识（也不该含）。于是「按运行标识找回现场」这件事，每个宿主都要自建一份索引，且互不相通。这是 `store` 层缺一项运行索引能力，不是帧的缺口——**但越晚统一越贵**。
- **跨度记录至今无人写入。** 布局里有它的位置、遥测有关联键，但全仓没有任何代码产出跨度。现场导出如实报「不存在」而非「零条」，并附一条跳闸测试，等真正开始写时会红。
- **包自身版本未从核心转出**，消费者只能去读清单文件。

### 7. 会话日志：唯一的真相来源

> **模型可见即已记录。** 任何进入模型请求的东西都必须能从日志重建，且有运行时不变量断言这一点。

推论：新增一种模型可见输入 = 新增一个 session event。记忆注入、压缩摘要、工作项注入、系统提示词装配结果，全部适用。

这条把「记忆」从玄学变成工程：**记忆 = 日志的投影函数**。fork、resume、重放、评测、遥测全部从同一条流派生，不会各自漂移。

三条推论，都要能被机检：

- **投影不得凭空添加内容。** 若记忆注入需要一段包裹前缀（「以下是你此前记住的事实」），这段前缀必须写进事件本身，**不能在投影函数里拼**——否则它就是一段模型可见却未被记录的内容，不变量当场破功。同理适用于工作项注入、压缩摘要的说明性文字。
- **压缩摘要是替换而非追加**：摘要事件声明它顶掉哪个位置之前派生出的消息。分层压缩（摘要之上再摘要）天然成立，因为摘要自身也有序号，会被更晚的摘要顶掉。
- **fork 复制种子事件，不用指针。** 指针省空间，但父会话被压缩、归档或删除时子会话历史会跟着塌，与「每个会话都能独立重建自己的历史」直接冲突。代价是长链 fork 的存储放大。

### 8. 存储必须按分片设计

对象存储的追加语义不统一（S3 无 append；OSS/OBS 有 AppendObject 但追加对象有自身限制）。最小公分母是**分片**：

```ts
/** 载荷泛型化：存储只关心「带序号的记录」，不认得会话事件的具体类型。
    否则会话日志要用 store 落盘、store 又要 import 会话类型，必成环。 */
interface EventStore<T = unknown> {
  append(id: StreamId, values: T[]): Promise<{ from: number; to: number }>;
  read(id: StreamId, fromSeq: number): AsyncIterable<StoredRecord<T>>;
  segments(id: StreamId): Promise<SegmentInfo[]>;
}
/** 序号在信封上，不在载荷里——定序权属于存储，载荷不必为它让出字段。 */
type StoredRecord<T> = { seq: number; value: T };
```

`StreamId` 是不透明的键（典型取值是会话 id），刻意不叫 `SessionId`：存储不该认得会话概念。

本地实现用真 append（分片大小设为无限）；对象存储实现按分片滚动。接口一致，现在写本地版不欠债。反之若接口写成 `appendLine(path, line)`，换对象存储时每行都要 read-modify-write 整个对象，直接废掉。

三条边界语义：

- **记录永不跨片**，滚动只发生在两条记录之间——半条记录留在片尾等于整片报废。
- **崩溃恢复容忍末片的最后一行残缺**：进程被杀时唯一可能被撕裂的位置就是最后一次写入的末尾，把它当作正常截断丢弃并从该点续写。**其余任何位置的损坏仍必须显式报错**，不得静默跳过。若不区分这两者，一次撕裂写入就会让整个流永久读不出来。

  **判据是字节层面的**：每条记录以换行收尾，所以「未以换行收尾的最后一行」就是撕裂的形态；一行正常收尾却解不出来，说明那次写入完整落了盘、坏的是内容本身——那要报错。空行同样按损坏处理，不得静默跳过。

  **续写必须就地截断，不能只在内存里记住位置**：追加写会把下一条记录接在半截行后面，于是一次「末尾撕裂」当场变成一处「中间损坏」，而中间损坏按规矩要报错——整条流从此永久读不出来。

  **已知副作用**：因此打开一条撕裂的流会写盘，只读卷上会失败。可行的改进是把截断延迟到第一次写入时，读路径只跳过残缺末行——尚未实现，记录在此。

  **未决**：其余位置损坏时，该位置之前已读到的记录要不要交出去？当前实现是开流即整片扫描，因此末片中段损坏会连它之前的记录一起拿不到。design 只说了「显式报错」，没回答这个问题。

- **一个流同时只有一个写者**。多实例部署下同一流被两个进程写会产生重号，需要外部锁或按实例划分流前缀——这条属于部署约束，不由本接口保证。

存储共有**三个面**，缺一不可：

| 面           | 语义                           | 用途                             |
| ------------ | ------------------------------ | -------------------------------- |
| `EventStore` | 只追加、分片、按序号读         | 会话日志                         |
| `BlobStore`  | 内容寻址、不可变、不透明定位符 | 溢出、附件、产物                 |
| `DocStore`   | **可变的具名小文档**，读改写   | `workspace.json`、`profile.json` |

前两个都不建模「可变的具名文档」：追加流不能原地改，内容寻址的键随内容变化。少了 `DocStore`，配置类文件就只能绕过接缝直接落盘，破坏 D4。

`DocStore` 的故障语义（与 `EventStore` 同等密度，否则规格不平衡）：

- **写入必须原子**：同目录临时文件 → fsync → rename。三步缺一不可——跨设备 rename 会退化成拷贝而失去原子性；不 fsync 则掉电后可能读到空文件；裸覆写会先把目标截断成 0 字节。**配置文件损坏比日志损坏更致命**，日志坏了丢一段历史，配置坏了整个工作区打不开。
- **并发为后写胜**，每次写入整体可见、绝不交织。不做乐观并发：版本令牌在各后端形态不一，本地盘无天然 etag，写进接口会逼每个实现伪造一个，而伪造的令牌比没有更危险。跨进程互斥是**部署约束**，接口谎称能保证，调用方就不会去加真锁。
- **键空间**：不透明键，可分层；越界（`..`、空段、NUL）在任何文件系统访问之前拒绝。
- **`list(prefix)` 的前缀是命名空间，不是字符串前缀**：`list('experts')` 不得带出 `experts-archive/*`——相邻命名空间互相渗透，在配置枚举上等于越权读。递归返回完整键、字典序、前缀不存在返回空集；越界前缀与其他方法走同一套校验，在任何文件系统访问之前拒绝。原子写留下的临时文件按完整形态精确排除，不笼统过滤后缀——让崩溃残留冒充真文档，比漏列一份恰好同名的文档危险得多。

### 9. 系统提示词分节

```
prompts/00-identity.md  10-workspace.md  20-tools.md  30-skills.md  40-safety.md  90-language.md
experts/<name>/50-domain.md
```

```ts
interface PromptSection {
  id: string;
  order: number;
  source: string;
  when?: (ctx: PromptContext) => boolean;
  render(vars: Record<string, string>): string;
}
```

四条必备性质：**热重载**（改 md 不重启）、**装配结果入日志**（否则重放拿不到当时的提示词，归因全假）、**span 记 `prompt.hash` 与各节 source**（否则回答不了「质量掉了是不是因为改了提示词」）、**插件只能声明 order 区间**（不能插到安全节之前，且插件往目录里塞一个低序号 md 与它注册一个低序号必须走同一套校验）。

四条实现纪律：

- **md 里的 `when` 是声明式标志名，不是表达式。** 提示词文件是插件可贡献的数据，支持表达式求值等于开一条从数据到代码的路径。代码注册侧可以用真谓词，文件侧不行。
- **引用未声明的标志要抛错，不得当作 false。** 拼错一个标志名若静默退化，最坏情况是安全约束节整节消失且毫无征兆。
- **`order` 必须在 frontmatter 里显式声明**，文件名前缀只给人看。否则一次重命名就能改变系统提示词语义，而代码审查里只看到一个 `git mv`。
- **指纹覆盖正文与各节来源**，不只覆盖正文——同一段话来自核心目录还是来自插件，是两件不同的事。

包应当自带一套**领域无关**的基础节（工具使用纪律、安全边界、输出语言），宿主可覆盖或追加。不自带会让每个宿主各写一套且质量参差；自带则要把 md 目录纳入发布物。

两条附带约束：

- **自带节的定位依赖「源码与产物到包根层级相同」这一巧合**。若构建改成扁平输出或打成单文件，定位会指错——发布物结构因此是一条需要被测试守住的约束，不是自由选择。
- **同 id 的节冲突时报错，不静默顶掉**。悄悄覆盖是最难排查的一类事故。「宿主可覆盖」当前只做到整目录替换的粒度；要支持逐节覆盖，需要先定义一条明确的 id 优先级规则，而不是让后注册者默默获胜。

### 10. 安全模型（详见 `topos-sandbox`）

- 三后端：Linux `bwrap`+Landlock / macOS Seatbelt(`sandbox-exec`) / Windows ACL 受限令牌
- `SandboxMode` **只管文件效果**：`read-only` / `workspace-write` / `danger-full-access`；网络与进程可见性是独立接缝
- `enforcement: 'full' | 'partial'` 是**被报告的事实**，不是假设
- **fail-closed**：无可用后端抛 `SANDBOX_UNAVAILABLE`，静默不受限透传永远非法
- **基于 shell 命令文本做风险分类是安全剧场**——确认点必须挂在可枚举、不可绕过的边界穿越点上
- 凭证永不进 agent 环境；agent 经 runtime 代理访问宿主 API

### 11. 工作项：一棵树

todo / job / task 是同一棵树，用属性区分而非类型区分。**todo 是工作树在当前会话上的投影。**

```ts
interface WorkItem {
  id: WorkId;
  parentId?: WorkId;
  title: string;
  detail?: string;
  status: 'pending' | 'in_progress' | 'blocked' | 'done' | 'failed' | 'cancelled';
  blockReason?: BlockReason; // 结构化，不是字符串
  scope: 'session' | 'workspace'; // 这一个字段区分 todo 与 task
  assignee:
    | { kind: 'self' }
    | { kind: 'job'; command: string }
    | { kind: 'subagent'; expert: string; mode: 'one-shot' | 'continuable' }
    | { kind: 'member'; member: string }
    | { kind: 'user' };
  required?: boolean;
  needsApproval?: boolean;
  origin: { kind: 'model' } | { kind: 'workflow'; ref: string } | { kind: 'user' };
  sessions?: SessionId[];
}
```

Workflow 是 **markdown 模板**（`WORKFLOW.md`，与 skill 同样的渐进加载），模型据此**实例化一棵子树**；`[必经]` / `[需审批]` / `[专家:x]` / `[并行]` 标记落成 WorkItem 约束字段，由 runtime 强制。Team 是**专家团配置**（`TEAM.md` + 团长 + 成员 preset + 黑板），团长的编排权由工具面强制：成员的 `work_create` 只能建自己的子项且 `assignee` 只能是 self。

### 12. 记忆分级

| 级别   | 存储                                | 写入方式                |
| ------ | ----------------------------------- | ----------------------- |
| 对话   | session log                         | 自动 append             |
| 运行   | spill 文件                          | 工具输出溢出            |
| 会话   | compaction 摘要                     | 压缩时生成              |
| 工作区 | `<ws>/memory/*.jsonl`               | **显式** `memory_write` |
| 用户   | `<home>/users/<uid>/memory/*.jsonl` | **显式** + 用户可编辑   |

v1 零依赖：jsonl + BM25/关键词。**不做「每轮自动 LLM 提取」**——那是成本黑洞，写进去的内容不可预测、不可审计，错了会污染后续所有会话。mem0 作为可选 provider 接在 `ctx.memory` 后面，不做默认依赖（其 TS SDK 默认导出是**托管云客户端**，且需要 embedding 模型，而 Anthropic 无 embeddings API）。

### 13. 可观测性

span 树：`run → turn → step → {llm.call | tool.call → sandbox.confine}`，子代理挂父 span 下。

属性采用 OpenTelemetry GenAI 语义约定（`gen_ai.*`；该约定为 experimental 且已迁至 `open-telemetry/semantic-conventions-genai` 仓库，以彼处为准）。自加：`topos.cache.read_tokens`、`topos.retry.count`、`topos.context.tokens_before|after`、`topos.sandbox.enforcement`、`topos.stop_reason`。

**jsonl 是权威，span 是派生**：span 可采样可丢，日志不能。两者以 `runId`/`turnSeq`/`stepSeq`/`callId` 关联。

### 14. 插件：三层按信任度分

| 层          | 谁写   | 跑在哪       | 机制                              |
| ----------- | ------ | ------------ | --------------------------------- |
| T1 内核扩展 | 自己   | 进程内       | seam registry                     |
| T2 三方能力 | 社区   | **独立进程** | manifest + 协议帧（工具类走 MCP） |
| T3 不可信   | 任何人 | WASM         | 后续                              |

不采用进程内 IoC：**三方插件跑在你的进程里，就等于三方代码拥有你的全部权限**。manifest 静态声明能力，使得权限审计能在**加载代码之前**完成——这是运行时注册给不了的。

### 15. 产物与资料库

运行的价值最终要落在用户能拿到的东西上。三条约束：

- **产物是显式声明的交付物，不是工作区所有文件**。工作区里同时有最终产出、临时脚本、日志、草稿；全部收录会让资料库失去价值。两种产生方式：约定输出目录（轮次结束时扫描，零摩擦）+ 发布工具（带元数据）。不用后缀白名单——误收比漏收更难纠正。
- **发布即快照**：内容写入内容寻址存储，产物自此不可变。工作区文件继续变化不影响它，受限进程也无法篡改它（在沙箱可写范围之外）。
- **资料库对模型可读**：只做陈列的资料库价值有限，用户的真实需求包含「用上次那份东西继续」。检索工具只返回元数据，取回工具才把内容落进工作区。

版本链靠**显式声明**，不按文件名或内容相似度推断——宁可多列，不可错并。协议事件只带不透明定位符，不带下载地址：定位符到可下载形式的转换是宿主职责。预览是接缝，核心不内置任何格式的渲染能力，无提供方时降级为「图标 + 名称 + 大小」且这是可用状态而非缺陷。

## 阶段路线图

| 阶段   | change                                   | 内容                                                                   |
| ------ | ---------------------------------------- | ---------------------------------------------------------------------- |
| P0     | `topos-baseline-eval`                    | 控制变量实验 + 基线数字                                                |
| **P1** | **`topos-core-foundation`（本 change）** | 协议 / 日志 / 存储 / 接缝 / 作用域 / 提示词分节                        |
| P2     | `topos-sandbox`                          | 三平台沙箱 + enforcement 报告 + 两类 stderr 分类                       |
| P3     | `topos-agent-loop`                       | 模型客户端（流式/重试/缓存）+ 循环 + 工具 + 审批 + 异常分级 + 并行工具 |
| P3.5   | `topos-cli`                              | 命令行入口（协议第一个消费者）                                         |
| P3.6   | `topos-artifacts`                        | 产物交付、资料库、预览接缝                                             |
| P4     | `topos-context`                          | spill → compaction（带锁）→ 临近提醒                                   |
| P5     | `topos-work-tree`                        | WorkItem 树 → job → workspace scope + 调度                             |
| P6     | `topos-subagent`                         | one-shot → continuable → quiet/wakeup → 持久枚举                       |
| P7     | `topos-workflow-team`                    | WORKFLOW.md 实例化 + TEAM.md 专家团                                    |
| P8     | `topos-memory-plugins`                   | 分级记忆 + 三方插件运行时 + 多模态                                     |

顺序不可随意调换：没有 job 的生命周期管理就做 subagent，会做出无法枚举、无法取消、崩溃即丢失的僵尸进程；没有 subagent 就做图编排，编排的是空气。

## 本阶段（P1）决策

### D1. 协议子模块必须零运行时依赖

`src/protocol/` 只含类型与纯函数（编解码、校验、版本协商），不 import Node 内置模块——前端要引入它而不能拖进 Node 依赖。构建产出独立入口 `@topos/core/protocol`。

### D2. 不变量断言在开发期强制、生产期可关

`assertModelVisibleLogged()` 在每次组装模型请求前比对「请求内容」与「日志投影」，不一致抛错。生产环境经配置降级为记录 warn + span 标记，避免一个断言把线上任务打死。

### D3. registry 手写，约 300 行，不引 IoC 框架

需要的只有三件事：服务注册与解析、可撤销的注册（disposer）、三域事件分发（含瀑布语义）。等真的要开放三方插件市场时再评估换成成熟 IoC——那时接口已稳定，迁移成本反而低。

### D4. `AGENT_HOME` 本地盘，但一切经 store 接缝

默认 `~/.topos`，可由配置覆盖。**运行时任何地方不得直接 `fs.writeFile` 到 AGENT_HOME**——ESLint 规则强制（禁止在 `src/` 下 import `node:fs` 除 `src/store/local/` 外）。

### D5. 模块行数

每文件 ≤ 500 行（仓库硬门禁）。P1 的划分：

```
src/protocol/{frames,events,requests,codec,version,seq}.ts 各 ~120
src/registry/{registry,events,disposer}.ts                 各 ~150
src/session/{log,derive,invariant,types}.ts                各 ~180
src/store/{types,local/event-store,local/blob-store}.ts    各 ~200
src/prompt/{section,assemble,watch}.ts                     各 ~150
src/scope/{home,workspace,paths}.ts                        各 ~150
```

## Risks / Trade-offs

- **地基阶段没有可演示的产出**：P1 结束时没有任何能跑的 agent。缓解：P3.5 的 CLI 尽早接上，P1 的验收靠单测与一个「回放一份历史 jsonl 并重建模型历史」的集成测试。
- **协议一旦发布就难改**：v1 冻结前必须先被 CLI 真实消费过。因此 P3.5 不可后延到 P4 之后。
- **「模型可见即已记录」不变量会拖慢开发**：每加一种输入都要加事件类型。这是刻意的成本，换的是记忆与重放的正确性。
- **多阶段跨月，需求会漂移**：P4 之后的 change 只写 proposal 骨架，tasks 到临近实施再细化——过早细化必然作废。

## Migration Plan

1. P1 落地，`topos-core` 可被单测与 CLI 引用。
2. P2/P3 完成后，`apps/backend` 增加 `engine: 'topos'` 适配器（另开 change）。**接线前必须先有跨进程的会话写锁**：多实例下同一会话被两个进程写会产生重号，不变量的重读比对只能事后发现，抓不到「两边都写成功但交错」的情形。
3. 黄金集对照 P0 基线，达标后改默认；Claude 路径保留回退。
4. backend 的 `event-mapper.ts` / `harness-events.ts` 在适配器落地后删除；`question-broker` 泛化为 request-broker 复用其 Redis 实现。
