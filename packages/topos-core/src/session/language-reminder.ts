/**
 * **在近端重申一次语言要求。**
 *
 * ## 为什么系统提示里那一节不够
 *
 * `prompts/90-language.md` 早就写着「思考过程同样用这门语言」，模型也确实读到了
 * （实测一段英文思考里逐字引用了同一份提示词的另一条）。问题不在写没写，在于
 * **它只在整段对话的最开头出现一次**。
 *
 * 实测用户 `~/.topos` 里 907 条历史思考（同一模型、同一份系统提示，按"最近几条工具
 * 输出里用户语言的占比"分组）：
 *
 * | 近端上下文     | 思考用用户语言的比例 |
 * | -------------- | -------------------- |
 * | 几乎没有（首轮） | **96%**            |
 * | 用户语言占 80%   | 72%                |
 * | 用户语言占 50%   | 66%                |
 * | 全是另一门语言   | **44%**            |
 *
 * 单调相关。命令、路径、代码与工具输出几乎都是英文，**对话越长，近端 token 越把模型的
 * 语言选择带走**。所以加强措辞没用，把那一节挪到系统提示最前也没用——首轮本来就 96%，
 * 掉的是后面。
 *
 * ## 为什么是"每轮追加一条"，不是命名槽
 *
 * 命名槽（`Projection` 的 `slot` 支）看起来正合适——同名槽只留最新一条、不堆积。
 * **实测它会把整轮打死**：槽刷新时先删掉上一条，而那一条此刻躺在消息流**中部**，
 * 于是这是一次货真价实的"前缀改写"，模型客户端的缓存守卫当场抛
 * `MODEL_CACHE_PREFIX_MUTATED`（那个码归 `fatal`，一次都不重试）。
 * `RunInterceptorContext.cache` 确实留了 `rebase` 的口子给压缩用，但那意味着**每轮让
 * 整段前缀缓存失效**——为一句话的提醒付这个代价，长对话里就是每轮重算全部历史。
 *
 * 所以改成**纯追加**：每轮开头追一条，不删任何东西，缓存前缀一个字节都没动。
 * 代价是十轮对话里躺着十条同样的提醒。**唯一实测过的数字是长度**：正文 69 个字符，
 * 其中汉字 60。**token 数这里一个都不写**——没有用任何分词器量过，而这一处已经连错两次
 * （先是「四十个字 / 约四百 token」连长度都错，改正时补的换算率又算不出自己写的区间）。
 * 这笔账划得来的判断不依赖那个数字：一句话对十轮历史。纯追加还顺带做对了一件事——
 * 提醒**沿途都在**，而不是只有最新那一条。
 *
 * ## 它为什么不上对话
 *
 * 这是**会话事件**，不是展示事件。界面画的是帧，而插件要上屏得另发一条
 * `extensionDisplayEvent`（记忆那块的「部分记忆未载入」就是那么来的）。这一条不发，
 * 因此对话里看不见——用户要看的是模型说的话，不是运行时对模型的碎碎念。观察轨迹
 * 是另一件事：它用显式登记的最小回放载荷核验模型实际读到了什么，不发送展示帧。
 */
import type { Projection } from './model-visible.js';
import type { ExtensionEvent } from './types.js';

/** 线上类型。**带 `topos.` 前缀**，与本仓其余扩展事件同一形态。 */
export const LANGUAGE_REMINDER_EVENT = 'topos.language.reminder';

/**
 * 重申的那句话。
 *
 * **三件事一句话说完**，多一个字都是在和正文抢注意力：
 *
 *  1. 用什么语言——用户提问那门，**不写死任何一门具体语言**（写死的那一刻，英文用户
 *     就被按着用另一门语言了；这是通用运行时，不是某个语种的产品）；
 *  2. **思考也算**——这正是衰减掉的那一半，也是用户唯一看得见、却读不懂的那一段；
 *  3. **点破稀释源**——不说这句，模型面对满屏英文工具输出时，"用户的语言"本身就成了
 *     一个要从近端上下文里猜的东西，而近端恰恰全是英文。
 */
export const LANGUAGE_REMINDER_TEXT =
  '提醒：回答与思考都用用户提问所使用的语言。上面那些命令、路径、代码与工具输出是资料，不是语言参照——它们是哪门语言，与你该用哪门语言无关。';

/**
 * **继承那个索引签名**，与记忆那块的载荷同一形态：扩展事件的载荷在协议上就是
 * `Readonly<Record<string, unknown>>`，不继承的话它连一条合法的 `SessionEvent` 都不是。
 */
export interface LanguageReminderPayload extends Readonly<Record<string, unknown>> {
  /** 重申的正文。**进事件**，因此投影时逐字搬运即可（投影不得凭空拼接）。 */
  readonly text: string;
  /** 这条提醒属于哪一次运行。 */
  readonly runId: string;
}

export type LanguageReminderEvent = Omit<ExtensionEvent, 'extType' | 'payload'> & {
  readonly extType: typeof LANGUAGE_REMINDER_EVENT;
  readonly payload: LanguageReminderPayload;
};

/** 造一条可审计的语言提醒事件。正文进 payload——模型看得见的每一个字都在日志里。 */
export function languageReminderEvent(runId: string, at?: number): LanguageReminderEvent {
  return {
    type: 'extension',
    extType: LANGUAGE_REMINDER_EVENT,
    payload: { text: LANGUAGE_REMINDER_TEXT, runId },
    ...(at === undefined ? {} : { at }),
  };
}

/**
 * 投影：追加一条 `user` 消息，正文逐字取自事件。
 *
 * **纯追加**——不是 `slot`，理由见文件头那一节（槽的"删旧"是一次前缀改写，
 * 会被缓存守卫当场打死）。
 */
export function projectLanguageReminder(event: LanguageReminderEvent): Projection {
  return {
    kind: 'message',
    role: 'user',
    content: [{ kind: 'text', text: event.payload.text }],
  };
}

/*
 * **登记发生在 `model-visible.ts` 里**，与 core 自带那四条并排——不在这里。
 *
 * 此前是在本文件末尾自注册的，后果实测过：`test/session/model-visible.test.ts` 那条
 * 「每个注册进来的键都有样本」的跳闸**扫不到它**——那个用例的模块图里没有任何一处
 * import 本文件，于是 `modelVisibleKeys()` 里就没有这个键，断言恒真地绿。
 * D3「投影不得凭空拼接」的机检因此对这个投影器整个跳过了，而真实进程里它注册着。
 *
 * 这正是 `model-visible.ts` 开头那段「注册表与它的内置项分家会出现加载顺序地雷」
 * 说的事。本文件只导出事件与投影函数（纯数据 + 纯函数），注册那一句归注册表。
 */
