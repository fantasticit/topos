import { executionFields } from './execution-config.js';
/**
 * 自动化任务文档的**解析与落盘形态**：一份任意的 JSON ⇄ 一条 `AutomationTask`。
 *
 * 从 `store.ts` 里拆出来，理由是那份文件到了 `max-lines` 的 500 行上限；而这条缝本来
 * 就该在这里——本文件一个字节的存储都不认识（没有 `DocStore`、没有 `EventStore`、
 * 没有墙钟），它只回答"这堆字段合不合法、写回去长什么样"。
 *
 * 三条裁决仍然是 `store.ts` 文件头那三条，其中第三条的主人在这里：
 *
 * **校验的边界与 `schedule.ts` 的 `assertValidTask` 逐条对齐，且只会更严不会更松。**
 * 两层的关注点不同：调度层收的是**已经类型正确**的对象（它的校验是最后一道保险丝），
 * 本层收的是**一份任意的 JSON**（用户手改的、或别的程序写的），所以每个字段都得有运行时
 * 校验。但两层的**上下界必须是同一组数**——本层松一格就会出现"保存成功、然后每个 tick
 * 都在离用户最远的那一层抛错"的任务。这条约束由用例「存得进去的一定跑得起来」钉住。
 */
import type { DocKey } from '@topos/core';

import { AutomationError } from './errors.js';

import type { CalendarCadence, LocalDate, LocalTimeOfDay, Weekday } from './schedule.js';
import {
  AUTOMATION_APPROVED_MODES,
  AUTOMATION_CALENDAR_UNITS,
  AUTOMATION_INTERVAL_UNITS,
  AUTOMATION_RUN_STATUSES,
  AUTOMATION_TASK_SUFFIX,
  AUTOMATION_TRIGGER_KINDS,
  DEFAULT_AUTOMATION_GRACE_SECONDS,
  MAX_AUTOMATION_GRACE_SECONDS,
  isSafeAutomationId,
  type AutomationApprovedMode,
  type AutomationEffectiveRange,
  type AutomationRunRecord,
  type AutomationRunStatus,
  type AutomationTask,
  type AutomationTrigger,
  type SummonRef,
} from './types.js';

/**
 * 造一条错。三条路径（读盘 / 写入 / 读运行记录）只有码与外壳不同，校验规则是同一份。
 *
 * **抛的是 `AutomationError` 而不是宿主那个 `HostError`**：本包在依赖图上排在宿主
 * 前面，引不动它（理由与形状见 `./errors.ts`）。宿主那一侧的 `rpcCode` 由
 * `automation-rpc.ts` 的 `asHostError()` 补上，码本身逐字不变。
 */
export type Fail = (reason: string, cause?: unknown) => AutomationError;

export function corruptTask(key: DocKey, id: string): Fail {
  return (reason, cause) =>
    new AutomationError(
      'AUTOMATION_TASK_CORRUPT',
      `定时任务「${id}」的配置无法读取：${reason}。该文件可能在手工编辑时被改坏，` +
        `位置是 ${key}。请修正该文件后重试；若不再需要这条任务，请删除该文件。`,
      cause === undefined ? {} : { cause },
    );
}

export function invalidTask(id: string): Fail {
  return (reason) =>
    new AutomationError(
      'AUTOMATION_TASK_INVALID',
      `定时任务「${id}」保存失败：${reason}。请在「定时任务」中修改该任务后重新保存。`,
    );
}

/**
 * 用户标识过不了关那一档。
 *
 * **不复用 {@link invalidTask}**：那条外壳说的是「定时任务「X」保存失败……请在
 * 「定时任务」中修改该任务后重新保存」，而这里的 X 是**用户名**，不是任务标识——
 * 主语与下一步双双错位：用户没建过一条叫这个名字的任务，也不该去任务编辑页改自己的
 * 用户名。一个中文用户名的机器上，屏幕上那句话会指着一条根本不存在的任务。
 *
 * 下一步只说得出这么多：这个标识取自当前登录身份、它要当目录名用。**不编一条
 * "在设置里改用户标识"的路**——本仓今天没有那个入口。
 */
export function invalidUserId(id: string): Fail {
  return (reason) =>
    new AutomationError(
      'AUTOMATION_TASK_INVALID',
      `定时任务无法为用户「${id}」准备存放位置：${reason}。` +
        '该标识取自当前登录用户，定时任务用它作为数据目录名，因此必须符合上述限制。',
    );
}

export function corruptRun(taskId: string, seq: number): Fail {
  return (reason) =>
    new AutomationError(
      'AUTOMATION_RUN_CORRUPT',
      `定时任务「${taskId}」的运行记录无法读取（第 ${seq} 条）：${reason}。` +
        '运行记录是只追加的审计日志，出现这种情况通常意味着它被外部程序改写过。' +
        '请检查该任务的运行记录文件是否被修改，恢复后重试。',
    );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function readText(value: unknown, label: string, fail: Fail): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw fail(`${label} 必须是一段非空文本`);
  }
  return value;
}

/**
 * 闭集里挑一个。
 *
 * 用 `find` 而不是 `includes` + `as`：`as` 在这里会把"运行时查过了"与"类型上确实是它"
 * 混成一件事，于是哪天闭集与类型漂开了，编译器一声不吭。`find` 的返回值本身就带着类型。
 */
function readOneOf<T extends string | number>(
  value: unknown,
  label: string,
  allowed: readonly T[],
  fail: Fail,
): T {
  const found = allowed.find((item) => item === value);
  if (found === undefined) {
    throw fail(`${label} 只能是 ${allowed.join(' / ')} 之一，收到的是 ${JSON.stringify(value)}`);
  }
  return found;
}

function readIntegerWithin(
  value: unknown,
  label: string,
  range: readonly [number, number],
  fail: Fail,
): number {
  const [min, max] = range;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw fail(`${label} 必须是 ${min} 到 ${max} 之间的整数，收到的是 ${JSON.stringify(value)}`);
  }
  return value;
}

/**
 * 绝对时刻（epoch 毫秒）。**不接受 ISO 字符串**——那是上一版的落盘形态。
 *
 * 悄悄兼容它的代价是：`Date.parse` 认得半打互不等价的写法（带偏移的、不带的、只有日期的），
 * 而不带偏移的那种由运行环境决定含义。宁可让一份旧文档当场报错，也不要让它按某个
 * 谁也说不清的时区跑起来。
 */
function readEpochMs(value: unknown, label: string, fail: Fail): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw fail(`${label} 必须是一个绝对时刻（epoch 毫秒），收到的是 ${JSON.stringify(value)}`);
  }
  return value;
}

/** 缺 `enabled` 视为**未启用**：一份没写完的文档不该自己在无人值守时跑起来。 */
function readEnabled(value: unknown, fail: Fail): boolean {
  if (value === undefined) {
    return false;
  }
  if (typeof value !== 'boolean') {
    throw fail('enabled 只能是 true 或 false');
  }
  return value;
}

/**
 * 「允许读取网页」。缺这一格即**关**（旧任务与降级都落在收紧的那一侧）；不是布尔值当场判坏，
 * 与 `enabled` 同一种 fail-closed——`"true"` 这类手滑不能悄悄被当成开或关。
 */
function readNetworkRead(value: unknown, fail: Fail): boolean {
  if (value === undefined) {
    return false;
  }
  if (typeof value !== 'boolean') {
    throw fail('networkRead 只能是 true 或 false');
  }
  return value;
}

/**
 * 预先批准的档位。**fail-closed，未知值也拒**：`exec/sandbox.ts` 在
 * `danger-full-access` 下走的是显式分支、根本不进接缝，沿途一个断言都不会响，
 * 而 TypeScript 对一份手改的 JSON 帮不上任何忙——这道闸只能设在这里。
 */
function readApprovedMode(value: unknown, fail: Fail): AutomationApprovedMode {
  if (value === undefined) {
    return 'read-only';
  }
  if (value === 'danger-full-access') {
    /*
     * **这条消息的读者是模型与手改 JSON 的人，不是表单前的用户。**
     *
     * 它经 `node/tools/index.ts` 的 `failFor` 原样成为工具失败文本，也经 `corruptTask`
     * 指着盘上那份文件。两种读者手里都是 JSON 键名（`approvedMode`）与枚举值
     * （`read-only` / `workspace-write`），不是界面标签——表单前的用户另有一条通道：
     * `surface/model/automation-draft.ts` 在保存前就用界面标签把同一件事报出来了。
     * 从前这里写「「执行权限」不接受「完全访问」……请改为「只读」或「可写入工作区」」，
     * 模型读完得自己猜那是哪一格、合法值怎么拼。
     *
     * 这一档单独一句而不并进 `readOneOf`：它与"拼错了"不同，是一个**合法但被拒**的值，
     * 不说出"为什么这一档不收"，模型会换个大小写再试一次。
     */
    throw fail(
      'approvedMode 不接受 danger-full-access：无人值守的运行无法当场请求授权，' +
        '只能是 read-only 或 workspace-write',
    );
  }
  return readOneOf(value, 'approvedMode', AUTOMATION_APPROVED_MODES, fail);
}

/**
 * 时区名拼错**当场拒**。
 *
 * 不拒的话它会安静地退回本机时区，于是一条本该在东八区九点跑的任务在别的钟点上跑，
 * 而界面上、日志里、文件里三处都看不出哪里不对。
 *
 * 文档里没写时，补上组合根注入的那一个（通常是本机时区）并**参与落盘**：这样"没写"
 * 这件含糊事只有一次机会存在，写回去之后同一份文档换台机器读到的仍是同一个时区。
 */
export function readTimeZone(value: unknown, fallback: string, fail: Fail): string {
  const name = value === undefined ? fallback : readText(value, 'timeZone', fail);
  try {
    Intl.DateTimeFormat('en-US', { timeZone: name });
  } catch (cause) {
    throw fail(`timeZone 不是可识别的 IANA 时区名：${JSON.stringify(name)}`, cause);
  }
  return name;
}

/** 宽限窗。缺省与上界的理由写在 `types.ts` 的两个常量上。 */
function readGraceSeconds(value: unknown, fail: Fail): number {
  if (value === undefined) {
    return DEFAULT_AUTOMATION_GRACE_SECONDS;
  }
  return readIntegerWithin(value, 'graceSeconds', [0, MAX_AUTOMATION_GRACE_SECONDS], fail);
}

/**
 * 模型档案标识。**可选，不写就是"用这次装配的默认模型"**——不比对档案是否真的存在，
 * 那要读模型配置那一侧的清单，而装配时机不在本模块手里（与 `workspaceId` 同一个
 * 决定：这里只管形状对不对，"点名了一个不存在的东西"留给调用点去发现）。
 */
function readModelProfileId(value: unknown, fail: Fail): string | undefined {
  return value === undefined ? undefined : readText(value, 'modelProfileId', fail);
}

/**
 * 召唤的那一位（开放召唤引用 `{ provider, id }`）。**缺来源、缺标识一律拒，不猜也不退回
 * "不召唤"**——与触发形态同一条道理：宁可当场看到一条错，也不该得到一条悄悄没有召唤任何人的
 * 任务。旧形状（`{ kind, id }`）同样拒：它说不出由谁解释这个标识，请重新选择召唤对象。
 */
function readSummon(value: unknown, fail: Fail): SummonRef | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!isRecord(value)) {
    throw fail('summon 不是一个对象，它的形状是 { provider, id }');
  }
  return {
    provider: readText(value.provider, 'summon.provider', fail),
    id: readText(value.id, 'summon.id', fail),
  };
}

const LOCAL_DATE_SHAPE = /^\d{4}-\d{2}-\d{2}$/;

/** `new Date(Date.UTC(…))` 是**纯转换**（给定字段 → 同一个值），不是取当前时间。 */
const daysInMonth = (year: number, month: number): number =>
  new Date(Date.UTC(year, month, 0)).getUTCDate();

/**
 * 一个本地日 `YYYY-MM-DD`，且**那一天真的存在**（`2026-02-30` 拒）。
 *
 * **导出是给工具层的 `once` 那一档用的**（`node/tools/input.ts`），理由与
 * {@link readTimeOfDay} 一字不差：日期的判据只有这一份。
 *
 *
 * 形态校验在这里重写了一遍而不是复用 `schedule.ts` 的 `parseLocalDate`：那一份抛的是裸
 * `Error`，而本层欠用户的是一条带错误码、带文件位置、说得出下一步的消息。两份的**判据**
 * 必须一致，靠的是「存得进去的一定跑得起来」那条用例，不是靠共用一个函数。
 */
export function readLocalDate(value: unknown, label: string, fail: Fail): LocalDate {
  const text = readText(value, label, fail);
  const [year, month, day] = text.split('-').map(Number);
  const shaped =
    LOCAL_DATE_SHAPE.test(text) &&
    year !== undefined &&
    month !== undefined &&
    day !== undefined &&
    year >= 1970 &&
    month >= 1 &&
    month <= 12 &&
    day >= 1 &&
    day <= daysInMonth(year, month);
  if (!shaped) {
    throw fail(`${label} 必须写成 YYYY-MM-DD 且那一天真实存在，收到的是 ${JSON.stringify(text)}`);
  }
  return text;
}

/**
 * 生效区间：两端都是**本地日、闭区间**，缺的那一端是 `null` 而不是"不存在这个键"。
 *
 * 落盘时即便两端都是 `null` 也照写——这份文件的读者包括人，把缺省摆在明处比让人去猜
 * "没有这一格是什么意思"便宜得多。
 */
function readEffectiveRange(value: unknown, fail: Fail): AutomationEffectiveRange {
  if (value === undefined) {
    return { fromDate: null, untilDate: null };
  }
  if (!isRecord(value)) {
    throw fail('effectiveRange 不是一个对象，它的形状是 { fromDate, untilDate }');
  }
  const read = (raw: unknown, label: string): LocalDate | null =>
    raw === undefined || raw === null ? null : readLocalDate(raw, label, fail);
  const fromDate = read(value.fromDate, 'effectiveRange.fromDate');
  const untilDate = read(value.untilDate, 'effectiveRange.untilDate');
  // `YYYY-MM-DD` 的字典序就是日期序，这里不需要再解析一次。
  if (fromDate !== null && untilDate !== null && fromDate > untilDate) {
    throw fail('effectiveRange.fromDate 晚于 effectiveRange.untilDate，这条任务永远不会触发');
  }
  return { fromDate, untilDate };
}

const WEEKDAYS: readonly Weekday[] = [0, 1, 2, 3, 4, 5, 6];

function readCadence(value: unknown, fail: Fail): CalendarCadence {
  if (!isRecord(value)) {
    throw fail('trigger.cadence 缺失，或者它不是一个对象');
  }
  const unit = readOneOf(value.unit, 'trigger.cadence.unit', AUTOMATION_CALENDAR_UNITS, fail);
  if (unit === 'weekly') {
    return { unit, weekday: readOneOf(value.weekday, 'trigger.cadence.weekday', WEEKDAYS, fail) };
  }
  if (unit === 'monthly') {
    return {
      unit,
      dayOfMonth: readIntegerWithin(value.dayOfMonth, 'trigger.cadence.dayOfMonth', [1, 31], fail),
    };
  }
  return { unit };
}

/**
 * 本地时刻。**导出是给工具层的 `once` 那一档用的**（`node/tools/input.ts`）：那一档在
 * 界面与模型面上收的是"哪一天的几点几分"，而这两格的值域必须与 `calendar` 的 `at`
 * 逐字同一份——各写一份的话，同一个 `hour: 26` 在两条路上一条拒一条收。
 */
export function readTimeOfDay(value: unknown, fail: Fail): LocalTimeOfDay {
  if (!isRecord(value)) {
    throw fail('trigger.at 缺失，或者它不是一个对象，它的形状是 { hour, minute }');
  }
  return {
    hour: readIntegerWithin(value.hour, 'trigger.at.hour', [0, 23], fail),
    minute: readIntegerWithin(value.minute, 'trigger.at.minute', [0, 59], fail),
  };
}

/**
 * 相位锚点缺席时补的那个数：**epoch 原点**。
 *
 * ## 为什么这一格可以补，而 `once` 的 `atEpochMs` 不可以
 *
 * 间隔那一档的窗口是 `anchor + k × 周期`。`anchor` 取周期的**任意**整数倍，给出的都是
 * 同一个窗口集合——它决定的只是相位，不是"哪一刻跑"。而 0 是这些等价取值里唯一一个
 * 不依赖任何外部事实的：它与工具那一侧算出来的锚点（`node/tools/input.ts` 的
 * `(⌊now / 周期⌋ + 1) × 周期`）落在同一张网格上。`atEpochMs` 则相反，它**就是**那一刻，
 * 补一个默认值等于替用户挑了一个他从没说过的时刻，因此那一格缺席仍然是整份文档坏掉。
 *
 * ## 为什么不能补一个跟着"此刻"走的锚点
 *
 * 调度循环**每一拍都重新 `scanTasks()`**（`node/loop.ts` 的 `runRound`），也就是说这个
 * 补齐每一拍都会重新发生一次。补"下一格网格"的话，起点每一拍都被推到未来，而
 * `schedule.ts` 的 `rawWindowAfter` 在 `at < anchorEpochMs` 时返回的正是那个起点——
 * 于是下一次触发永远在未来，这条任务一次都不会执行，且沿途没有任何一处报错。
 * 与 `now` 无关这件事不是洁癖，是这条补齐能不能成立的前提。
 *
 * ## 代价：补齐之后紧邻的那个窗口可能立刻算作到点
 *
 * 首次判定的下界是 `now - 宽限窗`（`schedule.ts`），因此一条刚补齐的间隔任务可能在
 * 一个周期内就跑一次。**周期比宽限窗短时还有一个次生效应**：那一拍除了这一次运行，
 * 还会给 `(now - 宽限窗, now]` 里更早的那几个窗口各留一条"已跳过"的记录（`node/loop.ts`）
 * ——`every: 1 minutes` 配默认的 300 秒宽限窗就是四条。用户刚写完一份任务，打开就看见
 * 几条已跳过。那是噪音，不是错：那些窗口确实过去了，而"过去的窗口留痕、不补跑"是这块
 * 能力自己的规矩。
 *
 * 这与工具那一侧"保存不是运行"的裁决**不冲突**：那条守的是
 * "用户刚点了保存"这一刻，而手工写进目录的文件没有这样一刻可用——读盘时它早已不是
 * 保存时刻。相比之下，反过来（永不触发）是无人值守场景里最坏的那种静默失效。
 */
const INTERVAL_ANCHOR_ORIGIN = 0;

/**
 * 三种形态之外的一切一律拒（未知 `kind` 不猜、不退回缺省）：一个把 `kind` 拼错的
 * 用户，宁可当场看到一条错，也不该得到一条"存下了但永远不触发"的任务。
 *
 * **上一版的 `cron` 同样落在"未知"这一档**，而且不是漏了——见 `types.ts` 文件头。
 */
function readTrigger(value: unknown, fail: Fail): AutomationTrigger {
  if (!isRecord(value)) {
    throw fail('trigger 缺失，或者它不是一个对象');
  }
  const kind = readOneOf(value.kind, 'trigger.kind', AUTOMATION_TRIGGER_KINDS, fail);
  if (kind === 'webhook') {
    return { kind };
  }
  if (kind === 'calendar') {
    return { kind, cadence: readCadence(value.cadence, fail), at: readTimeOfDay(value.at, fail) };
  }
  if (kind === 'interval') {
    return {
      kind,
      // 上界与 `schedule.ts` 的 `assertValidTrigger` 是同一个数（见文件头第三条）。
      every: readIntegerWithin(value.every, 'trigger.every', [1, 100_000], fail),
      unit: readOneOf(value.unit, 'trigger.unit', AUTOMATION_INTERVAL_UNITS, fail),
      anchorEpochMs:
        value.anchorEpochMs === undefined
          ? INTERVAL_ANCHOR_ORIGIN
          : readEpochMs(value.anchorEpochMs, 'trigger.anchorEpochMs', fail),
    };
  }
  return { kind, atEpochMs: readEpochMs(value.atEpochMs, 'trigger.atEpochMs', fail) };
}

/** 解析一份任务文档要给的东西：出错怎么说、以及文档没写时区时补哪一个。 */
export interface ParseContext {
  readonly fail: Fail;
  readonly defaultTimeZone: string;
}

/**
 * 一份文档正文 → 一条任务。
 *
 * 读盘与写入共用它，且不是为了少写几行：两条路径若各校验一套，迟早会出现
 * "存得进去、读不回来"的任务，而那种任务在界面上表现为一条打不开的记录。
 */
export function taskFrom(
  taskId: string,
  fields: Record<string, unknown>,
  ctx: ParseContext,
): AutomationTask {
  const { fail } = ctx;
  const workspaceId =
    fields.workspaceId === undefined
      ? undefined
      : readText(fields.workspaceId, 'workspaceId', fail);
  const modelProfileId = readModelProfileId(fields.modelProfileId, fail);
  const summon = readSummon(fields.summon, fail);
  return {
    taskId,
    name: readText(fields.name, 'name', fail),
    enabled: readEnabled(fields.enabled, fail),
    ...(workspaceId === undefined ? {} : { workspaceId }),
    ...executionFields(fields),
    prompt: readText(fields.prompt, 'prompt', fail),
    ...(modelProfileId === undefined ? {} : { modelProfileId }),
    ...(fields.deliveryTarget === undefined
      ? {}
      : { deliveryTarget: readText(fields.deliveryTarget, 'deliveryTarget', fail) }),
    ...(summon === undefined ? {} : { summon }),
    approvedMode: readApprovedMode(fields.approvedMode, fail),
    networkRead: readNetworkRead(fields.networkRead, fail),
    timeZone: readTimeZone(fields.timeZone, ctx.defaultTimeZone, fail),
    graceSeconds: readGraceSeconds(fields.graceSeconds, fail),
    effectiveRange: readEffectiveRange(fields.effectiveRange, fail),
    trigger: readTrigger(fields.trigger, fail),
  };
}

export function parseTask(
  key: DocKey,
  id: string,
  text: string,
  defaultTimeZone: string,
): AutomationTask {
  const fail = corruptTask(key, id);
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (cause) {
    throw fail('文件里的内容不是合法的 JSON', cause);
  }
  if (!isRecord(value)) {
    throw fail('文件里的内容不是一个 JSON 对象');
  }
  return taskFrom(id, value, { fail, defaultTimeZone });
}

/** 落盘形态：**标识不在正文里**（文件名就是它），字段顺序按人读的顺序排。 */
export function documentOf(task: AutomationTask): string {
  const doc = {
    name: task.name,
    enabled: task.enabled,
    ...(task.workspaceId === undefined ? {} : { workspaceId: task.workspaceId }),
    ...(task.execution === undefined ? {} : { execution: task.execution }),
    ...(task.precheck === undefined ? {} : { precheck: task.precheck }),
    ...(task.binding === undefined ? {} : { binding: task.binding }),
    prompt: task.prompt,
    ...(task.modelProfileId === undefined ? {} : { modelProfileId: task.modelProfileId }),
    ...(task.deliveryTarget === undefined ? {} : { deliveryTarget: task.deliveryTarget }),
    ...(task.summon === undefined ? {} : { summon: task.summon }),
    approvedMode: task.approvedMode,
    // 只在开启时写出：缺这一格的语义本来就是关，旧文件重新保存不多出一行。
    ...(task.networkRead ? { networkRead: true } : {}),
    timeZone: task.timeZone,
    graceSeconds: task.graceSeconds,
    effectiveRange: task.effectiveRange,
    trigger: task.trigger,
  };
  // 缩进两格、换行收尾：这份文件的读者包括人，一行流不是给人看的。
  return `${JSON.stringify(doc, null, 2)}\n`;
}

export function taskIdOf(key: DocKey): string {
  const name = key.split('/').pop() ?? key;
  return name.slice(0, name.length - AUTOMATION_TASK_SUFFIX.length);
}

/**
 * **用户名那一格用这把尺子，不用 {@link assertId} 那把。**
 *
 * `assertId` 量的是**任务标识**——它既当文件名又当事件流 id，还要拼进会话标识
 * （`auto-<taskId>-<窗口起点>`），所以取两边的交集、只放 ASCII 字母数字与 `. _ -`。
 *
 * **`userId` 不是那种东西**：它从头到尾只当**一段路径**用（`automationTaskKey` /
 * `automationTasksPrefix` 与运行记录那个目录），从来不当流 id。拿流 id 的尺子去量它
 * 是量错了对象，而代价很具体——`topos init` 的用户名一格收中文，撞上时那一抛发生在
 * **装配期**：命令行那一路 `topos run` 被整个打死，桌面宿主更重（`main.ts` 起后台
 * 服务时就造这份 store，等于这类用户一个后台服务都起不来）。而错误说的是「定时任务
 * 「小明」保存失败：任务标识 "小明" 不可用」——**指向一个用户根本没建过的任务**。
 *
 * **放开的是字符集，不是安全性，也不是长度。** 这句话从前只说了字符集，而
 * {@link assertId} 那把旧尺子上还有一格 `{0,63}`——照着"只放开字符集"去读，会以为
 * 长度那一格还在，实际是**一个字符都不限**。下面每一条都能把写入引到用户名那一段
 * 之外、或者引到一个落不了盘的地方，仍然当场拒绝：
 *
 *  - 空串与纯空白——`docs` 的键会塌掉一段；
 *  - 前后带空白——同一个人会得到两个不同的目录，而肉眼分不出；
 *  - `.` 与 `..`——路径穿越；
 *  - `/` 与 `\`——凭空多出一层，且两个平台上的含义还不一样；
 *  - 控制字符（含换行、制表）——写得进文件名，却没有任何一处显示得出来；
 *  - 超过 {@link MAX_USER_ID_BYTES} 字节——见那个常量上写的为什么。
 *
 * **拒绝语里必须逐条说得出是哪一条**（`control/rules/user-facing-copy.md` 第三条禁令）。
 * 它从前漏掉了 `.` 与 `..`：一个叫 `..` 的用户读完那句话，四条限制他一条都没违反，
 * 而系统仍然拒绝他——那种错误比不给理由更坏，因为它看起来给了理由。
 *
 * 「接下来做什么」那一段由 `Fail` 的外壳给（见下面那条行内注释），本函数只负责
 * 把判据说全。
 */
/*
 * 路径分隔符与空格走正则；**控制字符另判**。
 *
 * 把它们写进正则会撞 ESLint 的 no-control-regex，而那条规则是对的——绝大多数时候
 * 正则里出现控制字符是笔误。这里是少数的例外（真的要挡它们），于是把这一档挪出
 * 正则，而不是关掉一条挡笔误的规则。
 */
const UNSAFE_USER_ID = /[/\\ ]/;

/**
 * 用户名那一段的**字节上限**。
 *
 * 255 是常见文件系统对**单个路径段**的上限（ext4 与 APFS 是 255 字节，NTFS 是 255 个
 * UTF-16 码元）。这一格从头到尾只当一段目录名用，因此量的就是它自己那一段，不是整条
 * 路径——`{@link assertId}` 那把尺子上的 `{0,63}` 是另一回事（那是流 id 与文件名的交集）。
 *
 * **按 UTF-8 字节数，不按字符数**：这把尺子放开非 ASCII 正是它存在的理由，而 86 个汉字
 * 在 UTF-8 下就是 258 字节——按字符数它过得去，落到盘上 `mkdir` 抛 `ENAMETOOLONG`。
 * 而那一抛发生在**装配期**（见上），代价是这类用户一个后台服务都起不来，且错误里
 * 一个字都不会提到"名字太长"。
 */
export const MAX_USER_ID_BYTES = 255;

const byteLengthOf = (value: string): number => new TextEncoder().encode(value).length;

const hasControlChar = (value: string): boolean =>
  [...value].some((ch) => {
    const code = ch.codePointAt(0) ?? 0;
    return code < 0x20 || code === 0x7f;
  });

/**
 * {@link assertUserId} 的谓词形态。**给组合根用**——它们要在装配期决定"这个用户名
 * 存得下定时任务吗"，而那个判断**必须与存储层是同一把尺子**。
 *
 * ## 两把尺子不同步，代价是这块能力整个静默消失
 *
 * 存储层放开字符集之后（`userId` 只当路径段用），命令行那两处一度仍握着**任务标识**
 * 那把严尺子。于是一个中文用户名在命令行上：四件工具一件都不装、提示词标志跟着推成
 * 假——**而那两样是由构造保证同进同出的，所以它们一起消失**。模型因此不知道自己有
 * 这个能力，用户说"每天九点给我汇总"，它就在回答里答应下来，**沿途零告警、零日志**。
 *
 * 那正是这整块功能存在的理由本身：模型建不了定时任务。所以这个谓词只有一个职责
 * ——让"存得下吗"这个问题在全仓只有一个答案。
 */
export function isUsableAutomationUserId(value: unknown): value is string {
  try {
    /*
     * 走 `assertUserId` 本身而不是把判据抄一份出来——**这个谓词存在的全部意义就是
     * "存得下吗"在全仓只有一个答案**，再抄一份等于把它要解决的问题原样复制一遍。
     */
    assertUserId(value, (message) => new AutomationError('AUTOMATION_TASK_INVALID', message));
    return true;
  } catch {
    return false;
  }
}

export function assertUserId(id: unknown, fail: Fail): string {
  if (
    typeof id !== 'string' ||
    id.length === 0 ||
    id.trim() !== id ||
    id === '.' ||
    id === '..' ||
    UNSAFE_USER_ID.test(id) ||
    hasControlChar(id) ||
    byteLengthOf(id) > MAX_USER_ID_BYTES
  ) {
    throw fail(
      `用户名 ${JSON.stringify(id)} 不可用——它要当作一段目录名，` +
        '因此不能为空、不能带首尾空白，不能是 . 或 ..，不能包含 / \\ 或控制字符，' +
        /*
         * **这一句不自带句号，也不自带"接下来做什么"**：`Fail` 的几种外壳各自在
         * `reason` 后面接一个句号与一条下一步，这里再补一份的结果是屏幕上一个 `。。`
         * 和两条互相打架的指示。用户名这一档该配的外壳是 {@link invalidUserId}
         * ——`invalidTask` 说的是去改那条任务，而这里根本没有那条任务。
         */
        `长度也不能超过 ${MAX_USER_ID_BYTES} 字节（一个汉字按 3 字节计）`,
    );
  }
  return id;
}

export function assertId(id: unknown, fail: Fail): string {
  if (!isSafeAutomationId(id)) {
    throw fail(
      `任务标识 ${JSON.stringify(id)} 不可用——只允许字母、数字与 . _ -，且必须以字母或数字开头`,
    );
  }
  return id;
}

export function readStatus(value: unknown, fail: Fail): AutomationRunStatus {
  return readOneOf(value, 'status', AUTOMATION_RUN_STATUSES, fail);
}

export function parseRun(
  taskId: string,
  seq: number,
  value: unknown,
  defaultTimeZone: string,
): AutomationRunRecord {
  const fail = corruptRun(taskId, seq);
  if (!isRecord(value)) {
    throw fail('这条记录不是一个对象');
  }
  const at = value.at;
  if (typeof at !== 'number' || !Number.isFinite(at)) {
    throw fail('at 缺失或不是一个数字');
  }
  const detail = value.detail === undefined ? undefined : readText(value.detail, 'detail', fail);
  if (!isRecord(value.task)) {
    throw fail('这条记录里没有当时那份任务的快照');
  }
  return {
    taskId: assertId(value.taskId, fail),
    windowKey: readText(value.windowKey, 'windowKey', fail),
    at,
    status: readStatus(value.status, fail),
    ...(detail === undefined ? {} : { detail }),
    task: taskFrom(assertId(value.task.taskId ?? taskId, fail), value.task, {
      fail,
      defaultTimeZone,
    }),
  };
}
