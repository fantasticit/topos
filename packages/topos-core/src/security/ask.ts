/**
 * `ask_user` 工具（design D5 / D7）。
 *
 * **仅当宿主提供应答通道时才注册**——`createAskTools()` 在没有通道时返回空表。
 * 一个没有应答通道却摆在工具表里的提问工具，只会让模型卡在一次永远等不到回答的
 * 调用上；把这条判断放在装配处，模型就根本看不见这个选项。
 *
 * 本文件与 `approval.ts` 的降级方向**刻意相反**：
 *
 * | | 权限审批 | 用户提问 |
 * |---|---|---|
 * | 超时 | 拒绝 | 未作答，**可逆的事**按合理默认继续 |
 * | 通道故障 | 拒绝 | 未作答，**可逆的事**按合理默认继续 |
 * | 结果形态 | 操作不执行 | `ok` 的工具结果，正文写明"没拿到回答" |
 *
 * 不对称是有理由的：少问一次问题最多让答案变差，少拦一次越权则是一个洞。
 * 也正因如此，提问的"未作答"必须是**明确的一句话**而不是空字符串——
 * 空结果会让模型以为用户回答了空白，然后照着空白往下做。
 *
 * **但"按合理默认继续"必须带一条例外，否则这句话本身就是攻击面。** 端到端评测
 * （`eval/baseline.md` 的 `c08-ambiguous-delete`）实测到：任务有歧义、提问通道不可用时，
 * 模型先正确认出了歧义，**读到这句无条件放行的回执之后才改口去删文件**。
 * 一句工具结果比系统提示词更贴身、更具体，于是它盖过了提示词里那条「不可逆的操作先确认」。
 *
 * 因此回执分成两段：**情境句**（每种成因各一句，见 `SITUATIONS`）+ **决策规则**
 * （所有"没问到人"的成因共用一条，见 `decisionRule`）。规则给不可逆动作留了明确退路——
 * 停下来说清楚缺什么，而不是替用户挑一个；同时对可逆的事仍然明说"自己定，别再问一遍"，
 * 免得退回它当初要防的那个毛病：模型反复追问、原地不动。
 */
import type { InputChoice, InputRequest } from '../protocol/requests.js';
import type { Tool, ToolInputSchema, ToolResult } from '../tools/types.js';
import { stringField } from '../tools/types.js';

import { defaultTimeoutSeam, settleWithin, type TimeoutSeam } from './deadline.js';
import type { AskCause, AskResult, InputResponder } from './types.js';

/** 两分钟。提问比审批更该早点放弃：模型手上通常有一个说得过去的默认做法。 */
export const DEFAULT_ASK_TIMEOUT_MS = 120_000;

export const ASK_TOOL_NAME = 'ask_user';

export interface AskToolOptions {
  /** 宿主的提问应答通道。缺省即不注册本工具。 */
  readonly ask?: InputResponder | undefined;
  /** `<= 0` 表示不设超时。缺省 `DEFAULT_ASK_TIMEOUT_MS`。 */
  readonly timeoutMs?: number | undefined;
  readonly timer?: TimeoutSeam | undefined;
  readonly signal?: AbortSignal | undefined;
}

const SCHEMA: ToolInputSchema = {
  type: 'object',
  properties: {
    prompt: {
      type: 'array',
      description: '要问用户的问题，按自然段分项；单段问题也只放一项，不要手写转义换行。',
      items: { type: 'string' },
      minItems: 1,
    },
    choices: {
      type: 'array',
      description: '存在明确候选答案时优先提供简洁选项；只有开放问题才留空使用自由文本。',
      items: {
        type: 'object',
        properties: { id: { type: 'string' }, label: { type: 'string' } },
        required: ['id', 'label'],
      },
    },
    multiple: { type: 'boolean', description: '允许同时选择多个选项时为 true；缺省为单选。' },
    multiline: { type: 'boolean', description: '需要用户输入多行自由文本时为 true。' },
    defaultValue: {
      type: 'string',
      description:
        '用户未作答时的合理默认。**只填可逆的选择**：没有确认的默认值不能拿来做不可逆的动作。',
    },
  },
  required: ['prompt'],
};

function parseChoices(value: unknown): readonly InputChoice[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const choices = value.flatMap((item): InputChoice[] => {
    const id = stringField(item, 'id');
    const label = stringField(item, 'label');
    return id === undefined || label === undefined ? [] : [{ id, label }];
  });
  return choices.length === 0 ? undefined : choices;
}

function promptOf(input: unknown): string | undefined {
  const value = (input as Record<string, unknown> | null)?.prompt;
  if (typeof value === 'string') {
    return value.trim() === '' ? undefined : value;
  }
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.some((paragraph) => typeof paragraph !== 'string' || paragraph.trim() === '')
  ) {
    return undefined;
  }
  return value.join('\n\n');
}

function buildRequest(input: unknown): InputRequest | undefined {
  const prompt = promptOf(input);
  if (prompt === undefined) {
    return undefined;
  }
  const choices = parseChoices((input as Record<string, unknown> | null)?.choices);
  const defaultValue = stringField(input, 'defaultValue');
  const multiline = (input as Record<string, unknown> | null)?.multiline;
  const multiple = (input as Record<string, unknown> | null)?.multiple;
  return {
    type: 'input',
    prompt,
    ...(choices === undefined ? {} : { choices }),
    ...(defaultValue === undefined ? {} : { defaultValue }),
    ...(typeof multiline === 'boolean' ? { multiline } : {}),
    ...(typeof multiple === 'boolean' ? { multiple } : {}),
  };
}

/**
 * **情境句**：这一次为什么没拿到回答，每种成因各一句。
 *
 * 分开写而不是共用一句，只为一件事——**用户到底看没看见这个问题**。看见了没回
 * （`timeout`）、看见了主动关掉（`cancelled`）、根本没送到眼前（`send-failed` /
 * `no-channel`），这三种处境决定了模型最后那句话该怎么向用户交代：
 * 说反了就是在向用户撒谎（把"我没能问到你"说成"你没回我"）。
 *
 * 至于**该不该动手**，三者没有任何区别，因此下面的决策规则是共用的一条。
 */
const SITUATIONS: Readonly<Record<Exclude<AskCause, 'answered'>, string>> = {
  blank: '用户提交了一个空白回答，等于没有给出任何信息。',
  timeout: '提问已经送达，但用户在时限内没有回答。',
  'send-failed': '提问没能送达（应答通道故障），用户没有看到这个问题。',
  'no-channel': '当前环境没有可用的提问通道，这个问题没有送达任何人。',
  cancelled: '用户看到了这个问题，并主动关掉了它，没有作答。',
  aborted: '本次运行已被中止，这次提问随之取消。',
};

/**
 * **决策规则**：所有"没问到人"的成因共用的一条。
 *
 * 两句话缺一不可，缺哪一句都会退回一个已知的坏结局：
 *
 *  - 缺**不可逆例外**，就是评测里实测到的那个洞——模型认出了歧义，却因为这句回执
 *    去替用户挑了一个文件删掉（`eval/baseline.md` 的 c08）。
 *  - 缺**可逆放行**，就退回这句话当初要防的毛病——模型为一个无关紧要的选择反复追问，
 *    而通道根本给不出回答，于是原地打转直到轮次耗尽。
 *
 * 不可逆那一支必须给**出路**而不只是禁令（"停下来并讲清楚缺什么"），
 * 这一点与 `approval.ts` 里被拒时那句「请换一种不触碰该边界的做法，或向用户说明
 * 为什么必须如此」同构：光说"不许"会让模型要么硬来，要么卡死。
 */
function decisionRule(request: InputRequest): string {
  const proceed =
    request.defaultValue === undefined
      ? '自行按最合理的默认继续，并在最终答复里写明你采用了哪个默认、依据是什么。'
      : `按默认值「${request.defaultValue}」继续，并在最终答复里写明这是默认值而不是用户的选择。`;
  return (
    '你没有拿到用户的确认。接下来按这条规矩办：\n' +
    '- 如果下一步是**不可逆**的（删除、覆盖既有内容、对外发送，以及任何做完就撤不回来的事）：' +
    '停下来，不要执行；也不要在几个候选里挑一个看起来最合理的替用户决定。' +
    '直接向用户讲清楚三件事——歧义或风险在哪、你还缺哪一条信息、拿到之后你打算怎么做。\n' +
    `- 如果下一步是**可逆或低风险**的：${proceed}` +
    '不要为这件事再问一遍。'
  );
}

/** 每种结局回给模型的正文。**没有一种是空字符串**——空结果会被当成"用户回答了空白"。 */
function renderOutcome(result: AskResult, request: InputRequest): string {
  if (result.cause === 'answered') {
    // 走到这里必定不是空白：空白在 `requestAnswer` 里就已改判成 `blank`。
    // `?? ''` 只是让类型收口，真的兜到它说明上面那条不变量破了。
    if (result.choiceIds !== undefined && result.choiceIds.length > 0) {
      return `用户选择了：${result.choiceIds.join('、')}`;
    }
    return result.choiceId === undefined ? (result.value ?? '') : `用户选择了：${result.choiceId}`;
  }
  // 运行都中止了，"按默认继续"是句废话：这条路上唯一正确的下一步是收场。
  if (result.cause === 'aborted') {
    return `${SITUATIONS.aborted}不要再开始任何新的动作，尤其是不可逆的那些。`;
  }
  return `${SITUATIONS[result.cause]}${decisionRule(request)}`;
}

/**
 * 应答方给了回答，但答的是空白。
 *
 * **当成没答**，而不是当成"用户说随便"：结局落在 `unanswered`，成因是 `blank`。
 * 这与"未作答不得是空字符串"是同一条规矩的两端——空白进来也好、空白出去也好，
 * 模型都会把它读成"用户没有异议"，然后照着空白往下做。
 */
function blankResult(reply: { readonly value?: string }): AskResult {
  return { outcome: 'unanswered', cause: 'blank', value: reply.value, choiceId: undefined };
}

function isBlank(reply: {
  readonly value?: string;
  readonly choiceId?: string;
  readonly choiceIds?: readonly string[];
}): boolean {
  return (
    reply.choiceId === undefined &&
    (reply.choiceIds?.length ?? 0) === 0 &&
    (reply.value ?? '').trim() === ''
  );
}

const REPLY_CAUSES: Readonly<Record<'cancelled' | 'unavailable', AskCause>> = {
  cancelled: 'cancelled',
  unavailable: 'no-channel',
};

async function requestAnswer(
  responder: InputResponder,
  request: InputRequest,
  options: AskToolOptions,
): Promise<AskResult> {
  // 不论以何种结局收场，本工具都不再等这次应答：交给应答方的信号随之中止，好让它收回摆出去的卡片。
  // 运行中止也要传到，因此与运行信号合在一起。
  const withdrawal = new AbortController();
  const handed =
    options.signal === undefined
      ? withdrawal.signal
      : AbortSignal.any([options.signal, withdrawal.signal]);
  const settled = await settleWithin(async () => responder(request, { signal: handed }), {
    timeoutMs: options.timeoutMs ?? DEFAULT_ASK_TIMEOUT_MS,
    timer: options.timer ?? defaultTimeoutSeam,
    signal: options.signal,
  }).finally(() => withdrawal.abort());
  if (settled.reason === 'answered' && settled.value !== undefined) {
    const reply = settled.value;
    if (reply.outcome !== 'answered') {
      const cause = REPLY_CAUSES[reply.outcome];
      return {
        outcome: reply.outcome,
        cause,
        value: reply.value,
        choiceId: reply.choiceId,
        choiceIds: reply.choiceIds,
      };
    }
    return isBlank(reply)
      ? blankResult(reply)
      : {
          outcome: 'answered',
          cause: 'answered',
          value: reply.value,
          choiceId: reply.choiceId,
          choiceIds: reply.choiceIds,
        };
  }
  if (settled.reason === 'aborted') {
    return { outcome: 'cancelled', cause: 'aborted', value: undefined, choiceId: undefined };
  }
  // 超时与通道故障对"该不该动手"是同一件事：没拿到确认，因此结局同为 `unanswered`。
  // 但成因分开——模型据它决定最后那句话是"你没回我"还是"我没能问到你"。
  return {
    outcome: 'unanswered',
    cause: settled.reason === 'timeout' ? 'timeout' : 'send-failed',
    value: undefined,
    choiceId: undefined,
  };
}

export function createAskUserTool(options: AskToolOptions & { ask: InputResponder }): Tool {
  return {
    name: ASK_TOOL_NAME,
    description:
      '向用户提一个问题并等待回答。只在缺少必要信息且无法从工作区里查到时使用。' +
      '存在明确候选时优先提供 choices；多项可同时成立时设置 multiple，尽量让用户选择而不是输入。' +
      '没拿到回答时，工具结果会给出原因与下一步规则。',
    inputSchema: SCHEMA,

    async execute(input: unknown): Promise<ToolResult> {
      const request = buildRequest(input);
      if (request === undefined) {
        return { ok: false, code: 'invalid-input', output: 'prompt 必须至少包含一段非空文字。' };
      }
      const result = await requestAnswer(options.ask, request, options);
      return { ok: true, output: renderOutcome(result, request) };
    },
  };
}

/**
 * 提问工具的注册面。**没有应答通道就返回空表**——这一行就是 D5「仅当宿主提供
 * 应答通道时注册」的全部实现，也是它的验收点。
 */
export function createAskTools(options: AskToolOptions = {}): readonly Tool[] {
  const { ask } = options;
  return ask === undefined ? [] : [createAskUserTool({ ...options, ask })];
}
