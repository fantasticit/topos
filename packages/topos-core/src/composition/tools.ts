/**
 * 组合根 · 工具面（运行层）。
 *
 * 工具面挂在**运行**这一层，不在会话层，判据仍是那一条——「换一次 X 需不需要换它」：
 *
 *  - 「先读后写」登记册的生存期就是一次运行（`ToolContext.ledger` 的契约）。挂到
 *    会话上，昨天读过的文件今天还算读过，而文件早就被别人改了；
 *  - 沙箱策略里的模式来自**本次**批准（design D4：一次批准后的提权重试是一次策略更宽
 *    的新调用），会话级的策略表达不出这件事；
 *  - 提问工具带着本次运行的中止信号——挂在会话上，一次运行被取消不会解开另一次
 *    运行正卡着的提问。
 *
 * 反过来，**端口本身全在进程层**（工作区文件、两个子进程运行器），只有实例化出来的
 * 上下文在运行层。这与 `StorageProvider`（进程）之于 `EventStore`（工作区）同构。
 */
import type {
  SandboxEnforcement,
  SandboxExecutionPolicy,
  SandboxMode,
  SandboxModeSource,
  WritableRootsByMode,
} from '../exec/index.js';
import { isConfinedMode, isSandboxError, resolveSandboxPolicy } from '../exec/index.js';
import { homeEscapePaths, runtimeCriticalPaths, runtimeReadableRoots } from '../scope/index.js';
import {
  createAskTools,
  type UnattendedPreapproval,
  type InputResponder,
} from '../security/index.js';
import {
  createDefaultTools,
  createReadLedger,
  createWorkspaceSearchEngine,
  type BackgroundProcesses,
  type SearchCommands,
  type SearchEngine,
  type ShellDialect,
  type Tool,
  type ToolContext,
} from '../tools/index.js';

import type { AgentEventSink } from '../loop/index.js';
import { observedWorkspaceFs, type WorkspaceWriteObserver } from './workspace-write-observer.js';

/**
 * 一条工具贡献拿得到的东西。
 *
 * 与 `RunInterceptorContext` 是同一个形状、同一条纪律：外置的能力块拿到的一律是
 * 装配好的东西，自己造不出任何接缝（`test/composition/seam-construction.test.ts`
 * 那两道闸一个字没动）。
 *
 * ## 什么东西够资格进这张表：**同一性有语义**
 *
 * 流程那一组切这个口子时留了一句话——「**这个清单定不下来，每一组都会各加一个
 * 字段**」。它定得下来，只是判据不是"谁需要什么"，而是这一条：
 *
 * > **重新造一份就会错的东西才进来。** 其余一律不进。
 *
 * 照这条判据把四组真实需求逐个走一遍（这不是推演，是四组各自撞出来的）：
 *
 * | 谁要什么 | 判据 | 结论 |
 * |---|---|---|
 * | 谁都要 `RunContext` | 它就是四层作用域那个唯一的句柄，本来就造不出第二份 | **进** |
 * | 谁都要**本次装配的配置** | 能力块自己那份配置在 `extensions` 口袋里，而口袋挂在配置上；不给它，一条工具贡献就只能靠组合根当场闭包，于是"这次装了什么"在两个扩展面上有两种拿法 | **进**：与 `RunInterceptorContext` / `AgentExtensionContext` 逐字同形 |
 * | 产物要自己的索引句柄 | 那个句柄是插件 owner 的**无状态装饰器**，造两份行为逐字相同；而它的两个入参都从 `run` 与配置够得着 | **不进**（已兑现）：产物外置时，装饰器跟着搬进插件 owner 并由那个包自己转出，core 这张表一个字段都没加——加字段意味着**每一次**装配都替所有人算一遍它 |
 * | 「新建专家」工具要**后绑定的** `knownToolNames` | 这是**时序**问题不是同一性问题（`createToolSuite` 里那个 `let assembled` 闭包）。而工具贡献本来就**排在整张表的最后**求值，一个 thunk 字段是纯增量、不破坏任何已有贡献 | **暂不进**：专家已裁决不外置，今天零消费者，按「不写投机性代码」不加。要加的那天判据是"某个外置块贡献的工具要按本次装配的**工具全集**做校验" |
 * | 按白名单决定贡献什么的工具贡献要**本次运行的专家白名单** | 「这次运行的专家允许哪些工具」零插件时也成立；出口裁剪只按工具名裁，一件代表一组名字的工具只能由贡献方读白名单、自己交出相应的那一件。白名单住在 `AgentConfig.expert` 上，工具面这一层不认识专家；由 `createAgent` 经 `createToolSuite` 的第三个参数递进来、只此一条读法，贡献方不必认识配置形状 | **进**（`expertToolNames`） |
 * | 若干插件要 claim 源 / 收场钩子 / 装配期工具贡献 | **范畴错**：这三样活在 `createAgent` 里，而 `createToolSuite` 跑在它之前；一条工具贡献的返回类型是 `readonly Tool[]`，它表达不出"注册一个收场钩子" | **不进**：它们要的是**另一个接缝**（`createAgent` 那一层的扩展点），不是把这张表撑大 |
 *
 * 于是"每一组各加一个字段"这件事不会发生：**四组里只有一组真的往这里加了东西**，
 * 另外三组分别落在"转出一个装饰器"、"等到有消费者"、"那是另一个接缝"上。
 * `test/composition/tool-extensions.test.ts` 有一条跳闸把字段表钉死——多一个没在
 * 上表里报备过的字段就红，逼着下一个人来这里把它的判据写清楚。
 *
 * ## `workStore` 这个字段去哪了
 *
 * 它此前在这里：core 在 `createToolSuite` 内部造出条目存储、包两层，再顺着这张表
 * 递给贡献方。那条路要求 **core 认识 `WorkStore` 这个领域类型**；能力已经外置后，
 * 留着它等于让 core 为了一个字段依赖具体 owner，方向是反的。
 *
 * 同一性的要求一个字没变，换了个人回答：`workStoreFor(run, config)` 由那个包**按运行
 * 记忆一份**，谁问都是同一个实例（理由写在它自己的文件头）。于是这张表上少一个字段，
 * 而"两份基线互不知情"那条后果由拿得到 `run` 的**任何一方**自己避免，不必经过 core。
 */
export interface ToolExtensionContext {
  readonly run: RunContext;
  /**
   * 本次装配的配置。能力块从 `config.extensions[自己的键]` 取自己那份，
   * **core 一个键都不解释**。
   */
  readonly config: ToolSuiteConfig;
  /**
   * 本次装配**最终**有哪些工具名。**thunk，不是数组**：这张表装完才知道答案，
   * 而工具贡献本来就排在整张表的最后求值——现算一份交出去，得到的只会是空表。
   *
   * 加它的条件此前写在这条注释里：「等真有消费者时再加」。消费者到了——
   * 插件里新建专家的那件工具要按"本次装配注册了哪些工具"校验新专家的
   * 白名单（只能收窄，不能凭空长出能力）。它此前住在 core 的管理工具里，
   * 那个 `let assembled` 闭包就在隔壁；搬出去之后它够不着，而没有它的后果是
   * **每一次新建专家都报「这个工具不存在」**。
   *
   * 返回的是**专家白名单可以写的名字**（`expertWhitelistNamesOf`），**不是工具表**：
   * 工具名加本次配置的 `expertWhitelistVocabulary`。校验新专家的白名单要认的正是这一份。
   */
  knownToolNames(): readonly string[];
  /**
   * 本次运行生效的专家白名单（`AgentConfig.expert.toolNames`，由 `createAgent` 递进来）；
   * 没有白名单（不裁剪的那一档，或单独装配工具面）
   * 时为 `undefined`。
   *
   * 名字是**解析之后**的那份：通配已按解析时认得的名字（`knownToolNames` 那一份）展开、
   * 命令工具的另一种拼法已换成注册名；不含 `optionalExpertToolNames`。
   *
   * 给「按这次运行允许什么来决定贡献什么」的贡献方用：出口裁剪只按工具名裁，一件
   * 工具若代表的是白名单里写的另一组名字，贡献方在这里读白名单、自己交出相应的那一件。
   * 零插件时它同样成立——「这次运行的专家允许哪些工具」本来就是运行的事实。
   */
  expertToolNames(): readonly string[] | undefined;
}

/**
 * 扩展声明的「专家白名单里可以写、但不是工具名」的名字。
 *
 * 只进白名单校验（`resolveExpertConfig` 的 `knownToolNames`）与通配展开，**出口裁剪不认
 * 它们**：这些名字最终落到哪件工具上，由声明它们的扩展经 `expertToolNames()` 自己决定，
 * 并把那件工具的名字放进 `optionalExpertToolNames`。thunk：答案可能在装配期才定。
 */
export type ExpertWhitelistVocabulary = () => readonly string[];

/**
 * 一张工具表上**专家白名单可以写的全部名字**：工具名加配置里各扩展声明的词表，去重、保序。
 *
 * 校验专家白名单（`resolveExpertConfig` 的 `knownToolNames`）要用这一份；只用工具名会把
 * 扩展声明认得的名字判成「声明了未注册的工具」。
 */
export function expertWhitelistNamesOf(
  tools: readonly { readonly name: string }[],
  /*
   * 收整份配置而不是 `Pick` 那一个字段：后者让 `{}` 也编译得过，校验方漏传配置时
   * 词表静默丢失，写了扩展名字的专家整个起不来，而类型检查一声不吭。
   */
  config: ToolSuiteConfig,
): readonly string[] {
  return Object.freeze([
    ...new Set([
      ...tools.map((tool) => tool.name),
      ...(config.expertWhitelistVocabulary ?? []).flatMap((names) => names()),
    ]),
  ]);
}

/** 一条工具贡献。装配之后求值，返回这次要追加的工具（不装即空表）。 */
export type ToolExtension = (context: ToolExtensionContext) => readonly Tool[];

import { assertActive } from './lifecycle.js';
import type { ProcessContext } from './process.js';
import type { RunContext } from './run.js';
import type { ModelModality } from './model-profiles.js';

export interface ToolSuiteConfig {
  /**
   * 主模型档案的输入模态（`ModelProfile.inputModalities`），由组合根从这次运行选中的档案
   * 原样带下来。含 `image` 即 `ToolContext.imageInput`：`Read` 对图片返回图像附件、循环
   * 随请求发出图像。缺省按纯文本处理。
   */
  readonly modelInputModalities?: readonly ModelModality[] | undefined;
  /**
   * 部署默认的沙箱模式。**必填**：缺省本身就是一个安全决定，
   * 库替部署方选一个等于把安全等级藏进依赖里（`resolveSandboxPolicy` 同规矩）。
   */
  readonly deploymentMode: SandboxMode;
  /**
   * 本部署要求的执行完整性。**必填、无缺省**：缺省成 `partial` 等于替部署方
   * 选了「接受降级」，缺省成 `full` 会让 Windows 上任何命令都跑不了。
   */
  readonly requiredEnforcement: SandboxEnforcement;
  /** 会话日志里记录过的模式。 */
  readonly sessionMode?: SandboxMode | undefined;
  /** 用户**本次显式批准**的模式，优先级最高。 */
  readonly approvedMode?: SandboxMode | undefined;
  /**
   * **无人值守时的预先批准**（调用方在任务定义里定下的那一份）。
   *
   * 只能由 `parseUnattendedPreapproval` 造出来——那道闸 fail-closed，拒
   * `danger-full-access`、拒未知值、拒未知 violation 类别。**给了它就意味着
   * 这一场没有人可问时仍会有动作发生**，因此它同时触发可写集合的收窄
   * （`resolveSandboxPolicy` 里那条分支），而不是只放宽一处。
   *
   * 缺省即"这一场没有预先批准"，与今天（无人可问就停住）一字不差。
   */
  readonly preapproval?: UnattendedPreapproval | undefined;
  /** 模式之外逐条列名的额外可写根（如受限派生运行的状态目录）。 */
  readonly extraWritableRoots?: readonly string[] | undefined;
  /** `extraWritableRoots` 中必须持续严格位于工作区内的 owner 派生落点子集。 */
  readonly workspaceConstrainedWritableRoots?: readonly string[] | undefined;
  /** owner 落点创建时冻结的 canonical 工作区身份。 */
  readonly workspaceConstrainedRootIdentity?: string | undefined;
  /**
   * 按沙箱档位分好的额外可写根；本层在解析出最终模式之后选档。主运行走这一格，
   * 与上面三格互斥（同时给构造期抛）。
   */
  readonly extraWritableRootsByMode?: WritableRootsByMode | undefined;
  /**
   * 数据根（`.topos`）里**开放给模型写**的那几个目录，如桌面宿主的某个数据子目录。
   *
   * 由宿主给而不是这里派生，理由与目录名的归属一致：`<home>/desktop/...` 下的某个目录名
   * 名字是宿主自己的，核心不认识它。核心管的是
   * **判定**——`assertRuntimeWriteAccess` 会在构造期拒绝任何把捆绑的 Node、插件
   * 产物、会话日志或明文密钥圈进来的根，因此"宿主随手给一个 `<home>`"当场就炸。
   *
   * **缺省不给即那条路一律拒绝**（fail-closed）。这条路**不进沙箱的可写根**：
   * `Bash` 里的 `rm` 走的是 `extraWritableRoots`，两者刻意分开——把这类目录一并
   * 交给受限进程，等于用一个只为写 JSON 开的口子换来一整片可被 `rm -rf` 的目录。
   */
  readonly runtimeWritableRoots?: readonly string[] | undefined;
  /**
   * 已启用插件声明的数据用途（名词短语），由组合根汇总后给；core 只把它转给工具面，用来说明
   * 「受保护目录」里还放着什么。缺省即中性文案。
   */
  readonly runtimeStoragePurposes?: readonly string[] | undefined;
  /**
   * `Bash` 子进程的**完整**环境变量表，缺省空表。
   *
   * **不隐式继承宿主进程**：合并等于把宿主的一切（含凭证）默认交给受限进程，
   * 而这条泄漏路径不会有任何测试变红（`topos-sandbox` D10）。
   */
  readonly env?: Readonly<Record<string, string>> | undefined;
  /** shell 的 argv 前缀，缺省 `['/bin/bash', '-c']`。含登录标志时构造期即拒绝。 */
  readonly shell?: readonly string[] | undefined;
  readonly timeoutMs?: number | undefined;
  readonly searchCommands?: SearchCommands | undefined;
  /**
   * 本主机的平台标识，缺省 `process.platform`。
   *
   * **做成参数是为了可测**：查找实现的选择是按平台分的岔，而单测跑在 macOS 上。
   * 只读真实 `process.platform` 的话，「Windows 上不许 spawn `/usr/bin/find`」
   * 这条判据在 CI 与开发机上永远走不到，等于没有（`topos-windows-runnable` D-W3）。
   */
  readonly platform?: string | undefined;
  /**
   * `false` 表示**不装 `Bash`**（`topos-windows-runnable` D-W5）。缺省装。
   *
   * 部署方在本机沙箱不可用时用它降级：装上等于给模型一条必然以 `never-ran`
   * （终止整轮）收场的路，而它手上其实还有读写与查找。**由部署方显式关**——
   * 库不替它探测，探测结果怎么解读是宿主的事（还要配一句说得出下一步的话）。
   */
  readonly bashTool?: boolean | undefined;
  /**
   * 长驻进程的**会话级**注册表。不给即整条后台的路不装（降级明确，不是错误）。
   *
   * **必须比运行长命**，因此只能由宿主按会话给：这一层每轮新建一份，而"起个开发
   * 服务器"的全部意义就是活过这一轮。宿主那边的池子见 `topos-host` 的
   * `background-pool.ts`，形状照 `MemberRegistryPool` 抄——那一份是被用户实测
   * 逼出来的（「主会话会主动停止，导致派出去的成员全部被杀了」）。
   */
  readonly background?: BackgroundProcesses | undefined;
  /**
   * 工作区文件落盘之前的观察者（`workspace-write-observer.ts`）。宿主据它按轮留下改前内容；
   * 不给即写入路径一字不变。
   */
  readonly workspaceWriteObserver?: WorkspaceWriteObserver | undefined;
  /**
   * 命令工具讲哪种方言。缺省按 `platform` 取（win32 → PowerShell）。
   *
   * **跟着解析出来的壳走，不跟着平台走**（`topos-windows-runnable` D-W1）：
   * 有人在 Windows 上把 `TOPOS_SHELL` 指到 `bash.exe`，工具就该叫回 `Bash`。
   * 宿主拿 `resolveAgentShell().dialect` 填这一项。
   */
  readonly shellDialect?: ShellDialect | undefined;
  /** 提问应答通道。**不给即不注册 `ask_user`**（design D5 / D7）。 */
  readonly ask?: InputResponder | undefined;
  readonly askTimeoutMs?: number | undefined;
  /**
   * 整体替换内置工具表。给了就完全不装内置工具——这是「宿主要全权限」时的正路
   * （design D5：部署方确实要全权限时由宿主注册自己的工具）。
   */
  readonly tools?: readonly Tool[] | undefined;
  /** 追加在工具表之后的宿主工具。与 `tools` 正交，两者都给即「自己的表 + 追加」。 */
  readonly extraTools?: readonly Tool[] | undefined;
  /**
   * 能力块贡献的工具。与 `extraTools` 的差别只有一条，而那一条是要害：
   * **它在装配之后才求值**，因此拿得到这次装配的 `RunContext` 与整份配置。
   *
   * 为什么非要多这一个字段（`topos-pluggable-core` 第 1 期实测出来的）：`extraTools`
   * 是**入参**，组合根要造它就得在 `createToolSuite` 之前把工具全造出来，而一个要写
   * 条目的工具此刻还拿不到 `run`——它能拿到的只有自己另造的一份存储，而两份存储
   * 各写各的，后果不是报错：是领域增量少发一帧，界面上的任务列表要等下一次
   * 领域工具调用才追上。发布增量的职责属于贡献方，core 不静态指向它的实现文件。
   *
   * 复用 `extraTools` 而不是新开一个字段也不行：`promptFlagsOf` 要**枚举**它的名字
   * 来判插件标志，把它变成函数就等于让那个判定当场瞎掉。两件事，两个字段。
   */
  readonly toolExtensions?: readonly ToolExtension[] | undefined;
  /**
   * 扩展声明的专家白名单词表（`ExpertWhitelistVocabulary`）。由插件在运行附件里追加，
   * 随 `...base` 传给派生运行；校验白名单的一方经 `expertWhitelistNamesOf` 取用。
   */
  readonly expertWhitelistVocabulary?: readonly ExpertWhitelistVocabulary[] | undefined;
  /**
   * 能力块自己的装配配置。**core 一个键都不认识**，只负责原样带到它该到的地方。
   *
   * ## 为什么非要有这么一个口袋
   *
   * 工具那一半不需要它：`toolExtensions` 是组合根**当场造的闭包**，配置可以直接
   * 闭进去。而**拦截器不行**——它注册在进程级的表上，一次注册服务所有运行，
   * 因此"这次运行按什么阈值压缩"只能随本次运行的配置走。而这类配置确实是逐运行
   * 变的：上下文上限取自本次挑中的模型档案（`contextWindow`），换个档案就是另一个数。
   *
   * ## 为什么是不透明的 `unknown`
   *
   * 写成具体类型就等于把 `MemoryConfig` / `AgentContextConfig` 这些能力块的形状
   * 重新请回 core——那正是本次改造要去掉的东西。校验归拿它的人做：能力块自己
   * 认得出自己的键，也只有它知道那份配置该长什么样。
   *
   * ## 键怎么取
   *
   * 与扩展事件同一条规矩：带命名空间（形如 `<owner>.<name>`），
   * 由能力块**导出成常量**，组合根引那个常量而不是抄一遍字面量。
   *
   * **随 `...base` 一层层传下去**：派生运行与组内成员因此与父代理拿到同一份能力配置，
   * 与 `rateLimiter` 同一条路。
   *
   * ## 裁决：**不配 `mergeExtensions`，也不改成数组形态**
   *
   * 提出的问题是真的：`AgentConfig` 是靠若干次 `...` 展开拼起来的，同一个键写两处，
   * 后写的把前一处整个盖掉，而**没有任何一处会报错**。本仓已经为这件事栽过一次
   * （`topos-host` 的 `extraTools` 两个互斥分支各写一个，一类工具悄悄消失）。
   *
   * 但两个候选方案都不对：
   *
   *  - **数组形态**（`extensions: [{k: v}, {k2: v2}]`）更糟：取用点从一次查表变成
   *    一次 `find`，而"两份都声明了同一个键时谁赢"这个问题**原样还在**，只是从
   *    对象字面量那种一眼看得见的形态，挪进了一个要读实现才答得出来的地方。
   *  - **`mergeExtensions(a, b, …)`** 只有在它**拒绝重名**时才有价值（那才是要害：
   *    两个包抢同一个命名空间 = 一块能力安静地不装）。而今天没有任何一个能力块
   *    导出"一口气给好几个键"的配置包，重名在结构上发生不了——键全是各包导出的
   *    命名空间常量，组合根写的是 `{ [A]: …, [B]: … }` 这种字面量。为一个当下不可能
   *    发生的冲突引一个帮手，正是 `control/rules/llm-as-dev.md` §2 点名的投机性代码。
   *
   * **落地的做法是纪律，不是帮手**：这个键**只由组合根里的一个函数产出**
   * （`topos-cli` 与 `topos-host` 各有一个 `pluginWiringOf`，`toolExtensions` /
   * `promptContext` 两个键也一并在那里给）。合并因此发生在一个对象字面量里，
   * 一眼看得全，多写一次就是肉眼可见的重复键。
   *
   * **改这条裁决的条件写在这里**：哪天有能力块开始导出多键的配置包（形如
   * `contextExtensions(cfg)` 返回两三个键），就该上 `mergeExtensions`，而且它
   * **必须对重名抛错**，不能是又一次 spread。
   */
  readonly extensions?: Readonly<Record<string, unknown>> | undefined;
  /**
   * 宿主可见事件的出口。**模型客户端、循环与能力块共用它**，顺序即宿主看到的顺序。
   *
   * 它在工具面这一层就要存在，而不是只挂在 `AgentConfig` 上：一次显式发布是模型的
   * 一次工具调用，产物的事件因此必须从工具面这条路发得出去。只在 agent 层接的话，
   * 单独装配工具面的宿主会得到一条"发布了但没人知道"的路径。
   */
  readonly events?: AgentEventSink | undefined;
}

export interface ToolSuite {
  readonly tools: readonly Tool[];
  /** 一次运行一份：登记册与策略都在里面。 */
  readonly context: ToolContext;
  readonly policy: SandboxExecutionPolicy;
  /** 模式是谁定的（批准 / 会话 / 部署默认）。只进遥测，不参与判定。 */
  readonly modeSource: SandboxModeSource;
}

/**
 * Windows 上没有 `/usr/bin/find`，缺省命令那条路是死的，改走 `WorkspaceFs`
 * （`topos-windows-runnable` D-W3）。**这里是唯一把它具体化的地方**——别处
 * `new` 一份，`searchCommands` 这个配置项就成了摆设。
 *
 * 显式命令优先由 `createSearchTool` 保证，这里只管「该不该备一份引擎」。
 */
function searchEngineFor(runtime: ProcessContext, platform: string): SearchEngine | undefined {
  return platform === 'win32' ? createWorkspaceSearchEngine(runtime.workspaceFs) : undefined;
}

/** 方言缺省跟平台走；宿主给了就以宿主的为准（它知道壳解析成了什么）。 */
function dialectFor(config: ToolSuiteConfig, platform: string): ShellDialect {
  return config.shellDialect ?? (platform === 'win32' ? 'powershell' : 'bash');
}

/**
 * 命令工具是否能在这次**最终策略**下启动。
 *
 * 组合根提前算出的 `bashTool` 只代表父运行当时的模式；派生运行与组内成员会清除父运行
 * 批准并收窄策略。这里是最终策略第一次完整出现的地方，因此必须在这里收口一次。
 * 探针只包装 argv，不起进程；除 `SANDBOX_UNAVAILABLE` 外的错误继续留给真实调用显式报告。
 */
function commandToolEnabled(
  run: RunContext,
  config: ToolSuiteConfig,
  policy: SandboxExecutionPolicy,
): boolean {
  if (config.bashTool === false) {
    return false;
  }
  if (!isConfinedMode(policy.mode)) {
    return true;
  }
  const confinedPolicy = { ...policy, mode: policy.mode };
  try {
    run.session.workspace.process.sandbox.confine(['topos-sandbox-probe'], confinedPolicy);
    return true;
  } catch (error) {
    return !isSandboxError(error, 'SANDBOX_UNAVAILABLE');
  }
}

function acceptsImages(config: ToolSuiteConfig): boolean {
  return config.modelInputModalities?.includes('image') === true;
}

function builtinTools(
  run: RunContext,
  config: ToolSuiteConfig,
  policy: SandboxExecutionPolicy,
): readonly Tool[] {
  const workspace = run.session.workspace;
  const runtime = workspace.process;
  const platform = config.platform ?? process.platform;
  const engine = searchEngineFor(runtime, platform);
  /*
   * **这里是唯一把 `.topos` 的读写口子具体化的地方。** 可写根来自宿主的配置，
   * 可读根由它派生（写得进就必须读得出，否则覆盖前的「先读后写」永远过不了）。
   * 两份各算各的，就会出现"写得进却读不到"这种从外面看不出原因的形态。
   */
  const runtimeWritableRoots = config.runtimeWritableRoots ?? [];
  const runtimeWrite = {
    agentHome: runtime.home,
    roots: runtimeWritableRoots,
    storagePurposes: config.runtimeStoragePurposes,
  };
  return createDefaultTools({
    sandbox: runtime.sandbox,
    runner: runtime.runner,
    searchRunner: runtime.searchRunner,
    ...(engine === undefined ? {} : { searchEngine: engine }),
    bashTool: commandToolEnabled(run, config, policy),
    shellDialect: dialectFor(config, platform),
    /*
     * `Read` 的只读那条路开放哪些目录。**这里是唯一把它具体化的地方**，且清单不是
     * 手填的，是从工作区作用域派生的——手填一个 `<home>` 进去，明文密钥就一起开放了，
     * 而不会有任何一处报错。
     */
    readableRoots: runtimeReadableRoots(workspace.scope, runtimeWritableRoots),
    ...(acceptsImages(config) ? { imageInput: true } : {}),
    ...(runtimeWritableRoots.length === 0 ? {} : { runtimeWrite }),
    requiredEnforcement: config.requiredEnforcement,
    ...(config.env === undefined ? {} : { env: config.env }),
    ...(config.shell === undefined ? {} : { shell: config.shell }),
    ...(config.timeoutMs === undefined ? {} : { timeoutMs: config.timeoutMs }),
    ...(config.searchCommands === undefined ? {} : { searchCommands: config.searchCommands }),
    /*
     * 长驻进程的注册表**由宿主按会话给**，本层只负责原样带下去。
     *
     * 它是这张表里唯一一个**比运行长命**的东西，而那正是它存在的理由：一条后台起的
     * 服务如果挂在运行上，本轮一收场它就没了——那就是本次要修的那个 bug 本身。
     * 按会话给（`topos-host` 的 `background-pool.ts`）是照 `MemberRegistryPool`
     * 那条已经被用户实测验证过的形状抄的。
     */
    ...(config.background === undefined ? {} : { background: config.background }),
  });
}

/**
 * 能力块贡献的工具。**装配之后才求值**，把这次装配的运行与整份配置递给它们。
 *
 * 若干插件能力块此前都住在这一层之上（有的是 core 自己的
 * `workTools` / `artifactTools`，有的已经是贡献）。逐字同义的降级判定现在写在各自那一侧：
 * 拿不到自己那份配置就返回空表（`preview.seam` 那条样板）。核心因此不再认识
 * 各插件自己的存储类型，而"没有落点就不装"这条纪律一个字都没丢。
 */
function appendExtensionTools(
  run: RunContext,
  config: ToolSuiteConfig,
  initial: readonly Tool[],
  scope: ToolSuiteScope,
): readonly Tool[] {
  let assembled = initial;
  const context: ToolExtensionContext = {
    run,
    config,
    knownToolNames: () => expertWhitelistNamesOf(assembled, config),
    expertToolNames: () => scope.expertToolNames,
  };
  for (const contribute of config.toolExtensions ?? []) {
    const next = [...assembled, ...contribute(context)];
    assertUniqueToolNames(next);
    assembled = next;
  }
  return assembled;
}

/**
 * 装配一次运行的工具面。
 *
 * 工作区根取 `workspace.scope.root`——**全局只此一份事实**（design §2）。
 * 这里不接受调用方另给一个根：两份配置必然漂移，漂移的那一刻边界就失效。
 */
/** 这次运行由 agent 那一层决定、工具面只负责递给工具贡献的东西。 */
export interface ToolSuiteScope {
  /** 本次运行生效的专家白名单；不给即不裁剪的那一档。 */
  readonly expertToolNames?: readonly string[] | undefined;
}

export function createToolSuite(
  run: RunContext,
  config: ToolSuiteConfig,
  scope: ToolSuiteScope = {},
): ToolSuite {
  assertActive(run, `装配运行 ${run.runId} 的工具面`);
  const session = run.session;
  const runtime = session.workspace.process;

  const { policy, modeSource } = resolveSandboxPolicy({
    workspaceRoot: session.workspace.scope.root,
    resolver: runtime.pathResolver,
    deploymentMode: config.deploymentMode,
    sessionId: session.sessionId,
    ...(config.sessionMode === undefined ? {} : { sessionMode: config.sessionMode }),
    ...(config.approvedMode === undefined ? {} : { approvedMode: config.approvedMode }),
    // 给了预先批准即触发可写集合的收窄——见 `ToolSuiteConfig.preapproval` 上的理由。
    ...(config.preapproval === undefined ? {} : { preapproval: config.preapproval }),
    ...(config.extraWritableRoots === undefined
      ? {}
      : { extraWritableRoots: config.extraWritableRoots }),
    ...(config.workspaceConstrainedWritableRoots === undefined
      ? {}
      : { workspaceConstrainedWritableRoots: config.workspaceConstrainedWritableRoots }),
    ...(config.workspaceConstrainedRootIdentity === undefined
      ? {}
      : { workspaceConstrainedRootIdentity: config.workspaceConstrainedRootIdentity }),
    ...(config.extraWritableRootsByMode === undefined
      ? {}
      : { extraWritableRootsByMode: config.extraWritableRootsByMode }),
    /*
     * **禁区由本层自己算，不问宿主要**（`runtimeCriticalPaths`）。
     *
     * 它是 core 自己那几个落点：捆绑的 Node、插件树、会话日志（审计链的根）、引导
     * 文件与那份含明文密钥的系统配置。做成配置字段就等于给了每个宿主一次"忘了传"
     * 的机会，而忘了的后果是不响的——沙箱照常起来、命令照常跑，只是 `rm -rf`
     * 得着日志了。工具面那条路（`runtimeCriticalOutside`）本来就无条件拦着它们，
     * 两条路认同一份清单，正是这里要的东西。
     *
     * 从前这份保护在 `Bash` 那条路上是**顺带**成立的：可写集合只有工作区与临时区，
     * `<home>` 根本不在里面。部署方把用户主目录放进可写集合之后（npm / pip 的缓存
     * 都落在那儿，不放开等于装不了依赖），那份顺带就没了——于是它必须被显式说出来。
     */
    /*
     * **两份禁区，两个不同的根。**
     *
     * `runtimeCriticalPaths(runtime.home)` 挖的是**数据根**（`~/.topos`）之下的自我
     * 保护；`homeEscapePaths(runtime.homedir)` 挖的是**用户主目录**之下的逃逸面。
     * `process.ts` 明写 `home` 与 `homedir` 不是一回事，两者别混。
     *
     * 后一份是「缺省可写根放开到整个主目录」那次改动**欠下的**：那次的注释写着
     * 「放开它没有顺手放掉什么」，而独立评审用真 seatbelt 证伪了——默认档下
     * `~/.zshrc`、`~/.ssh/authorized_keys`、`~/Library/LaunchAgents/*.plist` 全部
     * 可写，每一条都是**逃出沙箱**而不是「多写了几个文件」。
     */
    deniedWritableRoots: [
      ...runtimeCriticalPaths(runtime.home),
      ...homeEscapePaths(runtime.homedir),
    ],
  });

  const context: ToolContext = {
    policy,
    cwd: session.scope.cwd,
    resolver: runtime.pathResolver,
    fs: observedWorkspaceFs(runtime.workspaceFs, config.workspaceWriteObserver),
    blobs: runtime.blobs,
    /*
     * **两个宿主事实，两条边界各要一个**（`tools/guard.ts` 的 `guardWritePath`）：
     *
     *  - `tempDirs` 与 `Bash` 那条路取**同一份**（`sandboxHost`），否则
     *    `workspace-write` 档下会长出「bash 写得进 `/tmp` 而 `Write` 写不进」；
     *  - `agentHome` 只用于「这个落点是不是运行时必需的」那条保护——边界跟着模式
     *    放开之后，`danger-full-access` 下不接它就意味着模型能覆盖自己的会话日志。
     *
     * 这两行是本次改动的接线证据，`test/composition/tool-context-wiring.test.ts` 钉着。
     */
    tempDirs: runtime.sandboxHost.tempDirs,
    agentHome: runtime.home,
    runtimeStoragePurposes: config.runtimeStoragePurposes,
    ...(acceptsImages(config) ? { imageInput: true } : {}),
    // 一次运行一份登记册：它是「先读后写」的记忆，跨运行复用等于把过期的认知
    // 当成读过（design D5 的第二条配套细节）。
    ledger: createReadLedger(),
  };

  const ask = createAskTools({
    ...(config.ask === undefined ? {} : { ask: config.ask }),
    ...(config.askTimeoutMs === undefined ? {} : { timeoutMs: config.askTimeoutMs }),
    signal: run.signal,
  });

  /*
   * **这张表装完才知道自己有哪些工具**，而插件的「新建专家」工具要按它校验新专家的白名单
   * （只能收窄，不能凭空长出能力）。它只在模型真的调用时才问，那时下面这个变量早已
   * 填好——现算一份交给它，得到的只会是一张空表。
   */
  const baseTools = [
    ...(config.tools ?? builtinTools(run, config, policy)),
    ...ask,
    ...(config.extraTools ?? []),
  ];
  assertUniqueToolNames(baseTools);
  // **逐条排在最后**：后一项在贡献时能看见内置、宿主工具和此前贡献，因而可以在
  // 返回前隔离整组冲突工具；贡献保留的 thunk 在执行时仍读取最终全集。
  const assembled = Object.freeze(appendExtensionTools(run, config, baseTools, scope));
  const suite = Object.freeze({
    tools: assembled,
    context,
    policy,
    modeSource,
  });
  return suite;
}

function assertUniqueToolNames(tools: readonly Tool[]): void {
  const seen = new Set<string>();
  for (const tool of tools) {
    if (seen.has(tool.name)) {
      throw new Error(`DUPLICATE_TOOL_NAME：最终工具表中重复注册 ${tool.name}`);
    }
    seen.add(tool.name);
  }
}
