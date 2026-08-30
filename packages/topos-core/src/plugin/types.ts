/**
 * 插件的词汇表。**只有一种插件：内核级、与 core 同进程、同信任级。**
 *
 * ## 第 1 条裁决已被推翻，这里写清它当初是什么、为什么改、现在靠什么兜底
 *
 * **原文**（本文件此前的开篇第 1 条）：
 *
 * > 不采用进程内控制反转。三方插件跑在主进程里，等于三方代码拥有你的全部权限——
 * > 它能读凭证、能改注册表、能让整个运行时随它一起崩。这不是可以靠代码审查缓解的事。
 *
 * **它假设的前提是一个开放的第三方生态**：任何人都能发插件，用户挨个审查不现实，
 * 因此只能靠进程边界。**这个前提与本运行时的实际形态不符**——集成由部署方决定，
 * 装哪些插件是一次显式的人的动作。在那个前提下「代码审查缓解不了」不成立：
 * 根本不存在「我没看过它就跑起来了」的插件。用户据此推翻了它
 * （裁决与论证：`openspec/changes/topos-pluggable-core/proposal.md`「术语裁决」）。
 *
 * **于是现在只有一种插件：内核级、与 core 同权限、同进程。**
 * 原来的 T1/T2 二分（`design.md §14`）整个作废。
 *
 * ## 现在靠什么兜底：**授信这一道，不是沙箱**
 *
 * 推翻那条裁决，就等于把它当初挡的那件事放了进来——三方代码确实拥有全部权限。
 * 顶上来的**唯一**一道闸是加载前的授信（D7，实现在 `trust.ts` 与 `loader.ts`）：
 * 首次加载前当场确认、授信记录带内容摘要落盘、内容变了重新确认、没有记录就不加载。
 * 它挡的是一条**真实的路**而不是假想威胁：`.topos` 已对模型开放可写，可写根虽是列举的
 * （`plugins/` 从未被包含），但 `Bash` 在 `danger-full-access` 下没有硬拦——模型往
 * `plugins/` 写一个包，下次启动它就与 core 同权限。
 *
 * **沙箱在这里一个字都不参与。** 它回归 core 的内置能力，管的是「模型跑命令时不越权」
 * （`Bash` 那条路）。插件按定义就在沙箱之外——写下这一句是为了挡住将来那句
 * 「反正有沙箱兜着」：没有。闸口只有授信一道，它松了就没有第二道。
 *
 * ## 「进程路」已经整条退役
 *
 * 那条路（清单声明权限 → 由声明推出沙箱策略 → 一次工具调用起一个进程，实现在
 * `entry.ts` / `tool-call.ts` / `plugin-tools.ts` 与 `manifest.ts` 的 `topos` 字段那一半）
 * 与上面那条裁决**并存**了一段时间。它现在被删掉了，理由不是"没人用"，而是**它描述
 * 的是一个不存在的差别**：只有一种插件之后，留着一套"另一类插件"的词汇表，读的人
 * 迟早会以为那是一条还成立的、更安全的路——而它唯一还成立的东西是授信那一道，
 * 和内核路是同一道。
 *
 * 它当初的两条原则一并作废，因为它们只对那条路成立：清单是静态声明所以权限审计能在
 * 加载代码之前完成（内核插件的权限就是 core 的权限，没有可声明的余地）；能力声明与
 * 沙箱策略同源（内核插件按定义在沙箱之外）。
 *
 * **沙箱没有跟着一起删**：它回归 core 的内置能力，管的是模型跑命令时不越权。
 */

export type PluginId = string;

// ── 词汇表 ────────────────────────────────────────────────────────────────

/**
 * 内核插件声明**要往扩展注册表里加什么**。
 *
 * **不是"我要什么权限"**：插件的权限就是 core 的权限，没有可声明的余地（那正是已经
 * 退役的那条沙箱路才有的东西）。声明的是"我要加什么"——因为那正是确认卡片上要逐项
 * 念给用户听的东西。**看不到它要注册什么，那次确认就是走过场。**
 *
 * 三张表分开而不是一张"贡献点"表：用户要判断的不是"它贡献不贡献工具"，
 * 是"它要接管哪个名字"。一个往 `Bash` 上挂拦截器的插件和一个加了个新工具的插件，
 * 危险程度差着量级，而"contributions: ['tools']"这种粒度把两者说成同一件事。
 *
 * **声明不等于强制**：内核级插件与 core 同权限，它当然可以注册一个没声明的东西。
 * 这里没有、也不可能有运行期的强制——真正的闸是"你看过这份声明才点的头"，
 * 而声明与实际不符正是下一次审查该发现的事。写清这一点是为了避免有人
 * 把它当成一个能力沙箱来用。
 */
export interface KernelPluginRegistrations {
  /** 工具名，原样进模型工具表。 */
  readonly tools: readonly string[];
  /** 模型可见事件的类型名。 */
  readonly events: readonly string[];
  /**
   * 运行拦截器声明（`addRunInterceptor`）。
   *
   * **与 `prompts` 同为结构化档，理由比 `prompts` 更硬**：一节提示词每一次请求都在
   * 里面，而一个拦截器**改写每一条进模型的消息**，并且它的注入不写日志。座次决定
   * 它排在压缩、工作项注入、记忆注入的哪一侧——`composition/interceptors.ts` 那张
   * 公示表的存在理由本身就是一个真实 bug（记忆注入排在上下文估算之后，压缩晚触发
   * 一整步）。只念一个名字，用户看不出它插在哪。
   */
  readonly interceptors: readonly KernelPluginInterceptor[];
  /**
   * 专家名（`topos-expert-market` D2）。
   *
   * **这一档不是为了让卡片更热闹，是为了让一个只贡献专家的包装得进来**：从前
   * "三张表全空即拒"把它挡在门外，而 D2 的整条分发路径都压在"专家就是插件"上。
   *
   * 加它的同时接了注册面（`KernelPluginRegistry.addExpertSource`）与两个组合根的
   * 叠加层——**声明与装配必须一起到位**。只加一档声明的后果是这个包过得了解析、
   * 出现在插件页上，而它的专家一个都召唤不动，且没有任何一处会报错。
   */
  readonly experts: readonly string[];
  /**
   * 前端入口（相对包根的路径）。**它是一句关于权限的话，不是一份资源清单。**
   *
   * 插件的前端代码经 `import()` 进页面，与应用**同 realm、同权限**
   * （裁决全文在 `topos-app/src/plugin-surface.ts`：本轮没有隔离）。而一个用户
   * 只为"它带来一位专家"点头的包，若目录里恰好躺着 `ui/index.js`，页面照样会把它
   * 拉进来跑——卡片上说的和实际发生的于是不是同一件事。
   *
   * 因此宿主的资源出口按这一档判：**没有声明前端入口的插件，它的可执行 JS 不进
   * 页面**（`topos-host/src/plugin-assets.ts`）。这一档非空即"这个插件会在页面里
   * 跑代码"，用户在卡片上看得到它。
   *
   * **判据是"声明了没有"，不是"这个路径对不对"**：一段同 realm 的代码 `import`
   * 进来的每一个文件都已经与它同权限，逐文件放行买不到任何东西，只会让模块图
   * 断在第二跳。路径写在这里是为了让卡片指得出是哪个文件。
   */
  readonly ui: readonly string[];
  /**
   * 提示词节声明（`addPromptDirectory`，`topos-plugin-open-surface` design §四 / §五）。
   *
   * **形状与那四档纯名字不同**：这一档每一项要带 `id`、`order`、`when`——三者都要
   * 能被授信确认卡片念出来，理由与 `ui` 同级：一节提示词**每一次请求都在里面**，
   * 比加一件工具危险得多，只给个名字念不出这句话。
   */
  readonly prompts: readonly KernelPluginPromptSection[];
  /**
   * 斜杠命令名（`addSlashCommand`）。**不含斜杠**：斜杠由界面统一加，声明里
   * 带斜杠会让"卡片上念的"与"实际匹配的"变成两份写法，漂移方向永远是更松。
   */
  readonly commands: readonly string[];
  /** 能力开关与模型绑定元数据。旧授信记录里缺席时按空表读。 */
  readonly capabilities?: readonly string[] | undefined;
  /** namespaced 控制方法的局部名。 */
  readonly control?: readonly string[] | undefined;
  /** 顶层命令名；只有内置 catalog 能在 argv 解析前兑现。 */
  readonly cli?: readonly string[] | undefined;
  /** 生命周期贡献名；本轮只兑现 process 层。 */
  readonly lifecycle?: readonly string[] | undefined;
  readonly diagnostics?: readonly string[] | undefined;
  /** 作用域对象键。 */
  readonly services?: readonly string[] | undefined;
  /** 运行上下文贡献名。 */
  readonly runtime?: readonly string[] | undefined;
  readonly presentations?: readonly string[] | undefined;
}

/**
 * 插件声明的一节提示词。**`when` 的语义校验不在清单解析层**：设计要求它只许
 * 引用本插件那个合成标志（`plugin.<净化过的 id>`），但那个标志由组合根在装配阶段合成，
 * 解析清单文本这一刻根本不知道 `promptContext.flags` 里有什么。这里只保证
 * `when` 是一个非空字符串——形状对，不代表语义对。
 */
export interface KernelPluginPromptSection {
  /** 节 id。是否带 `<插件 id>.` 前缀不在这里判——那是装配阶段的撞车检测。 */
  readonly id: string;
  /** 相对位置（`prompt/section.ts` 的 order）。区间是否合法同样不在这里判。 */
  readonly order: number;
  /** 只许引用本插件那个合成标志；这里只校验它是非空字符串。 */
  readonly when: string;
}

/**
 * 插件声明的一条运行拦截器。
 *
 * **`order` 是否落在插件专用区间不在这里判**：那道闸在
 * `composition/interceptors.ts` 的 `assertInterceptorOrderAllowed`，它需要知道这条
 * 是内置还是插件贡献，而清单解析这一刻只看得见一个包的自述。清单这一层要保证的
 * 只有一件事——**卡片念得出座次**。
 */
export interface KernelPluginInterceptor {
  readonly phase?: 'preparation' | 'extension';
  /** 拦截器 id，与 `RunInterceptor.id` 同一个名字。 */
  readonly id: string;
  /** 座次。念给用户听的是相对位置，数字留给日志。 */
  readonly order: number;
}

/**
 * 内核插件的清单。**字段少得刺眼是有意的**：这份东西的读者是要点头的那个人，
 * 每多一个键就多一行他得判断"这会不会影响权限"的东西。
 *
 * 刻意**不含 `description`**：插件自己写的一段话由插件作者控制，而这道闸防的正是
 * 一个被模型写进 `plugins/` 的包。让它在确认卡片上自我介绍，等于把说服用户的
 * 措辞交给被审查的一方（与 `skill_install` 的「弹窗的说服力不能由模型控制」同一条）。
 * 卡片上只放机器事实：id、来源路径、内容摘要、它声明要注册的名字。
 */
export interface KernelPluginManifest {
  /** 包名即插件 id：装包与装插件是同一件事，两个名字会让授信记录钉不住人。 */
  readonly id: PluginId;
  readonly version: string;
  /** 模块入口，**相对包根**且不得越界。 */
  readonly entry: string;
  readonly registers: KernelPluginRegistrations;
}

export const PLUGIN_ERROR_CODES = [
  /** 清单读不出来（不是合法 JSON、字段类型不对、入口越出包根……）。 */
  'manifest-invalid',
  /**
   * 没有授信记录、摘要对不上、或者压根没有确认通道。
   *
   * **三种情形一个码**是有意的：它们对加载的处置完全相同（不加载），而区分在
   * `reason` 那句人话里说得清。分成三个码只会诱人写出"这一种可以放宽"的分支。
   */
  'plugin-untrusted',
  /** 授信过了，但 `import()` 或 `activate` 炸了。**它一个人的事，不牵连别人。** */
  'plugin-load-failed',
  /** 摘要算不出来（读不动、有符号链接）。算不出摘要就没有可授信的对象。 */
  'plugin-digest-failed',
  /** 授信账本落在了模型写得进去的地方——那样它自己就是后门。 */
  'trust-ledger-exposed',
  /**
   * 这个包**根本不是插件**（包描述里没有 `toposKernel` 字段）。
   *
   * **它不是一份坏清单**，因此不能与 `manifest-invalid` 合成一个码。这一条最初是为
   * 「沙箱插件与内核插件住在同一个目录」立的，那条路退役之后**理由换了但没有消失**：
   * `<home>/plugins/` 是一个用户手放东西的目录，里面完全可能躺着退役之前装的旧插件、
   * 一个随手拷进去的 npm 包、或者一个解压残骸。合成一个码的后果是——那台机器每次
   * 启动都为它们各留一条"清单都没读出来"的错误痕，而那条痕指向的是一件根本没发生的
   * 事，真正坏掉的那个于是淹在里面。
   */
  'not-kernel-plugin',
] as const;
export type PluginErrorCode = (typeof PLUGIN_ERROR_CODES)[number];

export class PluginError extends Error {
  readonly code: PluginErrorCode;
  /** 认识哪些取值——拼错时唯一能自救的信息（今天只有 registers 那三张表用得上）。 */
  readonly known: readonly string[];

  constructor(
    code: PluginErrorCode,
    message: string,
    options?: { known?: readonly string[]; cause?: unknown },
  ) {
    super(message, options === undefined ? undefined : { cause: options.cause });
    this.name = 'PluginError';
    this.code = code;
    this.known = options?.known ?? [];
  }
}
