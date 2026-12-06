import { executionFields } from '../../execution-config.js';
import { type AutomationControlBridge, type LoadAutomation } from './automation-types.js';
/**
 * 定时任务这一屏的**取数那一层**：`automation.list` + `automation.runs`。
 *
 * ## 一次读，两条方法
 *
 * 宿主那侧**没有**"把所有任务的运行记录一起给我"这条方法——`automation.runs` 按任务
 * 取。因此这一层先列任务、再逐条取记录并合并。代价是诚实的：**已经删掉的那些任务，
 * 它们的运行记录这一屏列不出来**——宿主那边仍取得到（`automation.runs` 不要求任务
 * 还在，审计不是配置的镜子），只是这一层没有别的办法知道该问哪些标识。要列全得先有
 * 一条跨任务的方法，那不在这一轮里。
 *
 * ## 指一条任务的那一格叫 `taskId`，不叫 `id`
 *
 * 宿主 `automation-rpc.ts` 上逐字写着这条：`AutomationRunRecord` 上它本来就叫这个名字，
 * 两边不一致会得到一条"指向你明明填了的字段"的参数错——而那种错最难查，因为发出去的
 * 那份 JSON 里确实有一个看起来对的键。
 *
 * ## 失败一律往上抛
 *
 * 与 `summon-commands.ts` 同一条纪律：`catch { return [] }` 会让一次故障与
 * 「这台机器上一条都没有」在屏幕上完全同形，而两者的下一步毫无关系。该怎么收场是
 * 调用方的事（`use-automation.ts` 把它落成快照里的 `error`），这一层只负责说实话。
 *
 * ## 认不出的一律降级成"说不上来"，不猜
 *
 * `scheduler.state` 认不出时给 `unknown` 而不是 `running`：宿主日后多一档，
 * 猜成"在跑"就是界面替宿主编了一句它没说过的话，而那句话恰好是本轮最不能编的那句。
 */
import type { SummonRef } from '@topos/core/protocol';
import type { CalendarCadence, Weekday } from '@topos/plugin-automation';

import type { AutomationTaskFields, AutomationTriggerFields } from '../model/automation-draft.js';
import {
  emptyAutomation,
  type AutomationApprovedMode,
  type AutomationCadence,
  type AutomationMissedRuns,
  type AutomationNextRun,
  type AutomationRunStatus,
  type AutomationRunView,
  type AutomationService,
  type AutomationServiceState,
  type AutomationTaskView,
  type AutomationTrigger,
} from '../model/automation-view.js';

export const AUTOMATION_LIST = 'automation.list';
export const AUTOMATION_RUNS = 'automation.runs';
export const AUTOMATION_READ = 'automation.read';
export const AUTOMATION_SAVE = 'automation.save';
export const AUTOMATION_DELETE = 'automation.delete';
export const AUTOMATION_RUN = 'automation.run';
/** 一屏最多摆这么多条运行记录。再多用户也看不过来，而 DOM 是要付钱的。 */
const RUN_LIMIT = 200;

const SERVICE_STATES: readonly AutomationServiceState[] = [
  'running',
  'stopped',
  'unhealthy',
  'unavailable',
];

const RUN_STATUSES: readonly AutomationRunStatus[] = ['claimed', 'succeeded', 'failed', 'skipped'];

const APPROVED_MODES: readonly AutomationApprovedMode[] = ['read-only', 'workspace-write'];

function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function stringOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function asService(value: unknown): AutomationService {
  const raw = recordOf(value);
  const state = raw.state;
  return {
    state: SERVICE_STATES.includes(state as AutomationServiceState)
      ? (state as AutomationServiceState)
      : 'unknown',
    detail: stringOf(raw.detail),
  };
}

/**
 * 一条触发形态。**认不出就整条任务不要**（回 `undefined`）：一条画不出"什么时候跑"
 * 的定时任务在屏幕上是一行没有意义的字，而它恰恰是用户来这一页要看的那一栏。
 */
function asTrigger(value: unknown): AutomationTrigger | undefined {
  const raw = recordOf(value);
  if (raw.kind === 'webhook') {
    return { kind: 'webhook' };
  }
  if (raw.kind === 'interval' && typeof raw.every === 'number') {
    return { kind: 'interval', every: raw.every, unit: raw.unit === 'hours' ? 'hours' : 'minutes' };
  }
  if (raw.kind === 'once' && typeof raw.atEpochMs === 'number') {
    return { kind: 'once', atEpochMs: raw.atEpochMs };
  }
  if (raw.kind !== 'calendar') {
    return undefined;
  }
  const cadence = asCadence(recordOf(raw.cadence));
  const at = recordOf(raw.at);
  // 时刻那两格与节律同一条规矩：读不出就别摆，**别摆成午夜**（见 `asCadence` 的注释）。
  if (cadence === undefined || typeof at.hour !== 'number' || typeof at.minute !== 'number') {
    return undefined;
  }
  return { kind: 'calendar', cadence, at: { hour: at.hour, minute: at.minute } };
}

/**
 * 节律那一格，**列表这一层的**版本。这一层只做一件事：**不发明值，也不判范围**。
 *
 * ## 从前这里在猜，而那是本文件最贵的一处
 *
 * 认不出的 `weekday` 退回 `0`、`dayOfMonth` 退回 `1`、认不出的 `unit` 退回 `daily`。
 * 三个退路都通向同一种坏形态：**屏幕上出现一个看着完全合法的答案**，而它是这一层
 * 编的。下游此后没有任何办法把"用户真的选了周日"与"这一格坏了"分开——`0` 是合法的
 * 星期几，`1` 是合法的日期，「每天」是合法的节律。用户会照着那句话安排自己的一周，
 * 而它没有一处会露馅。显示层刚补上的那句「星期无法识别」（`automation-view.ts` 的
 * `weeklyTextOf`）对这一类输入**永远够不着**，因为坏值在这里就已经被抹平了。
 *
 * ## 认不出时为什么是「整条不要」而不是「这一格缺席」
 *
 * 「缺席」是更好的形状——那一行还留在屏幕上，用户点得开、删得掉。但它要求
 * `AutomationCadence`（`automation-view.ts`）里有一个装得下"答不出来"的槽，而那个
 * 类型今天没有：`weekday` / `dayOfMonth` 都是必填的 `number`。在**这一层**伪造一个
 * 哨兵值（`-1`、`NaN`）去表达缺席，等于换个花样接着编，而且会把 `每月 NaN 日` 摆到
 * 用户脸上。因此这一轮取整条拒——它与本文件既有的两条同向：`asTrigger` 对认不出的
 * `kind` 整条不要，`asCadenceFields` 对写回那条路一个字都不交。**把这个类型放宽到
 * 装得下"这一格答不出来"是下一步**，那一步落地后这里应当改成缺席。
 *
 * ## 越界但确实是个数字的，原样往下传
 *
 * `weekday: 9` 不走上面那条。这一层判不了范围也不该判：显示层说得出"这一格认不出"、
 * 编辑页标得出那一格红，用户据此打得开、改得了。在这里把它拦成"没有这条任务"，
 * 那两条路就都没得走了——一条看不见的任务，用户既删不掉也修不了。
 */
function asCadence(cadence: Record<string, unknown>): AutomationCadence | undefined {
  if (cadence.unit === 'weekly') {
    return typeof cadence.weekday === 'number'
      ? { unit: 'weekly', weekday: cadence.weekday }
      : undefined;
  }
  if (cadence.unit === 'monthly') {
    return typeof cadence.dayOfMonth === 'number'
      ? { unit: 'monthly', dayOfMonth: cadence.dayOfMonth }
      : undefined;
  }
  return cadence.unit === 'daily' ? { unit: 'daily' } : undefined;
}

function asNextRun(value: unknown): AutomationNextRun {
  const raw = recordOf(value);
  if (raw.state === 'scheduled' && typeof raw.atEpochMs === 'number') {
    return { state: 'scheduled', atEpochMs: raw.atEpochMs };
  }
  if (raw.state === 'disabled' || raw.state === 'exhausted') {
    return { state: raw.state };
  }
  return { state: 'unknown' };
}

/**
 * 「应用未运行期间错过了几次」那一格。**认不出就整格不给**（`undefined`）。
 *
 * 这一格与本文件其余"认不出就猜一个"的地方**极性相反**，而那不是不一致：其余那些
 * 猜错了用户看得见（一个时刻画在屏幕上，他对得上号）；这一格猜出来的是一句
 * **他没有任何办法核实的好消息**——"一次都没错过"。因此宿主少给一格、给了个读不出
 * 的形状，一律退回"这一格答不出来"，而不是退回 0。
 *
 * `truncated` 缺席时按 `false` 收：它是"还有更早的没数进去"这个**额外**的坏消息，
 * 少了它只是少说一句，而把缺席当成 `true` 会凭空给每一条都戴上"至少"。
 */
function asMissedRuns(value: unknown): AutomationMissedRuns | undefined {
  const raw = recordOf(value);
  if (typeof raw.sinceEpochMs !== 'number' || typeof raw.count !== 'number' || raw.count < 0) {
    return undefined;
  }
  return {
    sinceEpochMs: raw.sinceEpochMs,
    count: raw.count,
    truncated: raw.truncated === true,
    ...(typeof raw.latestEpochMs === 'number' ? { latestEpochMs: raw.latestEpochMs } : {}),
  };
}

export function asAutomationTasks(value: unknown): readonly AutomationTaskView[] {
  const rows = Array.isArray(value) ? value : [];
  const listed: AutomationTaskView[] = [];
  for (const row of rows) {
    const one = asTaskRow(row);
    if (one !== undefined) {
      listed.push(one);
    }
  }
  return listed;
}

function asTaskRow(row: unknown): AutomationTaskView | undefined {
  const raw = recordOf(row);
  const task = recordOf(raw.task);
  const taskId = stringOf(task.taskId);
  const trigger = asTrigger(task.trigger);
  if (taskId === '' || trigger === undefined) {
    return undefined;
  }
  const workspaceId = stringOf(task.workspaceId);
  // **这一格挂在行上，不挂在任务文档上**：它是宿主推导出来的，不是盘上那份 JSON 的一部分。
  const missedRuns = asMissedRuns(raw.missedRuns);
  return {
    taskId,
    ...taskSummaryFields(task),
    ...(typeof task.prompt === 'string' ? { prompt: task.prompt } : {}),
    name: stringOf(task.name) === '' ? taskId : stringOf(task.name),
    // **缺 `enabled` 视为未启用**，与宿主解析层同一个极性：缺省启用意味着一份没写完的
    // 文档会自己在无人值守时跑起来。
    enabled: task.enabled === true,
    timeZone: stringOf(task.timeZone),
    trigger,
    nextRun: asNextRun(raw.nextRun),
    approvedMode: APPROVED_MODES.includes(task.approvedMode as AutomationApprovedMode)
      ? (task.approvedMode as AutomationApprovedMode)
      : 'read-only',
    // 只认 `true`：缺这一格或认不出时都是关，与解析层同一个极性。
    networkRead: task.networkRead === true,
    ...(workspaceId === '' ? {} : { workspaceId }),
    ...(missedRuns === undefined ? {} : { missedRuns }),
  };
}

function taskSummaryFields(
  task: Record<string, unknown>,
): Pick<AutomationTaskView, 'modelProfileId' | 'executionKind' | 'bindingKind'> {
  const modelProfileId = stringOf(task.modelProfileId);
  const execution = recordOf(task.execution);
  const binding = recordOf(task.binding);
  const bindingKind = binding.kind;
  return {
    ...(modelProfileId ? { modelProfileId } : {}),
    ...(execution.kind === 'script' ? { executionKind: 'script' as const } : {}),
    ...(bindingKind === 'new' || bindingKind === 'persistent' || bindingKind === 'existing'
      ? { bindingKind }
      : {}),
  };
}

export function asAutomationRuns(value: unknown): readonly AutomationRunView[] {
  const rows = Array.isArray(value) ? value : [];
  const listed: AutomationRunView[] = [];
  for (const row of rows) {
    const raw = recordOf(row);
    const taskId = stringOf(raw.taskId);
    const status = raw.status;
    if (taskId === '' || !RUN_STATUSES.includes(status as AutomationRunStatus)) {
      continue;
    }
    const detail = stringOf(raw.detail);
    const target = recordOf(raw.target);
    const workspaceId = stringOf(target.workspaceId);
    const sessionId = stringOf(target.sessionId);
    listed.push({
      taskId,
      ...(workspaceId && sessionId ? { target: { workspaceId, sessionId } } : {}),
      taskName:
        stringOf(recordOf(raw.task).name) === '' ? taskId : stringOf(recordOf(raw.task).name),
      windowKey: stringOf(raw.windowKey),
      at: typeof raw.at === 'number' ? raw.at : 0,
      status: status as AutomationRunStatus,
      ...(detail === '' ? {} : { detail }),
    });
  }
  return listed;
}

/**
 * 取一整屏：任务、它们的运行记录、以及**后台服务在不在**。
 *
 * 后台服务那一档取自 `automation.list` 的回执——宿主每一条 `automation.*` 都带着它，
 * 因此这里不必再多问一次。
 */
export const loadAutomation: LoadAutomation = async (bridge) => {
  const listed = recordOf(await bridge.call(AUTOMATION_LIST, {}));
  const tasks = asAutomationTasks(listed.tasks);
  const perTask = await Promise.all(
    tasks.map(async (task) =>
      asAutomationRuns(recordOf(await bridge.call(AUTOMATION_RUNS, { taskId: task.taskId })).runs),
    ),
  );
  const newestByRun = new Map<string, AutomationRunView>();
  for (const run of perTask.flat()) {
    const key = JSON.stringify([run.taskId, run.windowKey]);
    newestByRun.set(key, run);
  }
  return {
    ...emptyAutomation(),
    service: asService(listed.scheduler),
    tasks,
    // 新的排最前面：一屏只摆得下前几条，而用户来这一页问的是"最近这几次跑成了吗"。
    runs: [...newestByRun.values()].sort((left, right) => right.at - left.at).slice(0, RUN_LIMIT),
  };
};

/**
 * 一条任务的标识长什么样。**与宿主 `store.ts` 的 `assertId` 是同一条**（那一侧是
 * 唯一真相；这里再写一遍是因为界面依赖不到宿主包）。
 *
 * 它同时是盘上那个文件名，因此不合法的后果不是"少了一格"，是整条存不进去——而
 * 用户看到的错会指着一个他从没填过、界面上也不存在的字段。
 */
export const AUTOMATION_TASK_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** 随机那一截取几位十六进制。四位（16 位熵）够挡住同一毫秒里的连点与多开窗口。 */
const TASK_ID_ENTROPY_BYTES = 2;

function randomTaskSuffix(): string {
  const source = globalThis.crypto;
  if (typeof source?.getRandomValues !== 'function') {
    // 拿不到密码学随机源时退回 `Math.random`：这里要的是**不撞**，不是不可预测。
    return Math.floor(Math.random() * 0x1_0000)
      .toString(16)
      .padStart(TASK_ID_ENTROPY_BYTES * 2, '0');
  }
  return [...source.getRandomValues(new Uint8Array(TASK_ID_ENTROPY_BYTES))]
    .map((one) => one.toString(16).padStart(2, '0'))
    .join('');
}

/** `2026-08-23T03:30:00.000Z` → `20260823T033000`。UTC，因此换台机器不会换个形状。 */
function compactStamp(epochMs: number): string {
  return new Date(epochMs)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d+Z$/, '');
}

/**
 * 新建一条时**现造**一个标识，形如 `task-20260823T033000-4f2a`。
 *
 * ## 为什么不从名称派生
 *
 * 名称是用户写的，几乎总是中文，而标识只许 `[A-Za-z0-9._-]`——**派生不出来**。
 * 音译是一次有损的猜测（同一个名字两种拼法），且两条同名任务会派生出同一个标识，
 * 而标识就是文件名、`writeTask` 又是无条件覆盖：撞一次就是静默地毁掉另一条任务，
 * 盘上、界面上、日志里都不会有一个字。
 *
 * ## 为什么是"时间戳 + 随机尾巴"
 *
 * - **时间戳在前**：任务目录是给人看的（一份 JSON 一条任务），按文件名排序即按创建
 *   顺序排序；出事时人打开那个目录就知道哪一份是刚建的。
 * - **随机尾巴**：同一毫秒里建两条（两个窗口、或一次连点）不许撞，而时间戳挡不住。
 * - **首字符是字母**：正则的第一格不收 `.` 与 `-`，前缀写死成 `task-` 就永远过得了。
 * - **长度 25**，离 64 的上限远得很，接不到边界情形。
 *
 * **它不是给用户读的名字。** 用户读的是他自己填的名称；这一串只是文件名。
 */
export function newAutomationTaskId(
  nowEpochMs: number = Date.now(),
  entropy: () => string = randomTaskSuffix,
): string {
  return `task-${compactStamp(nowEpochMs)}-${entropy()}`;
}

function asSummonRef(value: unknown): SummonRef | undefined {
  const raw = recordOf(value);
  const id = stringOf(raw.id);
  const provider = stringOf(raw.provider);
  if (id === '' || provider === '') {
    return undefined;
  }
  return { provider, id };
}

/**
 * 一条触发形态，**编辑要的那一份**。
 *
 * 与上面那个 `asTrigger` 不是同一个函数，也不许合并。**两者都不猜**——那条差别在
 * 上一轮已经抹掉了（`asCadence` 的注释里记着它从前猜什么、为什么不能猜）。剩下的
 * 差别是**范围归谁判**：列表那一份把越界值原样交给下游（显示层说得出"认不出"，
 * 编辑页标得出红），这一份要**写回用户的文档**，越界值再往下走就是把 `weekday: 9`
 * 落进一个只装得下 0…6 的字段，因此它自己就得判，且判不过就整条不要。
 *
 * `anchorEpochMs` 在这里是**必读的**：`AutomationTriggerFields` 上它是必填项，读不出
 * 来就说明这不是一条我们认得的间隔触发。
 *
 * > **它读回来之后会被重新算一次，而那是对的。** `automation-time.ts` 的
 * > `nextAnchorEpochMs` 把锚点吸附到"周期的整数倍"那张 UTC 网格上，因此同一个周期下
 * > 重存出来的锚点虽然数值变了，**窗口序列（`anchor + k × 周期`）仍是同一批时刻**，
 * > 幂等键也就没变。那条裁决的完整论证在那个文件上，别在这里另立一套。
 */
function asTriggerFields(value: unknown): AutomationTriggerFields | undefined {
  const raw = recordOf(value);
  if (raw.kind === 'webhook') {
    return { kind: 'webhook' };
  }
  if (raw.kind === 'interval') {
    return typeof raw.every === 'number' && typeof raw.anchorEpochMs === 'number'
      ? {
          kind: 'interval',
          every: raw.every,
          unit: raw.unit === 'hours' ? 'hours' : 'minutes',
          anchorEpochMs: raw.anchorEpochMs,
        }
      : undefined;
  }
  if (raw.kind === 'once') {
    return typeof raw.atEpochMs === 'number'
      ? { kind: 'once', atEpochMs: raw.atEpochMs }
      : undefined;
  }
  if (raw.kind !== 'calendar') {
    return undefined;
  }
  const at = recordOf(raw.at);
  const cadence = asCadenceFields(recordOf(raw.cadence));
  return cadence !== undefined && typeof at.hour === 'number' && typeof at.minute === 'number'
    ? { kind: 'calendar', cadence, at: { hour: at.hour, minute: at.minute } }
    : undefined;
}

/**
 * 节律那一格的**严格**版本，只给要写回文档的那条路用。
 *
 * 与列表那一层的 `asCadence` 是两个函数，而且必须是两个：**这一层还要判范围**。
 * 一周里的那一天在任务文档上是 0…6 的闭集（`Weekday`），一份手工改坏的文档里写着
 * `9` 时，列表那一层把它原样交给下游是对的（屏幕上会明说"这一格认不出"），而这一层
 * 若照收，落回文件的就是一个类型上根本不存在的值；退回 0 更坏——那是把"周日"这个
 * 用户从没选过的答案静默写回他的文件。所以这一层认不出、超范围，都是一个字都不交。
 */
function asCadenceFields(cadence: Record<string, unknown>): CalendarCadence | undefined {
  if (cadence.unit === 'weekly') {
    const weekday = WEEKDAYS.find((one) => one === cadence.weekday);
    return weekday === undefined ? undefined : { unit: 'weekly', weekday };
  }
  if (cadence.unit === 'monthly') {
    const day = cadence.dayOfMonth;
    return typeof day === 'number' && Number.isInteger(day) && day >= 1 && day <= 31
      ? { unit: 'monthly', dayOfMonth: day }
      : undefined;
  }
  return cadence.unit === 'daily' ? { unit: 'daily' } : undefined;
}

const WEEKDAYS: readonly Weekday[] = [0, 1, 2, 3, 4, 5, 6];

function asEffectiveRange(value: unknown): AutomationTaskFields['effectiveRange'] {
  const raw = recordOf(value);
  const dateOr = (one: unknown): string | null => (typeof one === 'string' ? one : null);
  // 整格缺席即两端都不设限——那正是"没有生效区间"的含义，不是一次猜测。
  return { fromDate: dateOr(raw.fromDate), untilDate: dateOr(raw.untilDate) };
}

/**
 * 盘上那一份任务文档 → 编辑得动的载荷。**认不出就一个字都不交**（`null`）。
 *
 * ## 这一层比列表那一层严得多，而且必须严
 *
 * `asTaskRow` 对认不出的东西是宽的（权限档退回 `read-only`、缺 `enabled` 视为停用），
 * 因为它只负责把一行字画到屏幕上，猜错了用户看得见。**这一份要被写回文档**：
 * 一次"宽容"就是把用户文件里的那一格悄悄改掉，而他从头到尾没碰过那一格。
 *
 * 因此凡是拿不准的一律整条拒收，让调用方摆出一条"这条打不开"的失败——那是用户
 * 修得动的处境，而一份被悄悄改写的文档不是。
 */
export function asAutomationTaskFields(value: unknown): AutomationTaskFields | null {
  const raw = recordOf(value);
  const trigger = asTriggerFields(raw.trigger);
  const mode = APPROVED_MODES.find((one) => one === raw.approvedMode);
  // 宽限窗的缺省归宿主（`store.ts` 的 300），界面再写一份就是第二个真相源。
  if (trigger === undefined || mode === undefined || typeof raw.graceSeconds !== 'number') {
    return null;
  }
  let execution;
  try {
    execution = executionFields(raw);
  } catch {
    return null;
  }
  const workspaceId = stringOf(raw.workspaceId);
  const modelProfileId = stringOf(raw.modelProfileId);
  const summon = asSummonRef(raw.summon);
  return {
    ...execution,
    name: stringOf(raw.name),
    enabled: raw.enabled === true,
    // 没选的那几格**不带这个键**：空串在宿主那边是"点名了一个不存在的东西"。
    ...(workspaceId === '' ? {} : { workspaceId }),
    prompt: stringOf(raw.prompt),
    approvedMode: mode,
    // 缺这一格即关，与解析层 `readNetworkRead` 同一个极性。
    networkRead: raw.networkRead === true,
    timeZone: stringOf(raw.timeZone),
    graceSeconds: raw.graceSeconds,
    effectiveRange: asEffectiveRange(raw.effectiveRange),
    trigger,
    ...(modelProfileId === '' ? {} : { modelProfileId }),
    ...(stringOf(raw.deliveryTarget) === ''
      ? {}
      : { deliveryTarget: stringOf(raw.deliveryTarget) }),
    ...(summon === undefined ? {} : { summon }),
  };
}

/**
 * 回执里那一份任务文档。**套两层**（`result.task.task`）：外层是
 * `AutomationTaskRow = { task, nextRun }`，`automation.read` 与 `automation.save`
 * 都是这个形状。少剥一层拿到的是那个信封，`name` 与 `trigger` 一格都读不出来。
 */
function taskOfReceipt(result: unknown): AutomationTaskFields | null {
  return asAutomationTaskFields(recordOf(recordOf(result).task).task);
}

/**
 * 打开一条已有的任务。**必须走这条，不许拿列表那一份将就**：`AutomationTaskView`
 * 丢掉了 `prompt` / `graceSeconds` / `effectiveRange` / `anchorEpochMs`，喂不出一份
 * 编辑得动的草稿——它喂得出的是一份会静默改写用户文档的草稿。
 *
 * 读不出来时**抛**，不交一份空草稿出去：后者会在下一次保存时把盘上那份覆盖掉。
 */
export async function readAutomationTask(
  bridge: AutomationControlBridge,
  taskId: string,
): Promise<AutomationTaskFields> {
  const fields = taskOfReceipt(await bridge.call(AUTOMATION_READ, { taskId }));
  if (fields === null) {
    /*
     * **第三段要指得到东西。** 这句话从前以「或修正该任务的配置文件」收尾，而它没说
     * 那份文件在哪——一条指向不明的指路等于没有指路（`control/rules/user-facing-copy.md`）。
     *
     * 界面这一侧说得出的是**相对位置**，不是绝对路径：数据根由宿主决定（可以被
     * `AGENT_HOME` 改掉），界面猜一个绝对路径就是编造。相对位置是任务文档的落点
     * （宿主 `automation/types.ts` 的 `automationTaskKey`：`users/<用户>/automation/tasks/<标识>.json`），
     * 它不随那个根变。**能走到这一步的人本来就在文件系统里**——这份文档正是被外部
     * 改过才读不出来的，所以这一段对他是真的可执行。
     */
    throw new Error(
      `定时任务「${taskId}」的配置无法读取，其中有这个版本认不出来的内容。` +
        '它可能被外部修改过。请在「定时任务」列表中删除后重新创建；' +
        `若要直接修正，这条任务的配置文件位于应用数据目录下的 automation/tasks/${taskId}.json。`,
    );
  }
  return fields;
}

/**
 * 新建或整条替换。**标识由这一层拼进去**——编辑页的载荷里没有它（文件名就是标识），
 * 漏了的话宿主 `assertId` 会拒收，而那条错指向的字段在界面上根本不存在。
 *
 * 交回来的是**落盘后那一份**（补齐了缺省、把时区落回了盘上），调用方拿它刷新表单。
 * 回执读不出来时交回 `null` = 不刷新：保存本身是成功了的，把它说成失败更糟。
 */
export async function saveAutomationTask(
  bridge: AutomationControlBridge,
  taskId: string,
  fields: AutomationTaskFields,
): Promise<AutomationTaskFields | null> {
  return taskOfReceipt(await bridge.call(AUTOMATION_SAVE, { task: { taskId, ...fields } }));
}

/**
 * 删掉一条。**回执里的 `deleted` 不看**：删一条本来就不存在的在宿主那侧不是错
 * （两个窗口同时点删除时，后一个不该看到一条红色的失败），而这一层再判一次的话，
 * 屏幕上就会出现一条只有实现者看得懂的失败。
 */
export async function deleteAutomationTask(
  bridge: AutomationControlBridge,
  taskId: string,
): Promise<void> {
  await bridge.call(AUTOMATION_DELETE, { taskId });
}

export async function runAutomationTask(
  bridge: AutomationControlBridge,
  taskId: string,
): Promise<string> {
  const receipt = recordOf(await bridge.call(AUTOMATION_RUN, { taskId }));
  const windowKey = stringOf(receipt.windowKey);
  if (windowKey === '') {
    throw new Error('后台服务未返回本次运行标识，请刷新运行记录。');
  }
  return windowKey;
}
