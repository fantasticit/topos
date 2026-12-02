/**
 * **通用呈现描述**：一个 app 不认识的插件，怎么在转录里画出有用的东西。
 *
 * ## 它是数据，不是代码
 *
 * app 跑在 webview 里，而 `tauri.conf.json` 的 `csp` 是 `null`——那一侧技术上什么都
 * 不拦，一旦开口没有第二道防线。所以这份描述里**没有表达式、没有模板、没有事件回调、
 * 没有 URL、没有原始 HTML**：每个字段要么是一个字符串，要么是一个闭集里的枚举值。
 * 渲染器读它，从头到尾不 `eval` 任何东西，也不会因为它多了个字段而改变结构。
 *
 * ## 形状是从已经存在的卡片倒推出来的，不是设计出来的
 *
 * 现有五张卡各自需要什么：
 *
 * | 卡 | 抬头 | 正文 | 键值表 | 小标签 | 条目列表 |
 * |---|---|---|---|---|---|
 * | `ProcessCard` | 图标+色调+标题+摘要+标签+状态 | markdown / 普通正文 / 纯文本 | — | — | — |
 * | 清单卡（硬切 C4 起由插件描述符画） | 图标+标题+"3/7" | — | — | 归属 / 受阻 | 每项：标记+标题+标签+状态 |
 * | 名册卡（现由 owner 的实时卡实例画） | — | 留言正文 | — | — | 名册：图标+名字+专家+状态 |
 * | `FileRow` | 图标+名字+大小 | — | — | — | — |
 * | `NoticeRow` | — | 一句话+码 | — | — | — |
 * | `ExpertCardPreview` | 图标+色调+名字 | 描述 | **未知键照列** | 工具名 | — |
 *
 * **交集**是「图标 + 色调 + 一句标题」——五张卡没有一张少得了它，所以它是必填的抬头。
 * **并集**收敛到四种正文块：一段正文、一张键值表、一排小标签、一份条目列表。
 * 没有第五种：多出来的每一种都得在渲染器里多一个分支，而它们在现有界面上没有对应物。
 *
 * 键值表那一档尤其重要：它是全 app 唯一「DOM 结构由数据决定、组件里没有对应分支」的
 * 先例（`AssetPreview.tsx` 的专家卡把不认识的字段照样列成两列）。插件想说的绝大多数
 * 东西——扫了几个文件、命中几条、耗时多少——都落在那张表里。
 *
 * ## 三条纪律
 *
 *  1. **图标与色调走既有闭集**，认不出就降级（降级只有一处定义，见 `agent-identity.ts`）。
 *     插件写错一个图标名只该丢掉那一枚图标，不该让转录白屏。
 *  2. **一切都有上限**。插件可以发一万条 items，而 webview 会当场卡死。超出的截掉，
 *     不报错——与 `tool-input.ts` 对入参的处置同一条规矩。
 *  3. **认不出的不硬造**。给不出标题的描述就不是描述：那时退回通用提示行
 *     （`AppTranscript` 的兜底），而不是画一张无名卡。
 */
import {
  DISPLAY_INSTANCE_PAYLOAD_LIMIT,
  DISPLAY_STEPS_LIMIT,
  PRESENTATION_FIELD,
  isDerivedSessionId,
} from '@topos/core/protocol';
import type { ProcessStepView } from '@topos/ui/shared/ui/ProcessSteps.js';

import { iconKeyOf, toneOf, type AgentIconKey, type AgentTone } from './agent-identity.js';
import {
  activityOf,
  avatarIconSeedOf,
  avatarSeedOf,
  correlationKeyOf,
  markOf,
  placementOf,
  tokenOf,
  type DisplayMark,
  type PresentationActivity,
} from './presentation-activity.js';
import { presentationFilesOf, type PresentationFile } from './presentation-files.js';

export type { PresentationFile };

/**
 * 事件里装呈现描述的那个字段名。**只此一处**——投影侧取它、插件那一端发它，
 * 两边各写一个字符串字面量的话，改一个字就会让所有插件卡片静静地消失。
 *
 * 定义住在 `@topos/core/protocol`（生产端在那里，`extensionDisplayEvent`），
 * 这里**转出而不重写**：界面本来就引得到协议层（它零运行时依赖），而重写一遍
 * 正是上面那句话要防的事。
 */
export { PRESENTATION_FIELD };

/** 抬头那几行字的长度上限。它们是标题，不是正文。 */
const LINE_LIMIT = 120;

/** 一段正文的长度上限。 */
const TEXT_LIMIT = 4_000;

/** 一份描述最多几块。 */
const BLOCK_LIMIT = 8;

/** 一块里最多几条。 */
const ENTRY_LIMIT = 50;

export interface PresentationField {
  readonly key: string;
  readonly value: string;
}

export interface PresentationChip {
  readonly label: string;
  readonly tone: AgentTone;
}

export interface PresentationItem {
  readonly label: string;
  readonly tone: AgentTone;
  readonly state?: string | undefined;
  /** 至多两枚，按数组顺序（U6）。 */
  readonly tags: readonly PresentationChip[];
  /** 闭集标记；闭集外的值在这里已当作缺席。 */
  readonly mark?: DisplayMark | undefined;
  readonly focused?: boolean | undefined;
  /** 条目键：活动面板的导航锚点由平台按 (owner, key) 生成。 */
  readonly key?: string | undefined;
}

/**
 * 正文块。**六种，不许递归**（`steps` 由 C8-6 加入：封存的执行导轨）。
 *
 * 块里不能再套块：那一步跨过去就成了"用 JSON 写 React"——深度无界意味着渲染成本
 * 无界，也意味着无障碍结构（标题层级、列表语义）再也保证不了。现有五张卡没有一张
 * 需要三层结构。
 */
export type PresentationBlock =
  | {
      readonly kind: 'text';
      readonly text: string;
      readonly format: 'markdown' | 'plain' | 'prose' | 'callout';
    }
  | { readonly kind: 'fields'; readonly fields: readonly PresentationField[] }
  | { readonly kind: 'chips'; readonly chips: readonly PresentationChip[] }
  | { readonly kind: 'items'; readonly items: readonly PresentationItem[] }
  /** 过程步骤（C8-6）：收尾后封存的执行导轨，由 `@topos/ui` 的 `ProcessSteps` 画。 */
  | {
      readonly kind: 'steps';
      readonly steps: readonly ProcessStepView[];
      readonly omitted?: number | undefined;
    }
  | PresentationDerivedSession;

/**
 * 派生会话的执行记录入口（U11）。平台把它画在卡片折叠区之外，点开只读回放那条派生会话，并向宿主
 * 声明来处（父会话 = 当前会话、所属插件 = 卡片 owner）；读不读得到由宿主按登记核对。
 */
export interface PresentationDerivedSession {
  readonly kind: 'derived-session';
  readonly sessionId: string;
  readonly label: string;
  readonly title: string;
  readonly subject: string;
  readonly settled: boolean;
}

export interface Presentation {
  /** 必填。给不出标题的描述不成立——见本文件开头第 3 条。 */
  readonly title: string;
  readonly icon: AgentIconKey;
  readonly tone: AgentTone;
  readonly initiallyExpanded?: boolean | undefined;
  /** 「这是哪一类事」，抬头上那枚标签。 */
  readonly tag?: string | undefined;
  /** 「对什么下手」，跟在标题后面的一行小字。 */
  readonly summary?: string | undefined;
  /** 右侧那个状态词。**原样显示**：插件的状态枚举不由 app 翻译。 */
  readonly state?: string | undefined;
  readonly blocks: readonly PresentationBlock[];
  /** 身份章种子（U7）：平台从它算头像与色调。 */
  readonly avatarSeed?: string | undefined;
  /** 身份章的图标种子（色调仍按 `avatarSeed`）。 */
  readonly avatarIconSeed?: string | undefined;
  /** 跨插件去重键（U7）。 */
  readonly correlationKey?: string | undefined;
  readonly activity?: PresentationActivity | undefined;
  /** 卡级状态（S-APP-18）：只管卡头状态字的色调档，不进活动面板；缺席时回落到活动摘要的状态。 */
  readonly status?: DisplayMark | undefined;
  /** `activity` 即只喂活动面板、不在转录里画卡。 */
  readonly placement?: 'activity' | 'footer' | undefined;
  /** 卡的表面：`card` 即画成独立卡面（与插件界面里同一类实时卡同一套表面）；缺席即一行过程。 */
  readonly surface?: 'card' | undefined;
  /**
   * 文件块（U14）里的文件，按出现顺序合并。**不在 `blocks` 里**：文件进那一轮的文件区，
   * 不画进卡片正文。没有文件块时缺席。
   */
  readonly files?: readonly PresentationFile[] | undefined;
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  return value as Record<string, unknown>;
}

/** 一行字：非字符串不认、空白不认、超长截断。 */
function lineOf(value: unknown, limit = LINE_LIMIT): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const text = value.trim();
  if (text === '') {
    return undefined;
  }
  return text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;
}

/**
 * 键值表里的值。**非字符串照样出得来**——数字、布尔、整个对象都 `JSON.stringify`，
 * 与专家卡那份先例（`asset-preview.ts` 的 `stringify`）同一条处置：丢掉等于把
 * 插件想说的话藏起来。
 */
function valueOf(value: unknown): string {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  const one = text ?? '';
  return one.length <= LINE_LIMIT ? one : `${one.slice(0, LINE_LIMIT - 1)}…`;
}

function entriesOf(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value.slice(0, ENTRY_LIMIT) : [];
}

function fieldOf(raw: unknown): PresentationField | undefined {
  const record = recordOf(raw);
  const key = lineOf(record?.key);
  if (key === undefined) {
    return undefined;
  }
  return { key, value: valueOf(record?.value) };
}

/**
 * 一枚小标签。**字符串也收**：`['Read', 'Write']` 是最自然的写法，而专家卡那份先例
 * 里的工具名正是这么来的。字符串形态一律走中性档。
 */
function chipOf(raw: unknown): PresentationChip | undefined {
  const label = lineOf(typeof raw === 'string' ? raw : recordOf(raw)?.label);
  if (label === undefined) {
    return undefined;
  }
  return { label, tone: toneOf(typeof raw === 'string' ? undefined : recordOf(raw)?.tone) };
}

/** 条目标签的长度上限（design §23.9：标签上限 16 字由解码器截）。 */
const TAG_LIMIT = 16;
/** 每条至多几枚标签。 */
const TAG_COUNT_LIMIT = 2;

function tagOf(raw: unknown): PresentationChip | undefined {
  const label = lineOf(typeof raw === 'string' ? raw : recordOf(raw)?.label, TAG_LIMIT);
  if (label === undefined) {
    return undefined;
  }
  return { label, tone: toneOf(typeof raw === 'string' ? undefined : recordOf(raw)?.tone) };
}

function itemOf(raw: unknown): PresentationItem | undefined {
  const record = recordOf(raw);
  const label = lineOf(record?.label);
  if (record === undefined || label === undefined) {
    return undefined;
  }
  const state = lineOf(record.state);
  const mark = markOf(record.mark);
  const key = tokenOf(record.key);
  return {
    label,
    tone: toneOf(record.tone),
    ...(state === undefined ? {} : { state }),
    tags: kept(record.tags, tagOf).slice(0, TAG_COUNT_LIMIT),
    ...(mark === undefined ? {} : { mark }),
    ...(record.focused === true ? { focused: true } : {}),
    ...(key === undefined ? {} : { key }),
  };
}

function kept<T>(raw: unknown, make: (one: unknown) => T | undefined): readonly T[] {
  return entriesOf(raw).flatMap((one) => {
    const made = make(one);
    return made === undefined ? [] : [made];
  });
}

/**
 * 一块正文。**认不出的块整块丢掉**，不降级成一段 JSON——那是把内部形状泼给用户看。
 * 空块也丢掉：一张画着空标题的表比没有更糟。
 */
function blockOf(raw: unknown): PresentationBlock | undefined {
  const record = recordOf(raw);
  if (record === undefined) {
    return undefined;
  }
  if (record.kind === 'text') {
    const text = lineOf(record.text, TEXT_LIMIT);
    // markdown 走 app 自己那一份渲染器（不开原始 HTML）。**缺省是纯文本**：
    // 插件要 markdown 得自己说，而不是让一段普通文字被当成语法吃掉。
    return text === undefined ? undefined : { kind: 'text', text, format: formatOf(record.format) };
  }
  if (record.kind === 'fields') {
    const fields = kept(record.fields, fieldOf);
    return fields.length === 0 ? undefined : { kind: 'fields', fields };
  }
  if (record.kind === 'chips') {
    const chips = kept(record.chips, chipOf);
    return chips.length === 0 ? undefined : { kind: 'chips', chips };
  }
  if (record.kind === 'items') {
    const items = kept(record.items, itemOf);
    return items.length === 0 ? undefined : { kind: 'items', items };
  }
  if (record.kind === 'steps') {
    return stepsOf(record);
  }
  return record.kind === 'derived-session' ? derivedSessionOf(record) : undefined;
}

const TOOL_STEP_FRAMES: ReadonlySet<string> = new Set([
  'tool.pending',
  'tool.started',
  'tool.progress',
  'tool.finished',
]);

function stepOf(raw: unknown): ProcessStepView | undefined {
  const record = recordOf(raw);
  if (record === undefined) {
    return undefined;
  }
  if (record.kind === 'text' && typeof record.text === 'string') {
    const text = record.text.slice(0, TEXT_LIMIT);
    return record.thinking === true
      ? { kind: 'text', text, thinking: true }
      : { kind: 'text', text };
  }
  if (record.kind === 'status' && typeof record.text === 'string') {
    return {
      kind: 'status',
      text: record.text.slice(0, TEXT_LIMIT),
      level: record.level === 'info' ? 'info' : 'warn',
    };
  }
  const frames = Array.isArray(record.frames)
    ? record.frames.filter(
        (frame): frame is Readonly<Record<string, unknown>> =>
          recordOf(frame) !== undefined &&
          TOOL_STEP_FRAMES.has(String((frame as { type?: unknown }).type)),
      )
    : [];
  return record.kind === 'tool' &&
    typeof record.id === 'string' &&
    record.id !== '' &&
    frames.length > 0
    ? { kind: 'tool', id: record.id, frames }
    : undefined;
}

/** 过程步骤块：步数按协议上限截，截掉的更早步数原样带着（界面据它说一句「已省略」）。 */
function stepsOf(record: Record<string, unknown>): PresentationBlock | undefined {
  const steps = kept(record.steps, stepOf).slice(-DISPLAY_STEPS_LIMIT);
  const omitted =
    typeof record.omitted === 'number' && Number.isSafeInteger(record.omitted) && record.omitted > 0
      ? record.omitted
      : undefined;
  return steps.length === 0
    ? undefined
    : { kind: 'steps', steps, ...(omitted === undefined ? {} : { omitted }) };
}

/** 执行记录入口：标识必须是派生会话格式，三段称呼缺一即整块丢掉（不摆一个点了读不到的入口）。 */
function derivedSessionOf(record: Record<string, unknown>): PresentationBlock | undefined {
  const sessionId = record.sessionId;
  const label = lineOf(record.label);
  const title = lineOf(record.title);
  const subject = lineOf(record.subject);
  if (
    typeof sessionId !== 'string' ||
    !isDerivedSessionId(sessionId) ||
    label === undefined ||
    title === undefined ||
    subject === undefined
  ) {
    return undefined;
  }
  return {
    kind: 'derived-session',
    sessionId,
    label,
    title,
    subject,
    settled: record.settled === true,
  };
}

function formatOf(value: unknown): 'markdown' | 'plain' | 'prose' | 'callout' {
  if (value === 'markdown' || value === 'prose' || value === 'callout') {
    return value;
  }
  return 'plain';
}

/** 键与工具调用标识的长度上限：它们是标识，不是正文。 */
const CONTROL_LIMIT = 128;

/**
 * 描述里**改变行为、不上屏**的两格（G2 / U6）：键控替换与吸收工具卡。
 *
 * 与 `Presentation` 分开读：那一份是渲染数据，这两格只决定「这张卡替换谁、藏谁」，
 * 且只对命名空间帧生效（判据在 `transcript-namespaced.ts`）。超长或非字符串即视为缺席。
 */
export interface PresentationControl {
  readonly key?: string | undefined;
  readonly absorbsToolCallId?: string | undefined;
  /** 实时卡实例（design §23.22）：只与 `key` 一起生效；形状不对或载荷超限即缺席（按通用卡画）。 */
  readonly instance?: PresentationInstance | undefined;
}

export interface PresentationInstance {
  readonly surface: string;
  readonly group?: string | undefined;
  readonly payload: unknown;
}

/** 实时卡实例载荷上限（UTF-8 字节），与协议层同值。 */
const INSTANCE_PAYLOAD_LIMIT = DISPLAY_INSTANCE_PAYLOAD_LIMIT;

function payloadFits(payload: unknown): boolean {
  try {
    const text = JSON.stringify(payload);
    return text !== undefined && new TextEncoder().encode(text).length <= INSTANCE_PAYLOAD_LIMIT;
  } catch {
    return false;
  }
}

function instanceOf(value: unknown): PresentationInstance | undefined {
  const record = recordOf(value);
  const surface = controlOf(record?.surface);
  if (record === undefined || surface === undefined || !('payload' in record)) {
    return undefined;
  }
  const group = record.group === undefined ? undefined : controlOf(record.group);
  if ((record.group !== undefined && group === undefined) || !payloadFits(record.payload)) {
    return undefined;
  }
  return { surface, ...(group === undefined ? {} : { group }), payload: record.payload };
}

function controlOf(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' && value.length <= CONTROL_LIMIT
    ? value
    : undefined;
}

export function presentationControlOf(value: unknown): PresentationControl {
  const record = recordOf(value);
  const key = controlOf(record?.key);
  const absorbsToolCallId = controlOf(record?.absorbsToolCallId);
  const instance = key === undefined ? undefined : instanceOf(record?.instance);
  return {
    ...(key === undefined ? {} : { key }),
    ...(absorbsToolCallId === undefined ? {} : { absorbsToolCallId }),
    ...(instance === undefined ? {} : { instance }),
  };
}

/**
 * 把一份外来的值读成呈现描述。**读不出就 `undefined`**，由调用方退回通用提示行。
 *
 * 它是纯函数：同样的输入永远给同样的输出，不看时钟、不看全局、不发请求。
 */
export function presentationOf(value: unknown): Presentation | undefined {
  const record = recordOf(value);
  const title = lineOf(record?.title);
  if (record === undefined || title === undefined) {
    return undefined;
  }
  const tag = lineOf(record.tag);
  const summary = lineOf(record.summary);
  const state = lineOf(record.state);
  const initiallyExpanded =
    typeof record.initiallyExpanded === 'boolean' ? record.initiallyExpanded : undefined;
  return {
    ...activityFieldsOf(record),
    title,
    icon: iconKeyOf(record.icon),
    tone: toneOf(record.tone),
    ...(initiallyExpanded === undefined ? {} : { initiallyExpanded }),
    ...(tag === undefined ? {} : { tag }),
    ...(summary === undefined ? {} : { summary }),
    ...(state === undefined ? {} : { state }),
    blocks: kept(record.blocks, blockOf).slice(0, BLOCK_LIMIT),
    ...filesFieldOf(record.blocks),
  };
}

/** 文件块（U14）：与正文块共用块数上限，单独交出。 */
function filesFieldOf(raw: unknown): Pick<Presentation, 'files'> {
  const blocks = Array.isArray(raw) ? raw.slice(0, BLOCK_LIMIT) : [];
  const files = presentationFilesOf(blocks);
  return files === undefined ? {} : { files };
}

/** 活动与身份那几格（U7）。读不出的一律当缺席。 */
function activityFieldsOf(record: Record<string, unknown>): Partial<Presentation> {
  const avatarSeed = avatarSeedOf(record.avatar);
  const avatarIconSeed = avatarIconSeedOf(record.avatar);
  const correlationKey = correlationKeyOf(record.correlation);
  const activity = activityOf(record.activity);
  const placement = placementOf(record.placement);
  const surface = record.surface === 'card' ? ('card' as const) : undefined;
  const status = markOf(record.status);
  return {
    ...(status === undefined ? {} : { status }),
    ...(avatarSeed === undefined ? {} : { avatarSeed }),
    ...(avatarIconSeed === undefined ? {} : { avatarIconSeed }),
    ...(correlationKey === undefined ? {} : { correlationKey }),
    ...(activity === undefined ? {} : { activity }),
    ...(placement === undefined ? {} : { placement }),
    ...(surface === undefined ? {} : { surface }),
  };
}
