/**
 * **呈现描述**（`topos-plugin-surface` D1 的 L0 层）：插件交出的是**数据**，不是代码。
 *
 * ## 它为什么住在协议层
 *
 * 消费端早就建好了——`topos-app` 的 `presentation.ts`（闭集 schema、四道上限、
 * 不递归、不 `eval`）与 `PresentationCard.tsx`，四个用例走真解码器守着。**缺的一直
 * 是生产端**：`grep 'display'` 在 core、宿主与所有 `topos-plugin-*` 的 `src` 里
 * 零命中，`extensionEventType` 全仓只有它自己的测试引它。一层渲染契约，建完了，
 * 没接线——这是本仓招牌病的第五次出现。
 *
 * 字段名与信封因此必须住在**两端都够得着**的地方。协议子模块零运行时依赖，界面
 * 直接 import 得到（`live-state.ts` 早就这么做），插件侧经 `@topos/core/extension`
 * 拿到同一份。两边各写一个 `'display'` 字面量的下场写在 `PRESENTATION_FIELD` 上。
 *
 * ## 生产端的类型与消费端的解码器**刻意不是同一个**
 *
 * 这里的类型是**给插件作者的编译期帮手**：它照抄界面认得的那个闭集，让「多写一种块」
 * 在插件包里就编译不过。而界面那一侧仍然是一份**防御性解码器**，因为线上来的东西
 * 一律不可信——插件可以是运行时装进来的，可以是老版本编的，可以根本不是 TypeScript
 * 写的。**两者不共用一个类型，也不该共用**：共用等于让界面相信线上的形状。
 *
 * ## 上限在消费端，不在这里
 *
 * 四道上限（标题 120 字、正文 4000 字、8 块、每块 50 条）由界面在解码时截断。这里
 * 不截：截了就有两处答案，而"我发了 60 条它只画了 50 条"这件事本来就该由画的那一端
 * 说了算。代价如实说——插件发一万条，那一万条真的会上线一次，然后被丢掉 9950 条。
 *
 * ## `display` 不是模型可见的
 *
 * 它只进 **agent 事件**（跑完就散的那条帧流），永远不进模型请求，也不登记任何投影器。
 * 「模型可见即已记录」是**单向**的（模型可见 ⇒ 已记录），因此它对 `display` 一无要求。
 * 反过来也不该把它写进会话日志：那会把一堆渲染细节变成不可变的已录事实，而它描述的
 * 那个事实本身另有落点（工具结果、能力块自己的会话事件）。**代价是重放一条历史会话
 * 时看不见这些卡片**——与能力块的增量帧今天的处境逐字相同，那些也都是
 * 跑完就散的 agent 事件。
 */
import { extensionEventType, unknownAgentEvent, type UnknownAgentEvent } from './events.js';

/**
 * 事件里装呈现描述的那个字段名。**全仓只此一处**——生产端（本文件）与消费端
 * （`topos-app/src/presentation.ts` 从这里 re-export）读的是同一个常量。
 *
 * 两边各写一个字符串字面量的话，改一个字就会让所有插件卡片**静静地消失**：
 * 没有类型错误、没有运行时异常，只是转录里从此不再画那张卡。
 */
export const PRESENTATION_FIELD = 'display';

/** 键值表里的一行。值不是字符串时由界面 `JSON.stringify` 之后照列。 */
export interface DisplayField {
  readonly key: string;
  readonly value: unknown;
}

/** 一枚小标签。`tone` 认不出即落中性档（词汇表是界面的，见 `agent-identity.ts`）。 */
export interface DisplayChip {
  readonly label: string;
  readonly tone?: string | undefined;
}

/**
 * 条目标记（U6，design §23.9）。**闭集**：图形、色调、状态字颜色、标题是否淡化与读屏名
 * 都由这一个值查表得出，插件**不能**指定标记的颜色。六档图形两两不同，减少动态效果下
 * 也不只靠颜色区分。消费端把闭集外的值当作缺席（不画标记），封存时整份拒收。
 */
export const DISPLAY_MARKS = [
  'done',
  'running',
  'pending',
  'blocked',
  'failed',
  'stopped',
] as const;
export type DisplayMark = (typeof DISPLAY_MARKS)[number];

/** 条目标签：字符串或带色调的一枚（色调认不出即落中性档）。 */
export type DisplayTag = string | DisplayChip;

/** 条目列表里的一条。 */
export interface DisplayItem {
  readonly label: string;
  /** 有 `mark` 时只作用于条目标签，不作用于标记、不画左侧色带。 */
  readonly tone?: string | undefined;
  /** 状态字，**原样显示**。 */
  readonly state?: string | undefined;
  /** 至多两枚，按数组顺序排在标题后（执行者在前、受阻原因在后）。取代旧的单枚 `tag`。 */
  readonly tags?: readonly DisplayTag[] | undefined;
  readonly mark?: DisplayMark | undefined;
  /** 焦点。同一插件同一时刻至多一项：以该插件最新一张转录卡里文档序第一条为准。 */
  readonly focused?: boolean | undefined;
  /**
   * 条目键（C4 实现补充，design §23.9「实现差异」）：活动面板的导航锚点。平台按
   * (owner, key) 生成锚点；同 owner 的活动条目键与它相同时，点那一行滚到这一条。
   */
  readonly key?: string | undefined;
}

/**
 * 活动摘要（U7，design §23.9）。带它的最新键控描述符由活动面板通用投影成一行。
 * 徽章色调只由 `status`（与条目标记同一闭集）决定，插件不能给徽章上色。
 */
export interface ExtensionActivity {
  /** 类别词，≤ 8 字（消费端截断）。 */
  readonly kindLabel: string;
  /** 决定徽章色调与是否留在面板（`done | failed | stopped` 即离开）。 */
  readonly status?: DisplayMark | undefined;
  /** 状态词，≤ 6 字；缺席时取闭集的缺省词。 */
  readonly statusLabel?: string | undefined;
  /** 非负整数、`done ≤ total`、`total ≥ 1`，否则整格不出。 */
  readonly progress?: { readonly done: number; readonly total: number } | undefined;
  /** 说明行，≤ 80 字、至多两行。 */
  readonly detail?: string | undefined;
  /**
   * 类别词后面的标签，至多两枚（执行者在前、受阻原因在后，与条目 `tags` 同一规则）；与类别词
   * 说同一句话的那一枚由平台省掉。
   */
  readonly tags?: readonly DisplayTag[] | undefined;
  /**
   * 这一项还没完时，它所在那一段转录的状态胶囊上写什么（≤ 8 字，消费端截断）。缺席即
   * 「<类别词>运行中」。例如派出去的一段过程回来之前，父段说的是「等待……」而不是「运行中」。
   */
  readonly waitingLabel?: string | undefined;
}

/**
 * **实时卡实例**（design §23.22）：一张键控卡由 owner 自己的 `transcript-card` 槽界面画。
 *
 * 只对**实时**命名空间帧、且带 `key` 时生效；封存（落盘）描述符一律拒收这一格——实例不进会话日志，
 * 重开会话不出现。身份是 (owner, `key`)：owner 由平台从帧类型解析，同 owner 同键后到者替换先到者、
 * 位置取首帧，不同 owner 的同一键互不相干。平台把同一段转录里连续的、`(owner, surface, group)`
 * 相同的实例收成一组，交给 owner 的那个界面画**一次**，并只把这一组的 `[{ key, payload }]` 推给它；
 * 界面不可用（插件停用、打不开）时平台照描述符其余字段画通用卡。
 */
export interface DisplayInstance {
  /** owner manifest 里 `transcript-card` 槽界面的 id。 */
  readonly surface: string;
  /** 成组键（不透明）；缺席即单独成组。 */
  readonly group?: string | undefined;
  /** 交给界面的快照（JSON；序列化后 ≤ {@link DISPLAY_INSTANCE_PAYLOAD_LIMIT} 字节，超限即按通用卡画）。 */
  readonly payload: unknown;
}

/** 实时卡实例载荷的上限（UTF-8 字节）。 */
export const DISPLAY_INSTANCE_PAYLOAD_LIMIT = 65_536;

/**
 * 描述符放在哪里（C4 实现补充，design §23.9「实现差异」）。缺省即转录卡；`activity` 表示
 * 这张键控描述符**只喂活动面板**、不在转录里画卡；`footer` 是正文后脚注，不计为执行过程。
 */
export const DISPLAY_PLACEMENTS = ['activity', 'footer'] as const;
export type DisplayPlacement = (typeof DISPLAY_PLACEMENTS)[number];

/**
 * 卡的表面（C8-6）：`card` = 画成一张独立卡面（卡面底色、一圈边、卡片圆角），与插件界面里同一类
 * 实时卡同一套表面——同一张卡运行中（插件界面画）与收尾后回放（平台照描述符画）外观一致。缺席即
 * 转录里的一行过程（无边无底）。
 */
export const DISPLAY_SURFACES = ['card'] as const;
export type DisplaySurface = (typeof DISPLAY_SURFACES)[number];

/**
 * 文件块里的一份文件（U14，硬切 C3b）。**平台不认识文件从哪来**：`id` 是 owner 给的不透明
 * 标识，`locator` 是不透明定位符（取回方式归宿主），二者都不许从中解析出名称或路径。
 *
 * 身份是 (owner, `id`)：同一 owner 的同一 `id` 后到者整条替换先到者、位置取首帧；
 * 不同 owner 的同一 `id` 互不相干。
 */
export interface DisplayFile {
  readonly id: string;
  readonly name: string;
  readonly bytes?: number | undefined;
  readonly mediaType?: string | undefined;
  readonly locator?: string | undefined;
  /** `superseded`：这一份已被新版本取代，界面不再列出它。缺席即 `current`。 */
  readonly status?: DisplayFileStatus | undefined;
  /**
   * 这一份取代了同一 owner 的哪一份。界面据此把那一份标成旧版、本条报成「修改」并给出
   * 改前改后；指向一份不存在的文件时**什么都不改**。
   */
  readonly replaces?: string | undefined;
}

export const DISPLAY_FILE_STATUSES = ['current', 'superseded'] as const;
export type DisplayFileStatus = (typeof DISPLAY_FILE_STATUSES)[number];

/**
 * 过程步骤块里的一步（C8-6）：一段已经收尾的执行过程按步骤摆——一段话、一次工具调用、一句状态。
 *
 * 工具调用不预先摘要：`frames` 是它的协议工具帧原样（`tool.pending` / `tool.started` /
 * `tool.progress` / `tool.finished`，进度帧可带 `omitted` 自报压缩掉的字数），界面按与转录同一份
 * 折法折成一行、用转录同一张过程卡画——同一次调用在转录里与在卡里长得一样。
 */
export type DisplayStep =
  | { readonly kind: 'text'; readonly text: string; readonly thinking?: true | undefined }
  | {
      readonly kind: 'tool';
      readonly id: string;
      readonly frames: readonly Readonly<Record<string, unknown>>[];
    }
  | { readonly kind: 'status'; readonly text: string; readonly level: 'info' | 'warn' };

/** 一个步骤块至多这么多步；更早的由 owner 截掉并在 `omitted` 里说出省了几步。 */
export const DISPLAY_STEPS_LIMIT = 50;

/**
 * 正文块。**七种，不许递归**——块里不能再套块（`files` 由 U14、`derived-session` 由 U11、`steps` 由
 * C8-6 加入：成员卡收尾后封存的历史卡要在回放里还原那条执行导轨）。
 *
 * 这个闭集是从界面上已经存在的五张卡倒推出来的（论证在 `topos-app/src/presentation.ts`
 * 的文件头），不是设计出来的。**要加第五种必须先有一张现存的卡需要它**，且渲染器那边
 * 要同轮加上对应分支——只在这里加一支，线上会多出一种没人画得出来的块。
 */
export type DisplayBlock =
  | {
      readonly kind: 'text';
      readonly text: string;
      /**
       * `callout` 是**一句必须被读到的说明**（例如非正常收尾的原因）：平台给它一块底与一条竖线，
       * 卡片活动状态为 `failed` 时换成失败色。不是输出，是事故说明。
       */
      readonly format?: 'markdown' | 'plain' | 'prose' | 'callout';
    }
  | { readonly kind: 'fields'; readonly fields: readonly DisplayField[] }
  | { readonly kind: 'chips'; readonly chips: readonly (string | DisplayChip)[] }
  | { readonly kind: 'items'; readonly items: readonly DisplayItem[] }
  /**
   * 文件块（U14）：一轮产出的文件。界面把它们收进那一轮的文件区，不画成一张卡；
   * 命令行逐份打 `名称 · 大小`。
   */
  | { readonly kind: 'files'; readonly files: readonly DisplayFile[] }
  /** 过程步骤（C8-6）：`omitted` 是截掉的更早步数（缺席即没截）。 */
  | {
      readonly kind: 'steps';
      readonly steps: readonly DisplayStep[];
      readonly omitted?: number | undefined;
    }
  | DerivedSessionBlock;

/**
 * 派生会话的执行记录入口（U11 第五种块，design §23.10）。
 *
 * 加块条件满足：现存的那张需要它的卡就是「派生出去的那段隔离过程」的卡，卡上一直有一个只读的
 * 「查看执行记录」入口。块只交**数据**：读哪条会话、入口与弹窗怎么称呼。读的那一下由平台发起，
 * 并声明来处（父会话 = 当前会话、所属插件 = 描述符的 owner），宿主按派生会话登记逐项核对——
 * 插件拼不出别人的派生会话，也读不到不属于当前会话的那一条。
 *
 * 入口画在卡片折叠区之外（收起时仍在），弹窗只读，不提供回复或干预。
 */
export interface DerivedSessionBlock {
  readonly kind: 'derived-session';
  /** 派生会话标识（`derivedSessionIdOf` 生成的格式）。 */
  readonly sessionId: string;
  /** 入口按钮上的字。 */
  readonly label: string;
  /** 弹窗标题。 */
  readonly title: string;
  /** 弹窗说明里指代这段过程的主语（「该……」），平台把它嵌进固定句式。 */
  readonly subject: string;
  /** 这段过程已经收尾：空记录时说「不会再产生」，否则说「请稍后重新打开」。 */
  readonly settled?: boolean | undefined;
}

/**
 * 一份呈现描述。
 *
 * `title` 必填：给不出标题的描述就不是描述，界面拿它当"这份东西读不读得出来"的判据，
 * 读不出就退回一行通用提示（那是**明确的降级**，不是错误）。
 *
 * `icon` / `tone` 是**不透明字符串**，词汇表住在界面（`agent-identity.ts` 的图标闭集
 * 与九档色调）。写错一个只丢掉那一枚图标 / 落中性档，不让转录白屏。核心不复制那两张
 * 表——复制了就有两份会漂移的答案，而漂移只在"某个图标突然变成扳手"时现形。
 */
export interface ExtensionDisplay {
  readonly title: string;
  readonly icon?: string | undefined;
  readonly tone?: string | undefined;
  /** 正文存在时的初始展开状态；缺省时由消费端沿用自身策略。 */
  readonly initiallyExpanded?: boolean | undefined;
  /** 抬头上那枚标签：「这是哪一类事」。 */
  readonly tag?: string | undefined;
  /** 跟在标题后面的一行小字：「对什么下手」。 */
  readonly summary?: string | undefined;
  /** 右侧那个状态词。**界面原样显示**，不翻译插件自己的状态枚举。 */
  readonly state?: string | undefined;
  readonly blocks?: readonly DisplayBlock[] | undefined;
  /**
   * 键控（G2 / U6）：只对 `plugin.<pluginKey>.<local>` 命名空间帧生效。同一 owner 的同一键，
   * 后到者整张替换先到者，位置取首帧。
   */
  readonly key?: string | undefined;
  /** 隐藏同一 owner 的这一次工具调用卡（卡片替它说话）。跨 owner 一律不生效。 */
  readonly absorbsToolCallId?: string | undefined;
  /**
   * 身份章：平台用现有身份算法从不透明种子算头像与色调，不认 Agent 名。带 `iconSeed` 时色调按
   * `seed` 散列、图标按 `iconSeed` 取（「一位具名的执行者用着某一份本事」：同本事同图标、不同名
   * 不同色，design §23.22）。
   */
  readonly avatar?: { readonly seed: string; readonly iconSeed?: string | undefined } | undefined;
  /**
   * 跨插件去重键：多个插件的活动带相同 key 时只留依赖方那一行；两插件间无依赖关系时
   * 两行都保留（安全约束）。平台不解释 key 的含义。
   */
  readonly correlation?: { readonly key: string } | undefined;
  readonly activity?: ExtensionActivity | undefined;
  /**
   * **卡级状态**（S-APP-18，design §23.17）：同一个六值闭集，平台只按它给卡头状态字着色。与
   * `activity.status` 互不替代——它不进活动面板与总进度；缺席时卡头色调回落到 `activity.status`。
   * 用于不该进活动面板、却有终态的卡（例如回放里的历史卡）。
   */
  readonly status?: DisplayMark | undefined;
  readonly placement?: DisplayPlacement | undefined;
  /** 卡的表面（{@link DISPLAY_SURFACES}）；缺席即转录里的一行过程。 */
  readonly surface?: DisplaySurface | undefined;
  /** 实时卡实例（design §23.22）：只在实时帧上有效，封存一律拒收。 */
  readonly instance?: DisplayInstance | undefined;
}

export interface ExtensionDisplayEventInput {
  /** 插件标识。与 `name` 拼成线上类型，撞上核心事件类型即抛。 */
  readonly pluginId: string;
  readonly name: string;
  readonly display: ExtensionDisplay;
  /**
   * **读不出 `display` 时的那一行正文**。
   *
   * 不是可有可无的装饰：对端可能是一个根本没有 `PresentationCard` 的宿主（命令行
   * 今天就静默丢弃八种已知事件），也可能是一份比这份描述更老的界面。`message` 是
   * 逃生舱之外唯一有普遍性的约定——协议里 `notice` 用的就是它。
   */
  readonly message?: string | undefined;
}

/**
 * 造一条**带呈现描述的扩展 agent 事件**。
 *
 * ## 载荷里为什么必须再写一次 `type`
 *
 * 逃生舱分支在编码时被整个换回它的 `payload`（`codec.ts` 的 `toWireFrame`），而
 * 解码器要求线上的 `event.type` 是**非空字符串**，否则整帧判 `missing-field` 丢掉。
 * 也就是说：漏写这一个字段，插件发出的每一帧都会在对端消失，而本端一个字都不报。
 * 把它锁在这个函数里，是为了让"发一条扩展事件"不再有第二种写法。
 *
 * ## 它只造事件，不负责发
 *
 * 发是 `AgentEventSink` 的事，而那个出口由组合根经 `ToolSuiteConfig.events` /
 * `AgentConfig.events` 递给插件。**这里刻意不去碰那条路**：核心一旦替插件持有出口，
 * 「这次运行的事件都发到哪儿」就从配置里答不出来了。
 */
export function extensionDisplayEvent(input: ExtensionDisplayEventInput): UnknownAgentEvent {
  const type = extensionEventType(input.pluginId, input.name);
  return unknownAgentEvent(type, {
    type,
    [PRESENTATION_FIELD]: input.display,
    ...(input.message === undefined ? {} : { message: input.message }),
  });
}
