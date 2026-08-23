/**
 * 专家：**一组能力的命名组合**（工具面 / 提示词分节 / 模型档位 / 文件效果模式）。
 *
 * 子代理与团队成员都是某个专家配置的一次实例化——不是两套配置机制。这条把
 * 「起一个只读的调研子代理」这件事从"每个调用点各写一串参数"变成"引用一个名字"，
 * 而名字背后那份配置是可审计、可版本化、可由用户改的数据。
 *
 * **配置是数据，不是代码。** 专家文件里只声明"要哪些工具、哪些提示词分节、什么模式"，
 * 不声明"怎么做"——后者是提示词正文的事。这条界线让专家可以来自插件而不必信任它。
 */
import type { ConfinedSandboxMode, SandboxMode } from '../exec/index.js';

/** 专家名。文件名即名字（`<ws>/experts/<name>.json`）。 */
export type ExpertName = string;

/**
 * 模型档位。**不是模型名**：档位是"要多强的脑子"，具体映射到哪个模型由部署方定。
 *
 * 写死模型名会让每个专家配置都绑死一家端点，换端点时要改一遍所有专家文件；
 * 而档位只有三档，映射表只有一份。
 */
export const MODEL_TIERS = ['fast', 'balanced', 'deep'] as const;
export type ModelTier = (typeof MODEL_TIERS)[number];

export interface ExpertConfig {
  readonly name: ExpertName;
  /**
   * 一句话说清这个专家干什么。**这是模型面**：进模型的专家清单，模型据此选人，
   * 因此要写清边界与失败形态（「只读，不改动任何文件」这句必须在）。
   *
   * **给用户看的那句话是 `displayDescription`，不是它**（D1）。两者的写法要求相反：
   * 给模型的要精确，给用户的要短、要说人话。合成一份的结果是两边都不称职。
   *
   * **内置资产的描述第一句碰巧带着一个称呼**（「调研员：把一个模糊问题查清楚……」）。
   * 那只是行文，**不是任何一处的判据**：职业的唯一真相源是 `profession`（见下），
   * 全仓没有一行代码从这句话里切称呼，也不许有——从一段模型面散文里正则出界面上的
   * 名字，是把两件互不负责的事又绑回一起。
   */
  readonly description: string;
  /**
   * ── 展示面（`topos-expert-market` D1）────────────────────────────────
   *
   * 以下七个字段**全是可选的**，且每一个都有回退（唯一定义在 `display.ts`）。
   * 做成可选不是偷懒：本仓已有 8 份内置资产，一次要求全部重写等于把这条改动卡在
   * 文案上，而回退的结果是"卡片上话有点长"，不是坏掉。
   *
   * 类型上只收 `string`——**本轮不做 i18n**。读到实物里那种 `{en, zh}` 对象时的降级
   * 在 `localized.ts` 一处，将来真要放宽也只动那里。
   */
  /** 人名（「像素君」）。**缺省回退到 `profession`**——本轮不给内置专家起人名。 */
  readonly displayName?: string | undefined;
  /**
   * 职业（「调研员」「UI设计师」）。
   *
   * **这是「这位专家在界面上叫什么」的唯一真相源。** 界面那侧（`topos-app` 的
   * `agent-identity.ts`）只拿得到一个专家标识、读不到这份资产，因此它那张表是**镜像**
   * 而不是第二个真相源，两边由一条跨包用例逐字咬住。
   */
  readonly profession?: string | undefined;
  /** 给用户看的一句话。**缺省逐字回退到 `description`**，且回退在界面上无痕。 */
  readonly displayDescription?: string | undefined;
  /**
   * 头像。**相对这份资产所在的包目录**的路径，不是 URL、不是绝对路径——绝对路径
   * 会让一份资产绑死在打包它的那台机器上。取不到头像**不是错**：落回按名字取色 + 图标。
   */
  readonly avatar?: string | undefined;
  /** 擅长领域，卡片上摆出来。 */
  readonly tags?: readonly string[] | undefined;
  /** 「试试这样问我」：点一下就发的开场白。 */
  readonly quickPrompts?: readonly string[] | undefined;
  /** 归类。**分类从数据派生**——新增一个分类不改代码。 */
  readonly category?: string | undefined;
  /**
   * 允许的工具名单。**白名单而不是黑名单**：新增一个工具时，黑名单制的专家会
   * 悄悄获得它，而没有任何地方会报错——那正是"不含写入类工具的专家"这条要防的事。
   */
  readonly tools: readonly string[];
  /**
   * **装了就给、没装也能干活**的那些工具名。
   *
   * 能力块外置之后，一个工具名不在本次装配里有两种原因：**这台部署没装贡献它的
   * 那个插件**，或者**这一行是个错字**。core 分不出来——它认识的名字就是本次装配
   * 注册的那一批，插件的名字它一个都不认识，而让它认识就等于把刚搬出去的东西
   * 搬回来（proposal 的判据：core 的公开面只许变小）。
   *
   * 知道答案的是**写这份配置的人**。于是判据落在声明上：`tools` 是硬要求（不认识
   * 即抛，一个字没松），本字段是"有就用"。内置的八个专家把 `Skill` 写在这里——
   * 它随 `@topos/plugin-skill` 外置了，而 core 自己发布的资产不该在一台没装那个
   * 插件的机器上整体起不来。
   *
   * **代价如实说**：写在这一栏里的错字会被静默丢掉，因为作者已经说了"没有也行"。
   * 这与 `resolve.ts` 里命令工具那条既有的静默丢弃同形，只是把词汇表换成了声明。
   *
   * 同一个名字**不许同时**出现在两栏里：那是一句自相矛盾的话（既"必须有"又
   * "可以没有"），解析当场拒绝，不挑一边赢。
   */
  readonly optionalTools?: readonly string[] | undefined;
  readonly tier?: ModelTier | undefined;
  /**
   * 文件效果模式。**缺省 `read-only`**——子代理默认更严的边界（spec）。
   * 要写入必须在配置里显式声明，且实例化时仍要走审批。
   *
   * **类型是 `ConfinedSandboxMode` 而不是 `SandboxMode`：配置文件里声明不出
   * `danger-full-access`。** 专家配置是数据，可以来自插件、来自用户目录、来自将来的
   * 专家市场；能在数据里声明"我完全不受限"，等于把沙箱的开关交给了任何能往
   * `<ws>/experts/` 放一个 json 的人，而本文件开头那句"可以来自插件而不必信任它"
   * 当场作废。不受限执行是**部署级**决定，只能由宿主在装配处显式给出。
   */
  readonly mode?: ConfinedSandboxMode | undefined;
}

/**
 * 一次实例化的结果：**已经解析好的**能力集合，不再有"待解释"的字段。
 *
 * 与 `ExpertConfig` 分成两个类型是刻意的：配置是**声明**（可能引用不存在的工具、
 * 未知的模式），实例是**事实**。把两者合成一个，"这个专家到底能不能写文件"
 * 就永远要在使用点重新解释一遍，而解释两遍必然漂移。
 */
export interface ResolvedExpert {
  readonly name: ExpertName;
  readonly description: string;
  /** 已按白名单筛过的工具名。 */
  readonly toolNames: readonly string[];
  readonly tier: ModelTier;
  readonly mode: SandboxMode;
}

export const EXPERT_ERROR_CODES = [
  /** 没有这个名字的专家。 */
  'expert-not-found',
  /** 配置文件不是合法 JSON，或缺必填字段，或字段类型不对。 */
  'expert-invalid',
  /** 声明了未知的工具名 / 模式 / 档位。 */
  'expert-unknown-capability',
] as const;
export type ExpertErrorCode = (typeof EXPERT_ERROR_CODES)[number];

export class ExpertError extends Error {
  readonly code: ExpertErrorCode;
  /** 可选项清单。模型拼错名字时，这是它唯一能自救的信息。 */
  readonly available: readonly ExpertName[];

  constructor(
    code: ExpertErrorCode,
    message: string,
    options?: { available?: readonly ExpertName[]; cause?: unknown },
  ) {
    super(message, options === undefined ? undefined : { cause: options.cause });
    this.name = 'ExpertError';
    this.code = code;
    this.available = options?.available ?? [];
  }
}

/**
 * 专家配置的来源。
 *
 * 做成端口而不是直接读盘：`src/` 下除 `store/local/` 与 `node/` 外禁 `node:fs`，
 * 而这条规矩的回报正是——换成从数据库、从插件清单里取专家，这一层一行都不用改。
 *
 * **这里曾经写着"只读：专家由用户与插件提供，运行时不写它"。** 那句话收窄成了
 * `save` 的注释：运行时仍然不**凭空产出** `ExpertConfig`（唯一入口还是
 * `parseExpertConfig(text)`），只是那份文本现在可以由模型写下来。
 */
export interface ExpertSource {
  /** 取一份配置的原始文本；没有这个名字时返回 `null`（"没有"是正常状态，不是异常）。 */
  load(name: ExpertName): Promise<string | null>;
  /** 已登记的专家名，用于未知名时给出可选项。 */
  list(): Promise<readonly ExpertName[]>;
  /**
   * 落一份专家配置的**文本**。
   *
   * **可选**，与 `TeamSource.save` 一字不差的理由：来源可以是只读的（包自带的那批、
   * 插件带来的、将来从数据库取的），而只读不是一种错误。没有它时 `expert_create`
   * 如实报"这个来源不支持新建"——比给一个空实现强得多：空实现会让模型以为建好了，
   * 然后在组队时撞「没有这个专家」。
   *
   * **不解析、不校验内容**：合不合法由 `parseExpertConfig` 判，判两遍必然漂移。
   * 名字仍要过安全片段校验——写路径比读路径危险，读错顶多泄漏，写错是覆盖。
   */
  save?(name: ExpertName, text: string): Promise<void>;
}
