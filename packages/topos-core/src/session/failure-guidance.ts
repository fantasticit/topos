/**
 * **在撞满失败预算之前，把预算这件事告诉模型。**
 *
 * ## 缺陷：刹车对被刹的那一方不可见
 *
 * 失败预算（`loop/failure.ts`）是一道对模型完全不透明的闸。模型看到的只是一条条
 * 工具错误，而"要不要换个写法再试一次"在它眼里永远划算——它不知道有个计数器在走，
 * 也不知道自己离终止还有几步。于是这道闸只有一种响法：**急停**。运行在模型毫无准备
 * 时被掐断，而此刻它往往一个结论都还没交出来。
 *
 * 实测事故的形态是这样的：一个只读运行里的模型为了把报告存进文件，用 shell 写、
 * 换语言运行时的文件 API 写、再换第三种写法……反复十几次直到预算撞满。它每一步都
 * 在"合理地换一条路"，而没有任何一处告诉过它这条路整体上已经不通了。
 *
 * ## 为什么不是"把上限调大就完了"
 *
 * 调大只是把急停推后。一个在原地打转的模型，给它二百次预算它就转二百次——而每一次
 * 都是一次完整的模型请求。**要改的是行为，不是圈数。** 上限该调大（12 对一次 3000 轮
 * 的运行确实太小），但那是另一件事：它解决"正常探索被误伤"，这里解决"打转不自知"。
 *
 * ## 为什么是两档，而不是一档或每次
 *
 * 两档各说一件事，一档说不完：
 *
 *  - **过半**那一档说的是「**停下来诊断**」。此刻还剩一半额度，够模型去做几次只读的
 *    现场勘查（文件在不在、命令在不在 `PATH` 里、退出码和标准错误的原文是什么）。
 *  - **四分之三**那一档说的是「**把手里的东西交出去**」。此刻已经来不及诊断了，
 *    再试探几次就是终止，而终止时没有结论，之前烧掉的全部轮次就都白烧了。
 *
 * **不是每次失败都提醒**：一条长运行里那会变成几百段重复文本挂在上下文里，
 * 既占 token，又会因为太频繁而被模型当成背景噪声——提醒的有效性和它的稀有度绑在一起。
 *
 * ## 它为什么不上对话
 *
 * 与语言提醒同一条规矩（`language-reminder.ts`）：这是**会话事件**，不是展示事件。
 * 用户要看的是模型说的话，不是运行时对模型的碎碎念。观察轨迹仍通过显式登记的最小
 * 回放载荷核验模型实际读到的正文，不发送展示帧。
 */
import type { Projection } from './model-visible.js';
import type { ExtensionEvent } from './types.js';

/** 线上类型。**带 `topos.` 前缀**，与本仓其余扩展事件同一形态。 */
export const FAILURE_GUIDANCE_EVENT = 'topos.failure.guidance';

/**
 * 触发档位：**已用预算占上限的比例**。
 *
 * 用比例不用绝对次数：上限本身是部署决定（库默认 12，宿主装配成两百上下），
 * 写死"第 6 次时提醒"在前者刚好过半，在后者则是刚开始就喊——而那时它什么都不说明。
 *
 * 严格递增，且 `state.guidanceLevels` 里每一份预算的值都是这张表的下标。
 */
export const FAILURE_GUIDANCE_THRESHOLDS: readonly number[] = [0.5, 0.75];

/**
 * 哪一份预算在告急。
 *
 * 两份预算是两把尺子（`loop/failure.ts`），**告急时该做的事也不同**：
 * `tool` 那份说"这条路走不通"，下一步是查现场、找根因；`retryable` 那份说"这条路太慢"，
 * 下一步是缩小范围或换一条更快的路。合成一句话，对其中一半的情形就是错的建议。
 *
 * **这段话自己过期过一次**：它原本把"放到后台去跑"列为超时那份的下一步，而同一文件
 * 下面那一节已经论证过那个动作不是每个部署都给得了、并把它从正文里删掉了——
 * 改了正文、改了设计文档，唯独漏了这段类型注释，而它恰好是那句话的原始出处。
 */
export type FailureBudgetKind = 'tool' | 'retryable';

export interface FailureGuidancePayload extends Readonly<Record<string, unknown>> {
  /** 提醒正文。**进事件**，因此投影时逐字搬运即可（投影不得凭空拼接）。 */
  readonly text: string;
  /** 这条提醒属于哪一次运行。 */
  readonly runId: string;
  /** 发这条提醒时已经用掉的失败预算。 */
  readonly used: number;
  /** 本次运行的失败预算上限。 */
  readonly limit: number;
  /** 这是第几档（`FAILURE_GUIDANCE_THRESHOLDS` 的下标）。 */
  readonly level: number;
  /** 逼近上限的是哪一份预算。 */
  readonly budget: FailureBudgetKind;
}

export type FailureGuidanceEvent = Omit<ExtensionEvent, 'extType' | 'payload'> & {
  readonly extType: typeof FAILURE_GUIDANCE_EVENT;
  readonly payload: FailureGuidancePayload;
};

export interface FailureGuidanceInput {
  readonly runId: string;
  readonly used: number;
  readonly limit: number;
  readonly level: number;
  /** 逼近上限的是哪一份预算。两份告急时该做的事不同，正文据它换措辞。 */
  readonly budget: FailureBudgetKind;
  /**
   * 最近几次失败的错误码，**从新到旧**。
   *
   * 带上它是因为"你失败了很多次"本身没有指向性，而"最近三次都是 `command-failed`"
   * 直接就是诊断的起点。空表时那一句整段不出现——编一句"错误码未知"只是噪声。
   */
  readonly recentCodes: readonly string[];
}

/** 两份预算各自的说法。**不合成一句**：告急之后该做的事本来就不同。 */
const BUDGET_LABELS: Readonly<Record<FailureBudgetKind, string>> = {
  tool: '工具失败预算（命令跑了但失败）',
  retryable: '超时预算（命令跑了但没跑完）',
};

/** 一次运行里预算的现状。两档共用的抬头，措辞与终止消息同源。 */
function statusLine(input: FailureGuidanceInput): string {
  const codes =
    input.recentCodes.length === 0
      ? ''
      : `最近几次失败的错误码依次是：${input.recentCodes.join('、')}。`;
  return `本次运行的${BUDGET_LABELS[input.budget]}已用 ${input.used}/${input.limit}。${codes}`;
}

/**
 * 第一档的**可执行建议**，两份预算各一套。
 *
 * ## 为什么必须分叉
 *
 * 这一处曾经只有 `tool` 那一套，`retryable` 跟着用同一段——独立评审点破了它：
 * 一次纯超时的运行收到的是「去读**退出码与标准错误的原文**」，而超时进程的退出码是
 * `null`、标准错误常常整段是空的。那条建议对它逐字无效，而真正该说的当时只出现在
 * **撞满之后的终止消息**里——而这一节存在的全部意义就是**在撞满之前**说话。
 *
 * 更难看的是当时文档里已经写着"两份的下一步本来就不同"，代码却只换了抬头那个名词。
 * 这一段现在是那句话的兑现。
 *
 * ## 只推荐**每个部署都给得了**的动作
 *
 * 第一版分叉推荐了两件事，下一轮评审逐条证伪：
 *
 *  - **「给这条命令更长的墙钟」在默认路径上是空操作**。命令工具那一格是
 *    `Math.min(模型给的, 部署封的顶)`，入参说明逐字写着"只能比工具配置更短"。
 *    模型没自己调短过时，超时就是撞了那个顶，照这条建议再来一次会被夹回原值、
 *    白等一个完整墙钟、再记一次超时——正是这条提醒要阻止的那个动作。
 *    所以现在这句话带着前提（"若你此前主动调短过"）与限定（"越不过部署封的顶"）。
 *  - **「放到后台去跑」不是每个部署都有**。那一格入参只在装配点接了长驻进程注册表时
 *    才进 schema，而其中一个组合根没接；模型照着填会被静默忽略，命令照旧在前台跑，
 *    再超时一次。**整句删掉**——按能力有无分别措辞需要提醒知道这次装了什么，
 *    而这一层不认识装配。
 *
 * 留下的两条（缩小范围、换更快的路）在任何部署里都成立，收尾那句"时间给不够就报结论"
 * 同理。**宁可少说一条，不要说一条模型照做会再烧一轮的。**
 */
const DIAGNOSE_STEPS: Readonly<Record<FailureBudgetKind, string>> = {
  tool:
    '如果同一个目标你已经换过两种以上写法仍然失败，那就不是写法的问题——' +
    '再换第三种写法只会得到同样的结果。改为用只读手段把现场查清楚：' +
    '目标是否存在、命令是否可执行、退出码与标准错误的原文说了什么。\n' +
    '若根因是本次运行给不了的东西（权限不足、依赖缺失、目标不存在），' +
    '不要继续尝试——把它作为结论说出来，并指出需要什么才能继续。',
  retryable:
    '超时说的是这条路没跑完，不是它走不通——原样再跑一遍多半还是同样的结果，' +
    '而每一次都要白等一个完整的墙钟。先判断它为什么慢：' +
    '是本来就要跑这么久（装依赖、编译、拉大文件），还是它卡住了。\n' +
    '能缩小就缩小：只处理这一次真正需要的那一部分，或者换一条更快的路。' +
    '若你此前主动把这条命令的墙钟上限调短过，可以放宽它——但只放宽得到工具允许的那个上限，' +
    '越不过部署方封的顶。\n' +
    '若这件事本来就需要比本次运行允许的更长时间，不要继续重试——' +
    '把这一点作为结论说出来，并指出它大概需要多久。',
};

/**
 * 第一档：**停下来诊断**。
 *
 * 按"先停、再查、再决定"排，顺序不能换——先给出诊断手段而不先说停，
 * 模型会把勘查混在重试里继续试。
 *
 * **明令禁止"换个写法再试一次"**：那正是实测事故里烧掉全部预算的那个动作，
 * 而它在每一步的局部看来都是合理的。
 */
function diagnoseText(input: FailureGuidanceInput): string {
  return (
    `${statusLine(input)}\n` +
    '先停下重试。在发出下一次同类调用之前，说出这些失败的根因是什么。\n' +
    `${DIAGNOSE_STEPS[input.budget]}`
  );
}

/**
 * 第二档那句警告，同样两份各一套。
 *
 * 第二档的**要求**两份是同一个（把手里的东西交出去），但"再拖下去会怎样"不同：
 * 一份烧的是模型调用，一份烧的是用户的墙钟。后者要说出口——否则模型读不出
 * "现在收手"的紧迫性来自哪里。
 */
const WRAP_UP_WARNINGS: Readonly<Record<FailureBudgetKind, string>> = {
  tool:
    '按同样的方式继续重试，本次运行很快会因失败预算耗尽而终止，' +
    '而终止时你还没有交付任何结论——此前烧掉的轮次会一并作废。',
  retryable:
    '再撞几次超时，本次运行就会因超时预算耗尽而终止，' +
    '而每一次超时都要白等一个完整的墙钟——用户此刻已经等了很久，' +
    '且终止时你还没有交付任何结论。',
};

/**
 * 第二档：**交付**。
 *
 * 此刻不再要求诊断——额度已经不够做一次完整的勘查了。这一档唯一的要求是把
 * 已经查明的东西变成结论，否则运行会在没有任何产出的情况下终止，
 * 而此前烧掉的全部轮次一并作废。
 */
function wrapUpText(input: FailureGuidanceInput): string {
  const left = Math.max(input.limit - input.used, 0);
  return (
    `${statusLine(input)}剩余 ${left} 次。\n` +
    `${WRAP_UP_WARNINGS[input.budget]}\n` +
    '现在停止试探性调用，把已经查明的事实、失败的根因、以及继续下去需要什么，' +
    '整理成结论交出去。确有把握能一次成功的收尾动作可以做，反复试探不行。'
  );
}

/**
 * 造一条可审计的提醒事件。**正文在这里生成并写进 payload**——模型看得见的每一个字
 * 都在日志里，投影那边一个字都不拼。
 *
 * 超出档位表时退回最后一档：档位是调用方算出来的下标，越界该得到一条仍然说得通的
 * 提醒，而不是一条空消息或一次抛错。
 */
export function failureGuidanceEvent(
  input: FailureGuidanceInput,
  at?: number,
): FailureGuidanceEvent {
  const text = input.level <= 0 ? diagnoseText(input) : wrapUpText(input);
  return {
    type: 'extension',
    extType: FAILURE_GUIDANCE_EVENT,
    payload: {
      text,
      runId: input.runId,
      used: input.used,
      limit: input.limit,
      level: input.level,
      budget: input.budget,
    },
    ...(at === undefined ? {} : { at }),
  };
}

/**
 * 投影：追加一条 `user` 消息，正文逐字取自事件。
 *
 * **纯追加**，与语言提醒同一形态（命名槽的"删旧"是一次前缀改写，会被模型客户端的
 * 缓存守卫当场打死，理由写在 `language-reminder.ts` 的文件头）。
 */
export function projectFailureGuidance(event: FailureGuidanceEvent): Projection {
  return {
    kind: 'message',
    role: 'user',
    content: [{ kind: 'text', text: event.payload.text }],
  };
}

/*
 * **登记发生在 `model-visible.ts` 里**，不在这里——理由与语言提醒那一条逐字相同：
 * 在本文件末尾自注册的话，那条「每个注册进来的键都有样本」的机检扫不到它
 * （用例的模块图里没有任何一处 import 本文件），断言会恒真地绿。
 */
