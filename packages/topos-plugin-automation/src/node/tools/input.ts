/**
 * 模型给的那份入参 → 一条 `AutomationTask`。
 *
 * ## 一条纪律：**本文件不写第二套校验**
 *
 * 除了「三个触发变体怎么翻成落盘形态」之外，每一格的合法值域都原样交给
 * `../../task-doc.ts` 的 `taskFrom` 去判。理由写在那个文件的头上，这里只重复结论：
 * 工具层松一格，就会出现"保存成功、然后每个 tick 都在离用户最远那一层抛错"的任务。
 * 各写一套的话，两套的上下界迟早差一个数，而差的那一天没有任何一处会报错。
 *
 * ## 触发形态是唯一一处形状不同，两处都刻意
 *
 * - `interval` 的**相位锚点由本文件算**：它必须落在周期的整数倍网格上（窗口是
 *   `anchor + k × 周期`，锚点跟着保存时刻走的话，一次改名重存就把整条时间线平移，
 *   已经跑过的窗口全部变成"没跑过"的新窗口——而幂等键正是键在窗口起点上的）。
 *   取**严格晚于此刻**的那一格：当前那一格在过去，落在缺省宽限窗里会让一条刚建好的
 *   任务立刻被判为到点。**保存不是运行。**
 * - `once` 收的是**本地日 + 本地时刻**：模型手上没有"此刻是几号"这个事实的可靠来源，
 *   让它自己算 epoch 毫秒等于请它猜。换算规则（回拨取第一次、前拨顺移）只有
 *   `resolveLocalDateTime` 一份。
 */
import { resolveLocalDateTime } from '../../schedule.js';
import {
  assertId,
  readLocalDate,
  readTimeOfDay,
  readTimeZone,
  taskFrom,
  type Fail,
} from '../../task-doc.js';
import { AUTOMATION_TOOL_TRIGGER_KINDS, type AutomationTask } from '../../types.js';

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;

/** 任务正文那十一格（`taskId` 不在里面——文件名就是标识）。 */
const BODY_FIELDS = [
  'name',
  'enabled',
  'workspaceId',
  'prompt',
  'modelProfileId',
  'summon',
  'approvedMode',
  'timeZone',
  'graceSeconds',
  'effectiveRange',
] as const;

type BodyField = (typeof BODY_FIELDS)[number];

/** 允许用 `null` 清空的格：取消召唤、取消点名的模型档案、取消生效区间。其余格的 `null` 直接拒绝。 */
const NULLABLE_FIELDS: ReadonlySet<BodyField> = new Set([
  'summon',
  'modelProfileId',
  'effectiveRange',
]);

/**
 * 递进来是一段 JSON 文本、而这一格本来要的是一个对象——**还原它，不要拒它**。
 *
 * 模型（以及沿途做 schema 转换的网关）把嵌套那一格序列化成文本是常见形态，而
 * 一段 `"{\"kind\":\"interval\",…}"` 与一个对象之间的差别是**无损可还原**的：
 * 还原用的是 `JSON.parse`，不是猜。拒掉它换来的是模型在原地打转——它看不见自己
 * 那一格被序列化过，只会换个形态再递一次同样的东西（产线上连着三次都是这样）。
 *
 * 三条闸，任一不成立就原样交回去，由解析层用它自己的措辞去说哪一格不对：
 *
 *  - **只对结构化的那几格生效**（{@link STRUCTURED_FIELDS}）。`prompt` 完全可能是
 *    一段以 `{` 开头的 JSON 正文，对它做还原等于把用户的指令悄悄变成一个对象。
 *  - **只还原看起来是对象或数组的文本**。`"5"` 解析得出一个数字，但那一格要的从来
 *    不是数字，把它变成 `5` 只是把错误往后挪一层。
 *  - **解析不出来就当没这回事**。一段不成 JSON 的文本原样往下走，那条错才说得出
 *    收到的原文是什么。
 */
function revived(value: unknown): unknown {
  if (typeof value !== 'string') {
    return value;
  }
  const text = value.trim();
  if (!text.startsWith('{') && !text.startsWith('[')) {
    return value;
  }
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === 'object' && parsed !== null ? parsed : value;
  } catch {
    return value;
  }
}

/**
 * 值本来就是对象或数组的那几格。**类型钉在 {@link BodyField} 上**：往这里补一个
 * 拼错的键或一个标量格，编译不过——而不是得到一条"看着守住了、实际一个字都没落地"
 * 的规矩。`trigger` 不在 {@link BODY_FIELDS} 里（它不走"没给就不动"那条路），因此
 * 单列。
 */
const STRUCTURED_FIELDS: ReadonlySet<BodyField | 'trigger'> = new Set([
  'trigger',
  'summon',
  'effectiveRange',
]);

function fieldOf(input: unknown, name: string): unknown {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return undefined;
  }
  const raw = (input as Record<string, unknown>)[name];
  return STRUCTURED_FIELDS.has(name as BodyField | 'trigger') ? revived(raw) : raw;
}

/**
 * 一条已有任务的正文字段。**`automation_update` 的"没给的一格不动"就靠它**。
 *
 * 取的是已经落盘的那一份，因此 `trigger` 已是落盘形态（`anchorEpochMs` /
 * `atEpochMs` 都在里面）——它**不许**再走一遍下面那个翻译，那会把相位锚点重算一遍，
 * 于是一次"只改个名字"的更新把整条时间线平移。所以 `trigger` 不在这张表里。
 *
 * 返回类型钉死在 {@link BODY_FIELDS} 上，那一格才是这条论证真正的闸：写成开放的
 * `Record<string, unknown>` 时，往下面这个对象里补一行 `trigger` 编译得过、也跑得过
 * （`trigger` 由 {@link taskFromToolInput} 另行赋值，多出来的这一格没有任何读者），
 * 于是上面那段话读起来像一条被守住的规矩，实际上一个字都没落地。钉住之后，补那一行
 * 是一处编译错误。
 */
function previousFieldsOf(task: AutomationTask): Readonly<Record<BodyField, unknown>> {
  return {
    name: task.name,
    enabled: task.enabled,
    workspaceId: task.workspaceId,
    prompt: task.prompt,
    modelProfileId: task.modelProfileId,
    summon: task.summon,
    approvedMode: task.approvedMode,
    timeZone: task.timeZone,
    graceSeconds: task.graceSeconds,
    effectiveRange: task.effectiveRange,
  };
}

/**
 * 间隔那一档的周期。**这不是值域校验，是"这两格能不能拿来做算术"**。
 *
 * 上界（`every ≤ 100000`）刻意不在这里判：判了就是本文件的第二套校验，而那正是文件头
 * 那条纪律要防的事。算得出周期就算锚点，算不出就把锚点留在此刻，让解析层用它自己的
 * 措辞去说 `every` / `unit` 哪里不对——**一格的毛病不该由另一格报出来**。
 */
function periodMsOf(every: unknown, unit: unknown): number | undefined {
  if (typeof every !== 'number' || !Number.isInteger(every) || every < 1) {
    return undefined;
  }
  if (unit !== 'minutes' && unit !== 'hours') {
    return undefined;
  }
  return every * (unit === 'hours' ? HOUR_MS : MINUTE_MS);
}

function anchorEpochMsOf(record: Readonly<Record<string, unknown>>, nowEpochMs: number): number {
  const period = periodMsOf(record.every, record.unit);
  return period === undefined ? nowEpochMs : (Math.floor(nowEpochMs / period) + 1) * period;
}

/** 回显时截多长。够看出自己递了什么，又不至于把一整段文本塞回上下文。 */
const SHAPE_EXCERPT = 80;

/**
 * 收到的到底是什么。**这一句是这条错唯一有区分力的部分。**
 *
 * 只说"必须是一个对象"时，一个把这一格序列化成文本的模型读不出任何可操作的信息——
 * 它手里那段文本在它自己看来就是一个对象的意思，于是它换一种触发形态再递一次，
 * 得到一模一样的错。产线上这条路走了三个来回，三次都没有改到点子上。
 */
function shapeOf(value: unknown): string {
  if (Array.isArray(value)) {
    return '一个数组';
  }
  if (typeof value === 'string') {
    const excerpt =
      value.length > SHAPE_EXCERPT ? `${value.slice(0, SHAPE_EXCERPT)}…（已截断）` : value;
    return `一段文本：${excerpt}`;
  }
  return value === null ? 'null' : `一个${typeof value}`;
}

/**
 * 模型写的那个 `trigger` → 落盘形态。
 *
 * **cron 死在这一句上**：`kind` 不在闭集里就当场拒，并把三种形态说清楚。schema 那一层
 * 已经让它写不出来，这一层是给"模型硬塞一个 schema 之外的形状"留的第二道——两道都要，
 * 因为 schema 是给采样看的，不是一道执行得了的闸。
 *
 * 拒绝文本只说"不接受、改用哪三种"。不收 cron 的理由（方言互不兼容且分歧不报错、夏令时
 * 与相位锚点表达不出来）写在 `schema.ts` 的 `AUTOMATION_TRIGGER_VARIANTS` 注释里，
 * 模型可见文本不复述。
 */
function triggerDocOf(
  value: unknown,
  timeZone: string,
  nowEpochMs: number,
  fail: Fail,
): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw fail(
      `trigger 必须是一个 JSON 对象，收到的是${shapeOf(value)}。` +
        'calendar（按日历重复）/ interval（按间隔重复）/ once（只跑一次）三选一，' +
        '例如 {"kind":"interval","every":5,"unit":"minutes"}。' +
        '请把它作为对象直接写进参数，不要写成数组，也不要写成一段 JSON 文本',
    );
  }
  const record = value as Record<string, unknown>;
  const kind = AUTOMATION_TOOL_TRIGGER_KINDS.find((one) => one === record.kind);
  if (kind === undefined) {
    throw fail(
      `trigger.kind 只能是 ${AUTOMATION_TOOL_TRIGGER_KINDS.join(' / ')} 之一，` +
        `收到的是 ${JSON.stringify(record.kind)}。` +
        '不接受 cron 表达式，请改用 calendar / interval / once 描述',
    );
  }
  if (kind === 'calendar') {
    // 原样交给解析层：`cadence` 与 `at` 的值域只有它那一份。
    return { ...record, kind };
  }
  if (kind === 'interval') {
    return {
      kind,
      every: record.every,
      unit: record.unit,
      anchorEpochMs: anchorEpochMsOf(record, nowEpochMs),
    };
  }
  const date = readLocalDate(record.date, 'trigger.date', fail);
  const at = readTimeOfDay(record.at, fail);
  return { kind, atEpochMs: resolveLocalDateTime(date, at, timeZone).epochMs };
}

/**
 * 「允许读取网页」**不收**模型给的值。两件工具对其余未知键是静默忽略的，但这一格单独拒：
 * 模型照着用户原话塞一个 `networkRead: true` 再看到「创建成功」，会以为已经开了。
 */
const NETWORK_READ_REFUSAL =
  'networkRead（允许读取网页）只能由用户在「定时任务」编辑页的「执行权限」中开启，' +
  '工具不能设置这一项。请去掉这一格，并转告用户到编辑页开启';

/**
 * 改动其中任何一格即关闭「允许读取网页」：这几格决定任务「去读什么、拿什么去读」。
 * 一条已开启的任务读到注入网页后，若能改写自己或别的已开启任务的指令而开关原样保留，
 * 一条每天定时外带数据的任务就被持久化了（`topos-automation-network-read` design §2.2）。
 * 名称、启停、触发、时区、宽限窗、生效区间、投递目标改不动这两件事，保留原值。
 */
const NETWORK_READ_RESET_FIELDS = [
  'prompt',
  'workspaceId',
  'summon',
  'modelProfileId',
  'approvedMode',
] as const satisfies readonly (keyof AutomationTask)[];

function hasOwnKey(input: unknown, key: string): boolean {
  return typeof input === 'object' && input !== null && Object.hasOwn(input, key);
}

/** 用户已开启、且这次没改到上面那几格时才保留；比的是解析后的值，原样回传同一份指令不算改动。 */
function networkReadKept(previous: AutomationTask | undefined, next: AutomationTask): boolean {
  return (
    previous?.networkRead === true &&
    NETWORK_READ_RESET_FIELDS.every(
      (key) => JSON.stringify(previous[key]) === JSON.stringify(next[key]),
    )
  );
}

export interface ToolTaskInput {
  /** 文件名就是标识；它不进正文。 */
  readonly taskId: unknown;
  /** 模型交上来的那个对象，**永远当 `unknown` 看**。 */
  readonly input: unknown;
  /** 改一条已有任务时的那一份；新建时不给。 */
  readonly previous?: AutomationTask | undefined;
  readonly nowEpochMs: number;
  readonly defaultTimeZone: string;
  readonly fail: Fail;
}

/**
 * 建或改一条任务。**新建与更新走同一条路**——两条路各拼一份字段的话，
 * "更新时没给的那一格"与"新建时的缺省"迟早给出两套答案。
 *
 * 显式给 `null` 的语义是**清空这一格**，只对 {@link NULLABLE_FIELDS} 开放；不给这一格
 * 才是"保持原样"。JSON 里没有 `undefined`，所以这两件事只能靠 `null` 分开。其余格给
 * `null` 直接拒绝——放过去的话 `enabled: null` 会把任务静默停用、`workspaceId: null`
 * 会清掉必填项，而工具描述写的是「其余格不接受 null」。
 */
export function taskFromToolInput(options: ToolTaskInput): AutomationTask {
  const { fail, input, nowEpochMs } = options;
  if (hasOwnKey(input, 'networkRead')) {
    throw fail(NETWORK_READ_REFUSAL);
  }
  const previous = options.previous === undefined ? undefined : previousFieldsOf(options.previous);
  const pick = (key: BodyField): unknown => {
    const raw = fieldOf(input, key);
    if (raw === undefined) {
      return previous?.[key];
    }
    if (raw === null) {
      if (!NULLABLE_FIELDS.has(key)) {
        throw fail(`${key} 不接受 null；不改这一格就不要传它。`);
      }
      return undefined;
    }
    return raw;
  };
  const timeZone = readTimeZone(pick('timeZone'), options.defaultTimeZone, fail);
  const rawTrigger = fieldOf(input, 'trigger');
  const fields: Record<string, unknown> = { timeZone };
  for (const key of BODY_FIELDS) {
    fields[key] = key === 'timeZone' ? timeZone : pick(key);
  }
  fields.trigger =
    rawTrigger === undefined || rawTrigger === null
      ? options.previous?.trigger
      : triggerDocOf(rawTrigger, timeZone, nowEpochMs, fail);
  const task = taskFrom(assertId(options.taskId, fail), fields, {
    fail,
    defaultTimeZone: options.defaultTimeZone,
  });
  /*
   * 不经 `previousFieldsOf`（那张表钉在 `BodyField` 上，`networkRead` 不是模型可给的一格），
   * 像 `trigger` 那样单独赋值。
   */
  return { ...task, networkRead: networkReadKept(options.previous, task) };
}
