/**
 * 现场导出的脱敏——**白名单式**（design D5 与 Risks 第三条）。
 *
 * ## 为什么这里与 `@topos/core` 的 `redactSecrets` 反着来
 *
 * core 那一份是**黑名单式模式匹配**，而且它只能是黑名单：它处理的是端点回显在
 * 错误文案里的自由文本，除了猜「哪一段看着像凭证」之外没有别的办法。
 *
 * 现场导出处理的是**结构化数据**——环境变量表、会话事件、跨度记录。字段名与形状
 * 是已知的，于是可以反过来问：**这个字段登记过吗？** 没登记就不出包。
 *
 * 判据不是洁癖，是不对称的代价：黑名单永远漏，而归档是**要发给别人的**；
 * 漏一次就是一次凭证外泄，且外泄物已经离开了这台机器，撤不回来。多导出一个
 * 无害字段的收益是「排障时多一条线索」，少导出一个凭证的收益是「不必换 key」。
 *
 * ## 两层配合，各管各的
 *
 * 1. **结构层（本文件）**：字段登记表决定谁能出去。未登记的字段、未登记的事件类型
 *    一律不进归档，只留一个计数。
 * 2. **文本层（core 的 `redactSecrets`）**：登记在册的自由文本仍然过一遍它，
 *    并且把**本次真正在用的凭证原值**作为 `secrets` 传进去——这一条是字面量替换，
 *    不依赖任何模式猜测，是全链路最硬的一道。
 *
 * 协议**不解释**的载荷（工具入参）没有已知形状，因此不按结构导出，而是整体降级成
 * 一段脱敏后的文本：白名单管不了它，就交给能管的那一层，而不是原样放行。
 */
import { REDACTION_PLACEHOLDER, redactSecrets } from '@topos/core';
import type { SessionEvent, SessionEventType } from '@topos/core';

import { ENV_KEYS, type EnvTable } from '../commands/config.js';

/** 归档里抹掉之后留下的痕迹。与 core 同一个字面量：读日志的人只需认识一个。 */
export const REPORT_PLACEHOLDER = REDACTION_PLACEHOLDER;

/** 未登记字段被丢弃时留在归档里的说明（**不含字段名本身**）。 */
export const OMISSION_NOTE =
  '未在登记表上的字段一律不导出，连字段名也不导出——名字本身就可能是线索。';

// ── 文本与标量的脱敏器 ────────────────────────────────────────────────────

export interface Redactor {
  /** 自由文本：过 core 的规则表，并以本次凭证原值做字面量替换。 */
  text(value: string): string;
  /** 协议不解释的载荷：整体序列化后按自由文本处置。 */
  payload(value: unknown): string;
}

/**
 * 一个已知的绝对路径根，及其在归档里的替身。
 *
 * 结构层已经丢掉了 `session.started.cwd`（绝对路径带着本机账户名），但**自由文本里
 * 还会再冒出来一次**：工具输出里的「已写入 /Users/某人/.topos/…」是最常见的一条。
 * 结构层丢了、文本层放行，等于没丢——一次真实导出里，账户名就是这么漏出去的。
 *
 * 替换成 `<workspace>` 这类标签而不是占位符：读归档的人仍然看得出这条路径
 * **相对工作区在哪儿**，那正是排障要用的信息，丢掉它等于把日志读废。
 */
export interface PathAlias {
  readonly value: string;
  readonly label: string;
}

/**
 * 造一个脱敏器。
 *
 * `secrets` 是**本次运行真正在用的凭证原值**。它让脱敏从「猜哪一段像凭证」
 * 变成「把这一串抹掉」——后者不会漏。
 *
 * 路径**不走 `secrets`**：`redactSecrets` 会连同长度 ≥6 的前缀后缀一并抹掉
 * （端点回显的往往只是凭证尾部几位），拿一条长路径去做这件事，
 * 会把文本剁成碎片。路径是整串替换，而且只替换整串。
 */
export function createRedactor(
  secrets: readonly string[],
  paths: readonly PathAlias[] = [],
): Redactor {
  const options = { secrets: secrets.filter((each) => each.trim() !== '') };
  // 长的先替：工作区根在 `AGENT_HOME` 之下，反过来会先把前缀换掉，
  // 剩下半截相对路径挂在一个标签后面，比不替还难读。
  const aliases = [...paths]
    .filter((each) => each.value.trim() !== '')
    .sort((left, right) => right.value.length - left.value.length);
  const scrub = (value: string): string => {
    let output = value;
    for (const alias of aliases) {
      output = output.replaceAll(alias.value, alias.label);
    }
    return redactSecrets(output, options);
  };
  return {
    text: scrub,
    payload: (value: unknown) => scrub(JSON.stringify(value) ?? 'null'),
  };
}

// ── 字段登记表 ────────────────────────────────────────────────────────────

/**
 * 一个字段允许以什么形态出去。
 *
 * 没有「原样导出任意对象」这一档，这是有意的：任意对象意味着它内部的字段没人登记过，
 * 而那正是本文件要防的形状。
 */
export type ValuePolicy =
  /** 标量：字符串仍过文本脱敏，数字与布尔原样。其余类型丢弃。 */
  | 'scalar'
  /** 自由文本。 */
  | 'text'
  /** 协议不解释的载荷：降级为脱敏后的文本。 */
  | 'payload'
  /** 标量数组。 */
  | 'scalar-list'
  /**
   * 只留末段的名字数组。
   *
   * 提示词节的 id 是**源文件的绝对路径**，而它落在 `@topos/core` 的安装位置下——
   * 在开发机上就是 `/Users/<账户名>/…`。路径别名表管不到它（那是另一棵树），
   * 而排障需要的信息是"装了哪几节"，末段的文件名已经把这句话说完了。
   */
  | 'name-list';

/** 嵌套结构同样要登记：数组里每一项按它自己的登记表过一遍。 */
export interface ListRule {
  readonly list: FieldMap;
}

export type FieldRule = ValuePolicy | ListRule;
export type FieldMap = Readonly<Record<string, FieldRule>>;

export interface RedactedResult<T> {
  readonly value: T;
  /** 被丢弃的字段数。**只有计数，没有名字。** */
  readonly omitted: number;
}

function scalarOf(value: unknown, redactor: Redactor): string | number | boolean | undefined {
  if (typeof value === 'string') {
    return redactor.text(value);
  }
  return typeof value === 'number' || typeof value === 'boolean' ? value : undefined;
}

/** 路径的末段。非路径的字符串原样返回。 */
function lastSegment(value: unknown): unknown {
  return typeof value === 'string' ? (value.split(/[\\/]/).pop() ?? value) : value;
}

function isListRule(rule: FieldRule): rule is ListRule {
  return typeof rule !== 'string';
}

function applyList(rule: ListRule, value: unknown, redactor: Redactor): RedactedResult<unknown> {
  if (!Array.isArray(value)) {
    return { value: undefined, omitted: 1 };
  }
  let omitted = 0;
  const items = value.map((item) => {
    const applied = applyMap(rule.list, item, redactor);
    omitted += applied.omitted;
    return applied.value;
  });
  return { value: items, omitted };
}

function applyRule(rule: FieldRule, value: unknown, redactor: Redactor): RedactedResult<unknown> {
  if (isListRule(rule)) {
    return applyList(rule, value, redactor);
  }
  if (rule === 'payload') {
    return value === undefined
      ? { value: undefined, omitted: 0 }
      : { value: redactor.payload(value), omitted: 0 };
  }
  if (rule === 'scalar-list' || rule === 'name-list') {
    if (!Array.isArray(value)) {
      return { value: undefined, omitted: 1 };
    }
    const items = value
      .map((item) => scalarOf(rule === 'name-list' ? lastSegment(item) : item, redactor))
      .filter((item) => item !== undefined);
    return { value: items, omitted: 0 };
  }
  if (rule === 'text') {
    return typeof value === 'string'
      ? { value: redactor.text(value), omitted: 0 }
      : { value: undefined, omitted: 1 };
  }
  const scalar = scalarOf(value, redactor);
  return { value: scalar, omitted: scalar === undefined ? 1 : 0 };
}

/**
 * 按登记表过一个对象。
 *
 * **源上有、表上没有的键一律丢弃并计数**；表上有、源上没有的键不出现在结果里
 * （缺省字段不该被造成 `null`——那会让「没记」看起来像「记了个空」）。
 */
export function applyMap(
  map: FieldMap,
  source: unknown,
  redactor: Redactor,
): RedactedResult<Record<string, unknown>> {
  if (typeof source !== 'object' || source === null) {
    return { value: {}, omitted: 1 };
  }
  const record = source as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  let omitted = 0;
  for (const [key, value] of Object.entries(record)) {
    const rule = map[key];
    if (rule === undefined) {
      omitted += 1;
      continue;
    }
    const applied = applyRule(rule, value, redactor);
    omitted += applied.omitted;
    if (applied.value !== undefined) {
      out[key] = applied.value;
    }
  }
  return { value: out, omitted };
}

// ── 会话事件 ──────────────────────────────────────────────────────────────

/** 每种事件都带的两个字段。写成一处，免得逐类抄漏。 */
function eventMap(extra: FieldMap): FieldMap {
  return { type: 'scalar', at: 'scalar', ...extra };
}

/**
 * 会话事件的字段登记表。
 *
 * 写成 `Record<SessionEventType, …>` 而非普通对象：`@topos/core` 新增一种会话事件时，
 * 这张表少一个键就编译失败——而它若只是运行时查表，新事件会**静默地整条消失**，
 * 一份看着完整、其实缺了一整类事实的现场是最难发现的那种坏。
 *
 * 两处刻意的丢弃：
 *
 *  - `session.started.cwd`：绝对路径，带着本机账户名。定位一次运行不需要它。
 *  - 工具入参与工具输出以外的任何自定义字段：见文件头，协议不解释的东西不按结构出去。
 */
export const SESSION_EVENT_RULES: Readonly<Record<SessionEventType, FieldMap>> = Object.freeze({
  'session.started': eventMap({ sessionId: 'scalar' }),
  // 模型名与档案 id 都是标识，不含正文：直出即可。
  'run.model': eventMap({
    runId: 'scalar',
    model: 'scalar',
    profileId: 'scalar',
    thinking: 'payload',
  }),
  'run.tools': eventMap({
    runId: 'scalar',
    tools: { list: { name: 'scalar', description: 'text', inputSchema: 'payload' } },
  }),
  'session.forked': eventMap({
    parentSessionId: 'scalar',
    parentSeq: 'scalar',
    seedCount: 'scalar',
  }),
  'session.notice': eventMap({ level: 'scalar', message: 'text', code: 'scalar' }),
  'approval.requested': eventMap({
    approvalId: 'scalar',
    auditId: 'scalar',
    callId: 'scalar',
    toolName: 'scalar',
    actionSummary: 'text',
    mode: 'scalar',
    modeSource: 'scalar',
  }),
  'approval.resolved': eventMap({
    approvalId: 'scalar',
    auditId: 'scalar',
    decision: 'scalar',
    source: 'scalar',
    candidateId: 'scalar',
    matchedRuleId: 'scalar',
    actualScope: 'payload',
    ruleScope: 'scalar',
    ruleActive: 'scalar',
  }),
  'system.prompt': eventMap({ text: 'text', promptHash: 'scalar', sections: 'name-list' }),
  'user.message': eventMap({
    text: 'text',
    attachments: { list: { locator: 'scalar', mediaType: 'scalar' } },
  }),
  'assistant.message': eventMap({
    text: 'text',
    reasoning: 'text',
    toolCalls: { list: { callId: 'scalar', name: 'scalar', input: 'payload' } },
  }),
  /*
   * `code` 是失败的**分类**（协议次版本 14）。它必须出现在现场里：`isError` 只说得出
   * "错了"，而 `never-ran`（整轮终止）与 `ran-and-failed`（接着干）的处置完全相反，
   * 而这正是一份现场最先要回答的问题。它是闭集里的一个枚举值，不含任何用户内容。
   */
  'tool.result': eventMap({
    callId: 'scalar',
    name: 'scalar',
    output: 'text',
    isError: 'scalar',
    code: 'scalar',
    approvalId: 'scalar',
    attachments: {
      list: { locator: 'scalar', mediaType: 'scalar', bytes: 'scalar', name: 'text' },
    },
  }),
  'memory.injected': eventMap({ scope: 'scalar', text: 'text', source: 'scalar' }),
  'work.injected': eventMap({ text: 'text', workIds: 'scalar-list' }),
  /*
   * 一次运行怎么收的场、烧了多少（协议次版本 14）。
   *
   * 六个字段里**五个是标识与数字**，唯独 `interruptedBy` 不是：它的取值是中止方给的
   * 那句话，而本仓真实产生的就是中文整句（`session-table.ts` 的「用户按了停止」、
   * `host.ts` 的「这条会话被归档了」）。走 `scalar` 因此**不构成泄漏但也不是"没有
   * 正文"**——字符串走 `scalar` 与走 `text` 过的是**同一个** `redactor.text`
   * （见 `scalarOf`），路径与密钥形状照样被抹掉。两档真正的区别只在非字符串：
   * `scalar` 收数字与布尔，`text` 一律丢弃并计数。所以这里选 `scalar` 是对的，
   * 只是"没有正文"这句描述不成立。
   *
   * `usage` 走 `payload` 是一处**明知的降级**：它是协议解释的结构（六个具名数字），
   * 按本文件头那条「协议不解释的东西才不按结构出去」，它理应按结构出去。但这张表的
   * 规则语言只表达得了标量 / 文本 / 载荷 / 列表，**没有嵌套对象**，而为一个字段去扩
   * 规则语言不成比例。降级为 payload 的代价是六个数字在现场里变成一段文本；
   * 好过整条消失——那才是这张表存在的全部理由。
   */
  'run.settled': eventMap({
    runId: 'scalar',
    status: 'scalar',
    usage: 'payload',
    steps: 'scalar',
    errorCode: 'scalar',
    interruptedBy: 'scalar',
  }),
  /**
   * 子代理的汇报。`text` 是子代理自己写的正文，与 `tool.result.output` 同一档，
   * 走 `text`（脱敏器会处理里面的路径与密钥形状）。
   *
   * `locator` 出去的是**定位符本身**而不是内容：它是内容寻址的键，取字节要另一条
   * 权限路径。少了它，一份现场里"这次汇报被溢出截过"这件事就无从判断——
   * 而那恰恰是排查"子代理说的话怎么只有半截"时第一个要看的东西。
   */
  'subagent.report': eventMap({
    text: 'text',
    subagentId: 'scalar',
    status: 'scalar',
    // 专家名是**不透明标签**（`protocol/subagent.ts`），不是路径也不是正文。
    expert: 'scalar',
    locator: 'scalar',
  }),
  /**
   * 团队成员落终态之后把团长叫醒的那条通知（协议次版本 15）。
   *
   * `text` 是**进模型上下文的全文**（含"去黑板按 topic=… 取"那句包裹说明），与
   * `subagent.report.text` 同一档，走 `text`。它里面**没有成员的结论**——结论只在
   * 黑板上（D5），这条只说"去哪儿取"。
   *
   * 另外三个都是标识：成员名与工作项标识是团队配置 / 模型给的名字，终态是闭集里的
   * 一个枚举值。它们必须出现在现场里——少了它们，一条"某某回来了"就再也对不上是
   * 哪条工作项，而那正是排查"团长为什么没去取结论"时第一个要看的东西。
   */
  'member.wakeup': eventMap({
    text: 'text',
    member: 'scalar',
    workItemId: 'scalar',
    status: 'scalar',
  }),
  'compaction.summary': eventMap({
    summary: 'text',
    replacesThroughSeq: 'scalar',
    audience: 'payload',
  }),
  'compaction.started': eventMap({
    compactionId: 'scalar',
    lifecycleId: 'scalar',
    candidateSeq: 'scalar',
    throughSeq: 'scalar',
    instruction: 'text',
    audience: 'payload',
  }),
  'compaction.finished': eventMap({
    compactionId: 'scalar',
    outcome: 'scalar',
    reason: 'text',
    summarySeq: 'scalar',
  }),
  /**
   * 能力块自带的会话事件（`topos-pluggable-core` D1/D4）。
   *
   * **一个键管全部扩展事件**，因为线上它们共用一个信封：`{ type: 'extension',
   * extType, payload }`。这张表因此仍然是**编译期穷举**的——core 加一种会话事件、
   * 或者把信封改了形状，这里照样红。开放的是 `extType` 的取值，不是这张表的键。
   *
   * `extType` 走 `scalar`：它是个标识（`<pluginId>.<name>`），不含用户内容。
   * **必须出去**——少了它，一份现场里所有扩展事件长得一模一样，连"是哪个块写的"
   * 都答不出来。
   *
   * `payload` 走 `payload`：**core 不解释它，本文件的登记表也就无从登记它的字段**。
   * 这与工具入参走同一条规矩（见文件头最后一段）——白名单管不了没有已知形状的东西，
   * 就交给能管的那一层（文本脱敏），而不是原样放行，也不是整条丢弃。
   *
   * **代价如实写在这里**：扩展事件的载荷只过得了文本层那道黑名单，过不了结构层那道
   * 白名单。装了会往载荷里塞凭证的插件，这份归档就兜不住——那条纪律在插件那一侧。
   */
  extension: eventMap({ extType: 'scalar', payload: 'payload' }),
});

export interface RedactedEvent {
  readonly seq: number;
  readonly event: Record<string, unknown>;
}

/**
 * 脱敏一条会话记录。**未登记的事件类型整条不导出**——与未登记的字段同一条规矩。
 */
export function redactSessionEvent(
  seq: number,
  event: SessionEvent,
  redactor: Redactor,
): RedactedResult<RedactedEvent | undefined> {
  const map = SESSION_EVENT_RULES[event.type];
  if (map === undefined) {
    return { value: undefined, omitted: 1 };
  }
  const applied = applyMap(map, event, redactor);
  return { value: { seq, event: applied.value }, omitted: applied.omitted };
}

// ── 跨度记录 ──────────────────────────────────────────────────────────────

/**
 * 跨度的字段登记表。
 *
 * 属性只收 `topos.` 前缀的那些（design §13 的自加约定）：跨度属性是开放的，
 * 谁都能往上挂东西，而「谁都能挂」正是不能整体导出的理由。
 */
export const SPAN_ATTRIBUTE_PREFIX = 'topos.';

export const SPAN_RULES: FieldMap = Object.freeze({
  name: 'scalar',
  runId: 'scalar',
  sessionId: 'scalar',
  startedAt: 'scalar',
  endedAt: 'scalar',
  durationMs: 'scalar',
  status: 'scalar',
});

export function redactSpan(
  raw: unknown,
  redactor: Redactor,
): RedactedResult<Record<string, unknown>> {
  const base = applyMap(SPAN_RULES, raw, redactor);
  const source = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const rawAttributes = source['attributes'];
  // `attributes` 本身已在上面被计入丢弃；这里把它前缀内的那部分补回来。
  const attributes: Record<string, string | number | boolean> = {};
  if (typeof rawAttributes === 'object' && rawAttributes !== null) {
    for (const [key, value] of Object.entries(rawAttributes as Record<string, unknown>)) {
      const scalar = key.startsWith(SPAN_ATTRIBUTE_PREFIX) ? scalarOf(value, redactor) : undefined;
      if (scalar !== undefined) {
        attributes[key] = scalar;
      }
    }
  }
  return {
    value: Object.keys(attributes).length === 0 ? base.value : { ...base.value, attributes },
    omitted: base.omitted,
  };
}

// ── 配置 ──────────────────────────────────────────────────────────────────

/** 一个环境变量允许以什么形态出去。 */
export type ConfigPolicy =
  /** 原样（仍过文本脱敏）。 */
  | 'keep'
  /** 一律替换为占位符。 */
  | 'redact'
  /** 只保留协议与主机名（含端口），路径、查询串与 userinfo 全丢。 */
  | 'host-only';

/**
 * 环境变量登记表。
 *
 * `TOPOS_HOME` 登记为**不导出**：它是绝对路径，一律带着本机账户名，而排障需要的
 * 「哪个工作区、哪个会话」在别处已经有了。`TOPOS_MODEL_API_KEY` 是唯一一条
 * 无论如何都替换成占位符的——留一个痕迹，好过让读归档的人以为端点本来就没配凭证。
 */
export const CONFIG_RULES: Readonly<Record<string, ConfigPolicy>> = Object.freeze({
  [ENV_KEYS.baseUrl]: 'host-only',
  [ENV_KEYS.apiKey]: 'redact',
  [ENV_KEYS.model]: 'keep',
  [ENV_KEYS.sandboxMode]: 'keep',
  [ENV_KEYS.enforcement]: 'keep',
  [ENV_KEYS.user]: 'keep',
  [ENV_KEYS.workspace]: 'keep',
});

/**
 * 只留协议与主机名。
 *
 * 解析不出来时给占位符而不是原样：一个解析不了的"地址"完全可能压根不是地址
 * （粘错了的凭证就长这样），原样放行等于把白名单的判断权交给了运气。
 */
export function hostOnly(raw: string): string {
  try {
    const url = new URL(raw);
    return `${url.protocol}//${url.host}`;
  } catch {
    return REPORT_PLACEHOLDER;
  }
}

export function redactConfig(
  env: EnvTable,
  redactor: Redactor,
): RedactedResult<Record<string, string>> {
  const out: Record<string, string> = {};
  let omitted = 0;
  for (const [key, value] of Object.entries(env)) {
    const policy = CONFIG_RULES[key];
    if (policy === undefined || value === undefined) {
      omitted += 1;
      continue;
    }
    if (policy === 'redact') {
      out[key] = REPORT_PLACEHOLDER;
    } else if (policy === 'host-only') {
      out[key] = hostOnly(value);
    } else {
      out[key] = redactor.text(value);
    }
  }
  return { value: out, omitted };
}
