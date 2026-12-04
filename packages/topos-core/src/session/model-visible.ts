/**
 * 模型可见事件的注册表：**注册的是投影器本身**（`topos-pluggable-core` D1/D2/D3）。
 *
 * ## 它替换掉了什么，又没有替换掉什么
 *
 * 「模型可见即已记录」此前靠三件套：`MODEL_VISIBLE` 的闭合联合、`derive.ts` 里
 * `{[K in ModelVisibleEventType]: Projector<K>}` 的键穷举、以及包外拿不到的 `PROVENANCE`。
 * 前两件与"事件类型可以由能力块自己带进来"直接对立——每加一种模型可见输入，
 * 都要动 `session/types.ts` 与 `session/derive.ts` 两个骨架文件。
 *
 * 裁决：**没有投影器的事件类型根本注册不进来**。签名就是那道闸，不是一句约定。
 * 编译期穷举因此变成装配期强制——不变量的实质（每个模型可见事件都有一条确定的
 * 投影规则）一字未失，失去的只是 TS 的提醒。补偿是一条静态扫描的跳闸用例
 * （`test/session/model-visible.test.ts`），它照 `seam-construction.test.ts` 的做法
 * 直接扫源码树，确认 `ModelVisibleEvent` 联合里的每一支都有人注册过投影器。
 *
 * **第三件套一个字没动**：投影器交出的是 `Projection`——**纯数据**，没有 `PROVENANCE`
 * 也没有 `origin`。印章由 `derive.ts` 在调用之后盖。扩展因此永远造不出一条合法的
 * `ModelMessage`，也就永远伪造不出"日志里没有的模型可见内容"。
 *
 * ## D3：投影不得凭空拼接，从人守变成机检
 *
 * 投影器是**纯函数**，且**输出必须能在事件字段里逐字找到**。包裹文本（「以下是你此前
 * 记住的事实」一类）必须写进事件本身，不能在投影时拼上去——否则它就是一段模型可见
 * 却未被记录的内容。用例喂一批样本事件，逐字比对投影产物里的每一个字符串，
 * 凭空造出来的当场红。`kind`（`text` / `tool_use` / …）是**结构**不是内容，不在比对面里。
 *
 * ## 为什么 core 自己的四条也走这张表
 *
 * 留两份（一份编译期穷举、一份运行时注册）就等于给不变量配了两个真相来源，而跳闸
 * 用例只能盯住其中一个。四条一起走注册表之后，"每个模型可见事件都有投影器"这句话
 * 在**同一处**成立或不成立。
 */
import { createDisposer, type Disposer } from '../registry/disposer.js';

import {
  FAILURE_GUIDANCE_EVENT,
  projectFailureGuidance,
  type FailureGuidanceEvent,
} from './failure-guidance.js';
import {
  LANGUAGE_REMINDER_EVENT,
  projectLanguageReminder,
  type LanguageReminderEvent,
} from './language-reminder.js';
import {
  TIME_GUIDANCE_EVENT,
  projectTimeGuidance,
  type TimeGuidanceEvent,
} from './time-guidance.js';

import type {
  AssistantMessageEvent,
  ExtensionEvent,
  MessageAttachment,
  ModelContentBlock,
  ModelRole,
  SessionEvent,
  SystemPromptEvent,
  ToolResultEvent,
  UserMessageEvent,
} from './types.js';

/**
 * 一次投影的产物。**纯数据**：没有出身戳，也没有会话与序号——那三样由 `derive.ts` 补。
 *
 * 四支对应四种真实形态，不合并：
 *  - `system`：系统提示词，永远排在最前，后装配的顶替先前的；
 *  - `message`：追加一条消息，绝大多数事件走这一支；
 *  - `replace`：顶掉 `replacesThroughSeq` 及之前派生出的全部消息，并**站在它们的位置上**
 *    （压缩摘要唯一的形态，理由见 `derive.ts`）。
 *  - `slot`：同一命名槽只保留最新一条，空内容清除该槽；用于可刷新上下文快照。
 */
export type Projection =
  | { readonly kind: 'system'; readonly content: readonly ModelContentBlock[] }
  | {
      readonly kind: 'message';
      readonly role: ModelRole;
      readonly content: readonly ModelContentBlock[];
    }
  | {
      readonly kind: 'replace';
      readonly role: ModelRole;
      readonly replacesThroughSeq: number;
      readonly content: readonly ModelContentBlock[];
      /** 只遮蔽完全匹配的请求受众；旧事件不带该字段，继续保持全局替换语义。 */
      readonly audience?: Readonly<Record<string, string>>;
    }
  | {
      readonly kind: 'slot';
      readonly slot: string;
      readonly role: ModelRole;
      readonly content: readonly ModelContentBlock[];
      /** 只向完全匹配的请求受众投影；无受众消费者看不到任何受限投影。 */
      readonly audience?: Readonly<Record<string, string>>;
    };

/**
 * 一条投影规则：吃一个事件，吐一份投影产物。
 *
 * **必须是纯函数**：不读进程内状态、不写任何东西、同一个事件两次投影逐字相同。
 * 投影是"日志 → 模型历史"的确定性映射，掺进外部状态之后重放就不再可复现。
 */
export type ModelVisibleProjector<E = SessionEvent> = (event: E) => Projection;

/** 擦除后的形态：表里存的是这个，取用点自己知道事件的真实类型。 */
type ErasedProjector = (event: never) => Projection;

export const MODEL_VISIBLE_DUPLICATE_CODE = 'MODEL_VISIBLE_PROJECTOR_DUPLICATE';

export class ModelVisibleRegistryError extends Error {
  readonly code: string;
  readonly key: string;

  constructor(code: string, key: string, message: string) {
    super(`[${code}] ${message}`);
    this.name = 'ModelVisibleRegistryError';
    this.code = code;
    this.key = key;
  }
}

/**
 * **投影键**：core 自己的事件取 `type`，扩展事件取信封里的 `extType`。
 *
 * 扩展事件为什么要套信封（`{ type: 'extension', extType, payload }`）而不是直接把
 * `type` 开放成 `string`：`SessionEvent` 是个判别联合，多一支 `type: string` 会让
 * **全仓每一处 `event.type === '…'` 的收窄当场失效**——那不是"开放"，那是把类型面
 * 整个拆掉。信封只加一支字面量判别支，core 的收窄一处都不受影响，而 core 也从此
 * 不必再为任何一个能力块改这个联合。
 *
 * 形态与协议层的 `$unknown` 逃生舱一致（`protocol/codec.ts`）：**线上不认识的事件**
 * 与**日志里不认识的事件**是同一件事的两侧，用同一种信封表达。
 */
export function projectionKeyOf(event: SessionEvent): string {
  return event.type === 'extension' ? event.extType : event.type;
}

const projectors = new Map<string, ErasedProjector>();

/**
 * 登记一种模型可见事件及其投影规则。返回幂等的撤销句柄。
 *
 * **重复登记一律拒绝**，与提示词节撞 id 同一条理由：后注册者悄悄顶掉先注册者，
 * 在这里的后果比"提示词少一节"严重得多——顶掉 `user.message` 的投影规则，
 * 等于让一个能力块改写模型对整段历史的看法，而没有任何东西会报错。
 */
export function registerModelVisibleEvent<E = SessionEvent>(
  key: string,
  projector: ModelVisibleProjector<E>,
): Disposer {
  if (projectors.has(key)) {
    throw new ModelVisibleRegistryError(
      MODEL_VISIBLE_DUPLICATE_CODE,
      key,
      `模型可见事件 ${key} 已经登记过投影规则了；顶掉它等于改写模型看到的历史。`,
    );
  }
  const erased = projector as ErasedProjector;
  projectors.set(key, erased);
  return createDisposer(() => {
    if (projectors.get(key) === erased) {
      projectors.delete(key);
    }
  });
}

/** 取一条投影规则。查不到即"这种事件不是模型可见的"——记账事实，投影跳过它。 */
export function modelVisibleProjectorOf(key: string): ModelVisibleProjector | undefined {
  return projectors.get(key) as ModelVisibleProjector | undefined;
}

/** 已登记的全部投影键。登记顺序，core 自带的七条排在最前。 */
export function modelVisibleKeys(): readonly string[] {
  return [...projectors.keys()];
}

// ── D3：投影不得凭空拼接（可机检的契约） ──────────────────────────────────

/** 一个值里出现过的全部字符串字面量（含嵌套对象与数组）。 */
function stringLeaves(value: unknown, into: Set<string>): Set<string> {
  if (typeof value === 'string') {
    into.add(value);
  } else if (Array.isArray(value)) {
    for (const item of value) {
      stringLeaves(item, into);
    }
  } else if (typeof value === 'object' && value !== null) {
    for (const nested of Object.values(value)) {
      stringLeaves(nested, into);
    }
  }
  return into;
}

/**
 * 投影产物里**不是从事件里搬来**的字符串。空表即合规。
 *
 * 这就是 D3 那条契约的可执行形态：**投影器是纯函数，输出必须能在事件字段里逐字找到**。
 * 包裹文本（「以下是你此前记住的事实」一类）必须写进事件本身——在投影时拼上去的话，
 * 它就是一段模型可见却未被记录的内容，「模型可见即已记录」当场破功。
 *
 * `kind`（`text` / `tool_use` / …）**不在比对面里**：它是块的**结构**，由投影器决定，
 * 本来就不该出现在事件里。除它之外的每一个字符串都必须有出处。
 *
 * **转出来给扩展包用**（`@topos/core/extension`）而不是留在 core 的用例里：core 不解释
 * 扩展事件，也就机检不了它们，这条纪律只能由扩展自己守——那就至少让它们守的是**同一份
 * 判据**，而不是各自抄一遍然后慢慢分叉。
 */
export function fabricatedStrings(event: unknown, projection: Projection): readonly string[] {
  const known = stringLeaves(event, new Set<string>());
  const produced = new Set<string>();
  for (const block of projection.content) {
    const fields = Object.entries(block as unknown as Record<string, unknown>).filter(
      ([name]) => name !== 'kind',
    );
    stringLeaves(Object.fromEntries(fields), produced);
  }
  return [...produced].filter((one) => !known.has(one));
}

/** 守卫逮到凭空拼接时报上去的那份材料。 */
export interface FabricatedProjectionNotice {
  /** 投影键：core 自己的事件是 `type`，扩展事件是信封里的 `extType`（带来源的命名空间）。 */
  readonly key: string;
  /** 被降级的**那一条事件**本身。排障要看的是它，光有类型名定位不到是哪一条。 */
  readonly event: unknown;
  /** 投影产物里在事件字段中逐字找不到的那些字符串，与 `fabricatedStrings` 同一份。 */
  readonly fabricated: readonly string[];
}

/**
 * 守卫过的投影规则。返回 `undefined` 表示**这一次投影按"投影器不在场"处理**，
 * 与 `derive.ts` 里「没有登记投影规则的扩展事件被直接跳过」逐字同义。
 *
 * **返回类型刻意不是 `Projection`**：它与 `ModelVisibleProjector` 不兼容，于是接线处
 * 漏接 `undefined` 那一支是**编译错误**而不是运行期的空消息。降级若退化成"投一条空
 * 内容的消息"，模型历史里会多出一条谁也解释不了的空消息——那不是跳过。
 */
export type GuardedModelVisibleProjector<E = SessionEvent> = (event: E) => Projection | undefined;

/**
 * 给一条投影规则套上 D3 的**运行期强制**：每投一次当场跑一遍 `fabricatedStrings`，
 * 判据非空即把这一次投影降级成"投影器不在场"，并（若装了回调）把材料报出去。
 *
 * 为什么必须是运行期而不是用例：`fabricatedStrings` 至今只是一份判据，仓内三个包在
 * 自己的用例里调它——**而第三方插件的用例我们不跑**。第三方能注册投影器之后，
 * 一份只在我们自己的用例里生效的判据就只是劝告。
 *
 * 三条裁决，每条都有它的反面：
 *
 *  - **降级而不是抛错**：抛错会让一个第三方投影器的 bug 打死整次会话重建，
 *    而重建是排障最后的手段；
 *  - **降级而不是照投**：照投等于让**重建不出来的正文**进模型历史——包一旦被禁用、
 *    卸载或改了一个字节，那段模型真看过的正文就永久消失，正是这条约束要防的事；
 *  - **出声走可选回调**：缺席即"没人看"，不是崩溃。core 不认识宿主的通知通道，
 *    把它写死在这里等于让 core 认识一件它不该认识的事。
 *
 * 降级是**按次**的：同一个投影器碰上老实的事件照投不误。投影器是纯函数，一次拼接
 * 不构成"它永远会拼"，把整条规则拉黑会连带吞掉本来重建得出来的历史。
 *
 * **投影器自己抛错不在守卫的管辖内**：那是 bug 不是拼接，语义不同，一并吞掉会让
 * 一个崩溃的投影器伪装成"这种事件本来就不进模型历史"。
 */
export function guardModelVisibleProjector<E = SessionEvent>(
  key: string,
  projector: ModelVisibleProjector<E>,
  onFabricated?: (notice: FabricatedProjectionNotice) => void,
): GuardedModelVisibleProjector<E> {
  return (event) => {
    const projection = projector(event);
    const fabricated = fabricatedStrings(event, projection);
    if (fabricated.length === 0) {
      return projection;
    }
    onFabricated?.({ key, event, fabricated });
    return undefined;
  };
}

/*
 * ── core 自带的四条投影规则 ───────────────────────────────────────────────
 *
 * 插件交给模型的输入一律是写入时封存了投影的扩展事件，core 不再为任何插件保留事件类型。
 */

function text(value: string): ModelContentBlock {
  return { kind: 'text', text: value };
}

function attachmentBlocks(
  attachments: readonly MessageAttachment[] | undefined,
): ModelContentBlock[] {
  return (attachments ?? []).map((attachment) =>
    attachment.mediaType === undefined
      ? { kind: 'blob', locator: attachment.locator }
      : { kind: 'blob', locator: attachment.locator, mediaType: attachment.mediaType },
  );
}

function message(role: ModelRole, content: readonly ModelContentBlock[]): Projection {
  return { kind: 'message', role, content };
}

registerModelVisibleEvent<SystemPromptEvent>('system.prompt', (event) => ({
  kind: 'system',
  content: [text(event.text)],
}));

registerModelVisibleEvent<UserMessageEvent>('user.message', (event) =>
  message('user', [text(event.text), ...attachmentBlocks(event.attachments)]),
);

registerModelVisibleEvent<AssistantMessageEvent>('assistant.message', (event) => {
  const content: ModelContentBlock[] = [];
  // 不请求推理摘要时文字为空而续传状态仍在：只看文字就会把续传状态一起丢掉。
  const hasText = event.reasoning !== undefined && event.reasoning !== '';
  if (hasText || event.reasoningReplay !== undefined) {
    content.push({
      kind: 'reasoning',
      text: event.reasoning ?? '',
      ...(event.reasoningReplay === undefined ? {} : { replay: event.reasoningReplay }),
    });
  }
  if (event.text !== undefined && event.text !== '') {
    content.push(text(event.text));
  }
  for (const call of event.toolCalls ?? []) {
    content.push(
      call.input === undefined
        ? { kind: 'tool_use', callId: call.callId, name: call.name }
        : { kind: 'tool_use', callId: call.callId, name: call.name, input: call.input },
    );
  }
  return message('assistant', content);
});

/*
 * **语言提醒**：事件与投影函数住在 `language-reminder.ts`（那里有为什么要有这条的全部
 * 论证），注册这一句留在这儿与另外四条并排——分家的后果见那份文件里的说明。
 *
 * 只 import 类型与纯函数，不产生运行时环。
 */
registerModelVisibleEvent<LanguageReminderEvent>(LANGUAGE_REMINDER_EVENT, projectLanguageReminder);

/*
 * **失败预算的自救提醒**。同上：正文与论证在 `failure-guidance.ts`，注册这一句留在这儿。
 */
registerModelVisibleEvent<FailureGuidanceEvent>(FAILURE_GUIDANCE_EVENT, projectFailureGuidance);
registerModelVisibleEvent<TimeGuidanceEvent>(TIME_GUIDANCE_EVENT, projectTimeGuidance);

/**
 * 工具结果里**标了 `modelVisible`** 的图像附件，按定位符投成 `blob` 块，紧跟在结果之后。
 *
 * 定位符与媒体类型都逐字取自事件，投影不拼任何东西；字节在请求时按定位符现取
 * （`loop/inline-media.ts`），端点形状的改写归请求装配（`model/openai/request.ts`）。
 */
function visibleImageBlocks(event: ToolResultEvent): ModelContentBlock[] {
  return (event.attachments ?? [])
    .filter(
      (attachment) => attachment.modelVisible === true && attachment.mediaType.startsWith('image/'),
    )
    .map((attachment) => ({
      kind: 'blob',
      locator: attachment.locator,
      mediaType: attachment.mediaType,
    }));
}

registerModelVisibleEvent<ToolResultEvent>('tool.result', (event) =>
  message('tool', [
    event.isError === undefined
      ? { kind: 'tool_result', callId: event.callId, output: event.output }
      : { kind: 'tool_result', callId: event.callId, output: event.output, isError: event.isError },
    ...visibleImageBlocks(event),
  ]),
);

/**
 * core 自带那四种的**快照**，在上面四次注册之后立刻定下。
 *
 * **在这里取而不是在 `types.ts` 里取**：那边取的话，取值取决于"谁先被 import"——
 * 一个直接引本模块并抢先注册的能力块会让 `MODEL_VISIBLE_EVENT_TYPES` 多出它的键，
 * 而那个常量的语义一直是"core 的类型面有哪几种"。加载顺序决定常量取值是个不会
 * 报错的地雷，钉在这里就没有这条路了。
 */
export const CORE_MODEL_VISIBLE_KEYS: readonly string[] = Object.freeze(modelVisibleKeys());

/** 只为让类型参数被用上：信封支不由 core 注册，它的投影规则由各能力块自己带。 */
export type ExtensionProjector = ModelVisibleProjector<ExtensionEvent>;
