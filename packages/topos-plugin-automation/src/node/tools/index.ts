/**
 * **模型手里的四件工具**：`automation_create` / `automation_list` /
 * `automation_update` / `automation_delete`。
 *
 * ## 这一节要解决的问题
 *
 * 模型此前**建不了定时任务，不是"不知道怎么建"，是够不着**：全仓提示词零处提到它，
 * 唯一的入口是桌面端那张表单。于是用户说"每天早上给我昨天的进展汇总"，模型只能在
 * 回答里答应下来——而这次会话结束之后它不再存在，没有任何东西会记得那个约定。
 *
 * ## 三条裁决，各自对着一个具体的坏结果
 *
 * 1. **`workspaceId` 必填**（`design.md` §5.4）。它在任务文档里是可选的，落盘层不拦；
 *    拦它的是执行层。不必填的话，模型建得出一条"存得进去、每个 tick 都在离用户最远
 *    那一层抛错"的任务——那正是本设计自称要守的失败模式的字面复现，而且那句错误的
 *    第三段指向桌面界面，命令行用户永远打不开。
 * 2. **`taskId` 重名即失败**（§5.6）。文件名就是标识；覆盖掉的是用户可能还在用的一条
 *    任务，而没有任何一处会说。
 * 3. **算不出下一次触发就不落盘**。写入排在 `evaluateSchedule` 之后，于是"模型存得
 *    进去的一定跑得起来"在这条路上是**结构性成立**的，不靠两处上下界碰巧一致。
 *
 * ## 存储从哪来：`automationStoreFor`，不自己造
 *
 * 那个函数按「数据根 + 用户」缓存，而缓存不是为了省开销——`claimRun` 的进程内串行队列
 * 必须只有一条（`../store.ts` 文件头第二条）。工具这一侧另造一个 store，就把"同一个
 * 窗口只认领得到一次"破了。
 */
import type { Tool, ToolErrorCode, ToolExtension, ToolResult } from '@topos/core';
import { readSystemConfig } from '@topos/core';
import { daemonHeartbeatPath, readHealth } from '@topos/core/health';
import { stringField, toolFailure } from '@topos/core/extension';

import { AutomationError, isAutomationError, type AutomationErrorCode } from '../../errors.js';
import { evaluateSchedule } from '../../schedule.js';
import { assertId, isUsableAutomationUserId, type Fail } from '../../task-doc.js';
import type { AutomationTask } from '../../types.js';
import { automationStoreFor, automationTimeZone, resolveSchedulerStatus } from '../wiring.js';
import type { AutomationSchedulerProbe } from '../wiring.js';
import type { AutomationStore, AutomationTaskFailure, AutomationTaskScan } from '../store.js';
import { AutomationMutationConflictError } from '../task-mutation-coordinator.js';
import { automationSchedulerStatusOf } from '../health.js';
import { isAutomationProcessAlive } from '../process-alive.js';

import { taskFromToolInput } from './input.js';
import { schedulerLinesOf, taskLinesOf, taskReceiptOf } from './receipt.js';
import {
  AUTOMATION_CREATE_SCHEMA,
  AUTOMATION_DELETE_SCHEMA,
  AUTOMATION_LIST_PAGE_SIZE,
  AUTOMATION_LIST_SCHEMA,
  AUTOMATION_UPDATE_SCHEMA,
} from './schema.js';

/**
 * 四件工具的名字与**顺序**。装配点、提示词节与用例都按这张表说话；
 * 散在各处的字面量必然分叉，而分叉的现象是提示词教模型去调一个不存在的工具。
 */
export const AUTOMATION_TOOL_NAMES = [
  'automation_create',
  'automation_list',
  'automation_update',
  'automation_delete',
] as const;

/**
 * 候选清单里的一个工作区。**名称与标识都要**：名称给模型转述给用户（用户在界面上看到
 * 的是名称），标识填进 `workspaceId`。只给标识的话，模型会拿着内部标识去问用户
 * "要 ws-1 还是 ws-2"。
 */
export interface AutomationWorkspaceCandidate {
  readonly id: string;
  /** 给人看的名字。本次运行所在的那一个只知道标识，这一格可以缺席。 */
  readonly name?: string | undefined;
}

export interface AutomationToolsOptions {
  /** 任务的落点。**由组合根造好传进来**（`automationStoreFor`），本模块不具体化接缝。 */
  readonly store: AutomationStore;
  /** 本次运行所在的工作区。它排在候选清单的第一位。 */
  readonly workspaceId?: string | undefined;
  /**
   * 这台机器上登记过的工作区。**缺席不等于"一个都没有"**：调用方没接这条线时，
   * 这一格答不出来，回执里就不许出现一份看着完整的候选清单（见 {@link WorkspaceChoices}）。
   */
  readonly knownWorkspaces?: (() => Promise<readonly AutomationWorkspaceCandidate[]>) | undefined;
  /** 问一次后台服务。**缺席是正常形态**，那时 `resolveSchedulerStatus` 给出明确的降级。 */
  readonly scheduler?: AutomationSchedulerProbe | undefined;
  /** 墙钟。注入是为了让相位锚点与"下一次什么时候跑"可测。 */
  readonly now?: (() => number) | undefined;
  /** 文档没写 `timeZone` 时补哪一个。缺省即本机时区（`automationTimeZone`）。 */
  readonly defaultTimeZone?: string | undefined;
}

/**
 * 本包那三档错 → 一次工具失败。**闭集在这里兑现，判不准就不写码。**
 *
 * 键是 `AutomationErrorCode` 而不是 `string`，且下面**没有 `?? fallback` 兜底**——
 * 两样是同一条裁决的两半。开放键 + 兜底的形态下，往 `AUTOMATION_ERROR_CODES` 加第四档
 * 不会让任何一处红：新码安静退回调用点的缺省，于是一条"盘上那份文档坏了"会以
 * 「请修正参数后重试」的面目到达模型，而它手里的参数一个字都没错。
 */
const AUTOMATION_ERROR_TO_TOOL: Readonly<Record<AutomationErrorCode, ToolErrorCode>> = {
  AUTOMATION_TASK_CORRUPT: 'read-failed',
  AUTOMATION_TASK_INVALID: 'invalid-input',
  AUTOMATION_RUN_CORRUPT: 'read-failed',
};

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * 落盘那一下失败时套上的壳。**只在本文件内部流转。**
 *
 * 写不动盘与「参数不对」是两回事，而 `failureOf` 的 `fallback` 只有一个值：建与改这两条
 * 路上它是 `invalid-input`，于是一次磁盘满、一次权限不足、一次只读文件系统，模型统统读到
 * 「请修正参数后重试」——它会去改自己本来就没写错的那一格，改完再写一遍，再失败一遍。
 * 套上这层壳，那一档才翻得成 `write-failed`：那条错说的是"这台机器现在写不进去"，
 * 而模型对此唯一正确的下一步是把它转告用户。
 */
class TaskWriteFailure extends Error {
  constructor(what: string, cause: unknown) {
    super(
      `定时任务${what}：${messageOf(cause)}。` +
        '这不是参数的问题，重试同样的参数不会有帮助——请把这一条告诉用户，' +
        '让他检查磁盘空间与该目录的写入权限。',
      { cause },
    );
    this.name = 'TaskWriteFailure';
  }
}

/**
 * 落盘。**`AutomationError` 原样上抛**——它自己说得出是哪一格不合法，套壳会把那句话
 * 换成一句关于磁盘的错误断言；其余一律归到写盘失败那一档。
 */
async function createTaskOf(
  store: AutomationStore,
  task: AutomationTask,
): Promise<AutomationTask | null> {
  try {
    return await store.createTask(task);
  } catch (error) {
    throw isAutomationError(error) || error instanceof AutomationMutationConflictError
      ? error
      : new TaskWriteFailure('没有写入成功', error);
  }
}

async function updateTaskOf(
  store: AutomationStore,
  taskId: string,
  update: (task: AutomationTask) => AutomationTask,
): Promise<AutomationTask | null> {
  try {
    return await store.updateTask(taskId, update);
  } catch (error) {
    throw isAutomationError(error) || error instanceof AutomationMutationConflictError
      ? error
      : new TaskWriteFailure('没有写入成功', error);
  }
}

/**
 * 删盘。**删也是一次写**，因此走同一档。
 *
 * 漏了这一处的后果与建、改那两条一字不差：一次 EACCES / EROFS 的 unlink 失败落到
 * `failureOf` 的缺省上，模型读到「请修正参数后重试」——而它递进来的那个标识没有任何
 * 问题，改多少遍都还是删不掉。
 */
async function deleteTaskOf(store: AutomationStore, taskId: string): Promise<boolean> {
  try {
    return await store.deleteTask(taskId);
  } catch (error) {
    throw isAutomationError(error) || error instanceof AutomationMutationConflictError
      ? error
      : new TaskWriteFailure('没有删除成功', error);
  }
}

/**
 * 任何一次失败翻成一条工具结果。**不抛**：抛出去只会被循环裹成一句泛化的「工具失败」，
 * 把模型唯一能据以纠错的信息扔掉。
 *
 * 剩下那一档才走 `fallback`：调用点知道自己刚才在干什么（读盘 / 拿一份参数去算窗口），
 * 而这里不知道。
 */
function failureOf(error: unknown, fallback: ToolErrorCode): ToolResult {
  if (isAutomationError(error)) {
    return toolFailure(AUTOMATION_ERROR_TO_TOOL[error.code], error.message);
  }
  if (error instanceof TaskWriteFailure) {
    return toolFailure('write-failed', error.message);
  }
  if (error instanceof AutomationMutationConflictError) {
    return toolFailure('write-failed', error.message);
  }
  return toolFailure(fallback, `定时任务操作失败：${messageOf(error)}`);
}

/** 建 / 改各自的那条错。**消息里带上标识**，模型才知道是哪一条出的问题。 */
function failFor(action: string, taskId: string): Fail {
  return (reason) =>
    new AutomationError(
      'AUTOMATION_TASK_INVALID',
      `${action}定时任务「${taskId}」失败：${reason}。请修正参数后重试。`,
    );
}

/**
 * 下一次触发的绝对时刻；此后不会再有时是 `null`。
 *
 * **它在落盘之前被调一次**，那是本文件第三条裁决的落点：算不出来就抛，于是什么都
 * 没写进盘里，而模型收到的是一条说得出哪一格不对的失败。
 */
function nextEpochMsOf(task: AutomationTask, nowEpochMs: number): number | null {
  const decision = evaluateSchedule(
    task,
    { lastEvaluatedEpochMs: null },
    { epochMs: nowEpochMs, timeZone: task.timeZone },
  );
  return decision.next?.startEpochMs ?? null;
}

/**
 * 建这条任务时**能说得出的工作区**。
 *
 * 两格分开，因为它们回答的是两个不同的问题——而把它们并成一个 `string[]` 正是这一格
 * 从前的错法：读登记失败被 `catch` 成空数组之后，下面那句话只剩长度可分岔，于是一次
 * IO 失败被讲成一句**关于用户这台机器的肯定断言**（"还没有登记任何工作区"）。
 * 这与本能力块反复守的「缺席 ≠ 零」是同一个错，只是换了个对象。
 */
interface WorkspaceChoices {
  /** 本次运行所在的那一个。产线上由 `WorkspaceScope` 给，必有值。 */
  readonly current?: string | undefined;
  /**
   * 这台机器上登记过的那些。**答不出来时整格缺席**，那有两种来路：读登记失败，
   * 以及调用方压根没接这条线（`knownWorkspaces` 缺席）。
   *
   * `[]` 是一个事实（确实一个都没登记），另外两种都不是事实：一个是失败，一个是
   * "没人问过"。三者长得一样，但下一步截然不同——前者该请用户去建一个，后两者该
   * 请用户报出标识。**"没人接线"照样不许拿来断言用户的机器上有什么。**
   */
  readonly listed?: readonly AutomationWorkspaceCandidate[] | undefined;
}

/**
 * 可选的工作区。
 *
 * **列不出来不许把闸放掉**：读登记失败只让候选那半句缺席，`workspaceId` 仍然必填。
 * 反过来（列不出就放行）会让一台配置读不动的机器上建出一批必然失败的任务。
 */
async function workspaceChoicesOf(options: AutomationToolsOptions): Promise<WorkspaceChoices> {
  const current = options.workspaceId === undefined ? {} : { current: options.workspaceId };
  if (options.knownWorkspaces === undefined) {
    return current;
  }
  try {
    return { ...current, listed: await options.knownWorkspaces() };
  } catch {
    return current;
  }
}

const MISSING_WORKSPACE_WHY = '必须给出 workspaceId。';

/** 读不到登记时那半句。**只说得出本次这一个，就不许把它写成一份清单。** */
function unlistedTextOf(current: string | undefined): string {
  const known =
    current === undefined ? '' : `目前只知道本次运行在「${current}」里，它未必是用户要的那一个。`;
  return `当前读不到已登记的工作区清单。${known}请向用户确认要用哪一个工作区，再重试。`;
}

/** 一个候选在清单里的写法：「名称（id）」；没有名称的只写 id。 */
function candidateTextOf(candidate: AutomationWorkspaceCandidate): string {
  return candidate.name === undefined || candidate.name.trim() === ''
    ? candidate.id
    : `${candidate.name}（${candidate.id}）`;
}

/** 候选去重**按 id**：本次这一个与登记里的同一条只列一次，列的是带名称的那一份。 */
function candidatesOf(choices: WorkspaceChoices): readonly AutomationWorkspaceCandidate[] {
  const byId = new Map<string, AutomationWorkspaceCandidate>();
  for (const one of choices.listed ?? []) {
    byId.set(one.id, one);
  }
  if (choices.current !== undefined && !byId.has(choices.current)) {
    byId.set(choices.current, { id: choices.current });
  }
  const current = choices.current === undefined ? undefined : byId.get(choices.current);
  const rest = [...byId.values()].filter((one) => one.id !== choices.current);
  return current === undefined ? rest : [current, ...rest];
}

function missingWorkspaceTextOf(choices: WorkspaceChoices): string {
  if (choices.listed === undefined) {
    return `${MISSING_WORKSPACE_WHY}${unlistedTextOf(choices.current)}`;
  }
  const all = candidatesOf(choices);
  const next =
    all.length === 0
      ? '当前还没有登记任何工作区，请用户先建立或指定一个，再重试。'
      : `可选的工作区：${all.map(candidateTextOf).join('、')}。` +
        '对用户说名称，参数里填括号中的 id；不确定用哪一个就先问用户，不要自己挑。';
  return `${MISSING_WORKSPACE_WHY}${next}`;
}

function duplicateTextOf(taskId: string): string {
  return (
    `已有标识为「${taskId}」的定时任务，本次未创建。` +
    '换一个标识，或用 automation_update 修改那一条。'
  );
}

/** 「已有的是哪些」。**读不回来的那几份不算"没有"**，它们由 {@link failureLinesOf} 单独交代。 */
function knownTextOf(scan: AutomationTaskScan): string {
  if (scan.tasks.length > 0) {
    return `已有的是：${scan.tasks.map((one) => one.taskId).join('、')}。`;
  }
  return scan.failures.length === 0
    ? '当前一条定时任务都没有，请先用 automation_create 建一条。'
    : '当前没有任何读得回来的定时任务。';
}

/**
 * 「没有这一条」那句话。**收整个 scan，不只收读得回来的那半边。**
 *
 * 只列 `tasks` 的话，一份读不回来的任务在这条错里彻底消失，而模型据此认定那个标识
 * 从来不存在。改的那条路上它会转去 `automation_create` 建一条同名的——**那一次建不成**
 * （`readTask` 对着坏文档抛 CORRUPT，被翻成一次 `read-failed`，覆盖不了任何东西），
 * 但用户为此多绕一轮，且收到的是两句互相矛盾的话：上一条说"没有这个标识"，下一条说
 * "这份文档读不回来"。删的那条路上更直接：**一份读不回来的文档，用户唯一的处置办法
 * 就是删掉它**（`deleteTask` 物理删、不经解析，只要文件名本身是个合法标识就删得掉；
 * 不是的那一份删不动，记在 tasks.md 的「已知口子」里），而这句话正是他问"到底有哪些"
 * 时得到的答案。判据与 {@link failureLinesOf} 是同一条，不该在这里给出相反的答案。
 */
function notFoundTextOf(taskId: string, scan: AutomationTaskScan): string {
  return [
    `没有标识为「${taskId}」的定时任务。${knownTextOf(scan)}`,
    ...failureLinesOf(scan.failures),
  ].join('\n');
}

/**
 * 明细最多列几份。**份数永远全报，被截掉的只是明细。**
 *
 * ## 为什么这一处也要有上界
 *
 * 与任务清单那一处（`AUTOMATION_LIST_PAGE_SIZE`）是同一条理由，只是它更容易被漏掉：
 * 一份坏文档只占一行，看着不起眼——而**坏文档的份数与任务条数是同一个量级**，一次
 * 写坏整个任务目录（同步冲突、一次手滑的批量替换、盘上半截写入）会让这里一次吐出
 * 上百行。它们又恰好排在回执**末尾那一样**（后台服务此刻的状态）之前，于是把预算
 * 吃光的同时，还把"这条任务到底会不会被执行"唯一的出处挤到模型读不到的地方。
 *
 * ## 十份不是随手取的数
 *
 * 逐份列出来只为两件事：**照得着修**（每一行带着文件位置）与**认得出是哪一类**
 * （是个别文件坏了，还是整个目录读不动）。十份足够回答这两个问题，再多只是同一句
 * 话的复述——而"一共多少份"那个数在任何情况下都照实报。
 */
export const AUTOMATION_FAILURE_DETAIL_LIMIT = 10;

/**
 * 读不回来的那几份如实报出来——从清单上消失才是最坏的那种。
 *
 * **截断了就必须说出口**，判据与 {@link listHeadlineOf} 一字不差：不说的话，模型会
 * 把列出来的这几份当成全部，转告用户"有 10 份坏了"，而盘上是一百份——用户照着这个
 * 数去修，修完以为干净了。
 */
function failureLinesOf(failures: readonly AutomationTaskFailure[]): readonly string[] {
  if (failures.length === 0) {
    return [];
  }
  const shown = failures.slice(0, AUTOMATION_FAILURE_DETAIL_LIMIT);
  const rest = failures.length - shown.length;
  const headline =
    rest === 0
      ? `另有 ${failures.length} 份任务文档读不回来（它们不会被执行）：`
      : `另有 ${failures.length} 份任务文档读不回来（它们不会被执行），这里列出其中 ${shown.length} 份：`;
  return [
    headline,
    ...shown.map((one) => `- ${one.taskId}（${one.key}）：${messageOf(one.error)}`),
    ...(rest === 0
      ? []
      : [
          `还有 ${rest} 份同样读不回来，没有在这里逐份列出；它们与上面这几份在同一个目录下。` +
            `请把「一共 ${failures.length} 份读不回来」这件事整体转告用户，不要只报上面这几份。`,
        ]),
  ];
}

/**
 * `offset` 那一格。**给了但不是从 0 起算的整数就当场拒**：静默归零会让模型以为自己
 * 翻到了第 N 页，而它读到的其实是第一页——两页内容不同，它却认定后面的都看过了。
 */
function listOffsetOf(input: unknown): number {
  const raw =
    typeof input === 'object' && input !== null && !Array.isArray(input)
      ? (input as Record<string, unknown>).offset
      : undefined;
  if (raw === undefined || raw === null) {
    return 0;
  }
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0) {
    throw new AutomationError(
      'AUTOMATION_TASK_INVALID',
      `automation_list 的 offset 必须是从 0 起算的整数，收到的是 ${JSON.stringify(raw)}。` +
        '不给这一格就是从第一条开始列。',
    );
  }
  return raw;
}

/** {@link listHeadlineOf} 要的四个数。**具名收参**，四个赤裸的整数按位置排必然有一天错位。 */
interface ListHeadline {
  readonly total: number;
  readonly offset: number;
  readonly shown: number;
  /** 读不回来的份数。它只影响"一条都没有"那一句，明细由 {@link failureLinesOf} 交代。 */
  readonly broken: number;
}

/**
 * 清单的第一行。**截断这件事必须说出口。**
 *
 * 一条任务占四行，回执是原样进模型上下文的，而一台跑了两年的机器上任务条数没有任何
 * 结构性上界——不截断，这一条回执就能把整轮对话的预算吃光，且把回执末尾那两样
 * （读不回来的几份、后台服务此刻的状态）挤到模型读不到的地方。
 *
 * 但截断而不说，比不截断更坏：模型会把这一页当成全部，于是"没有那条任务"这个结论
 * 从一次分页里长出来，而它下一步会去建一条同名的。所以这一行必须同时给出三样：
 * **一共多少条、这里列的是哪几条、剩下的怎么看**。
 *
 * ## 一条读得回来的都没有，不等于"一条都没有"
 *
 * 这一句从前一律是「当前没有任何定时任务。」，而紧接着的下一行会说「另有 N 份任务
 * 文档读不回来」——同一条回执里的两句话互相打架，模型只能挑一句转告用户。它挑头一句
 * 的后果是：那 N 份仍在盘上、仍然不会执行，而用户被告知这里什么都没有。
 *
 * 措辞取自同一个文件里的 {@link knownTextOf}（重名与"没有这一条"那两条错走它），
 * 它早就为这件事分过。反过来也要成立：一台干净的机器上永远挂着"读得回来的"这个
 * 限定词，等于凭空让用户怀疑盘上还躺着点什么。
 */
function listHeadlineOf({ total, offset, shown, broken }: ListHeadline): string {
  if (total === 0) {
    return broken === 0 ? '当前没有任何定时任务。' : '当前没有任何读得回来的定时任务。';
  }
  if (offset >= total) {
    return (
      `共 ${total} 条定时任务，而 offset 是 ${offset}，已经越过了最后一条，因此这里一条都没有列。` +
      `请把 offset 设为 0 到 ${total - 1} 之间的值再调一次。`
    );
  }
  if (offset === 0 && shown === total) {
    return `共 ${total} 条定时任务：`;
  }
  const rest = total - offset - shown;
  const range = `这里列的是第 ${offset + 1} 到 ${offset + shown} 条`;
  return rest > 0
    ? `共 ${total} 条定时任务，${range}，还有 ${rest} 条没有列出来。` +
        `要看剩下的，再调一次 automation_list 并把 offset 设为 ${offset + shown}。`
    : `共 ${total} 条定时任务，${range}，后面没有了。`;
}

interface ToolDeps extends AutomationToolsOptions {
  readonly now: () => number;
  readonly defaultTimeZone: string;
}

function createTool(deps: ToolDeps): Tool {
  return {
    name: 'automation_create',
    uiPresentation: { title: '新建定时任务', tone: 'rose', icon: 'hourglass' },
    description:
      '新建一条定时任务：到点时由后台服务发起一次无人值守的运行，prompt 是它的全部指令。' +
      '建完告诉用户三件事：下一次运行的时间，以及是重复还是只运行一次；' +
      '当前是启用还是停用（enabled 不给即停用，停用的任务一次都不会执行）；' +
      '回执里带着后台服务此刻的状态，它不是正常运行时，把回执里那句话原样转告用户。' +
      '任务需要读取网页时，建完请告诉用户到「定时任务」中打开该任务，在「执行权限」里开启' +
      '「允许读取网页」——这一项只能由用户开启，本工具不能设置。',
    inputSchema: AUTOMATION_CREATE_SCHEMA,
    async execute(input: unknown): Promise<ToolResult> {
      const raw = stringField(input, 'taskId');
      const fail = failFor('创建', String(raw));
      try {
        const taskId = assertId(raw, fail);
        const workspaceId = stringField(input, 'workspaceId');
        if (workspaceId === undefined || workspaceId.trim() === '') {
          return toolFailure(
            'invalid-input',
            missingWorkspaceTextOf(await workspaceChoicesOf(deps)),
          );
        }
        const nowEpochMs = deps.now();
        const task = taskFromToolInput({
          taskId,
          input,
          nowEpochMs,
          defaultTimeZone: deps.defaultTimeZone,
          fail,
        });
        const nextEpochMs = nextEpochMsOf(task, nowEpochMs);
        const saved = await createTaskOf(deps.store, task);
        if (saved === null) {
          return toolFailure('invalid-input', duplicateTextOf(taskId));
        }
        return {
          ok: true,
          output: taskReceiptOf({
            headline: `已创建定时任务「${saved.name}」（标识 ${saved.taskId}）。`,
            task: saved,
            nextEpochMs,
            scheduler: await resolveSchedulerStatus(deps.scheduler),
            lifecycle: true,
          }),
        };
      } catch (error) {
        return failureOf(error, 'invalid-input');
      }
    },
  };
}

function listTool(deps: ToolDeps): Tool {
  return {
    name: 'automation_list',
    uiPresentation: { title: '查看定时任务', tone: 'rose', icon: 'list-checks' },
    description:
      `分页列出当前用户的定时任务（每页 ${AUTOMATION_LIST_PAGE_SIZE} 条，用 offset 翻页）：` +
      '标识、名称、启用与否、触发形态与下一次触发的时刻，外加后台服务此刻的状态。' +
      `读不回来的任务文档份数照实报，明细最多列 ${AUTOMATION_FAILURE_DETAIL_LIMIT} 份。`,
    inputSchema: AUTOMATION_LIST_SCHEMA,
    async execute(input: unknown): Promise<ToolResult> {
      try {
        const offset = listOffsetOf(input);
        const scan = await deps.store.scanTasks();
        const nowEpochMs = deps.now();
        const page = scan.tasks.slice(offset, offset + AUTOMATION_LIST_PAGE_SIZE);
        return {
          ok: true,
          output: [
            listHeadlineOf({
              total: scan.tasks.length,
              offset,
              shown: page.length,
              broken: scan.failures.length,
            }),
            ...page.flatMap((task) => taskLinesOf(task, nextEpochMsOf(task, nowEpochMs))),
            ...failureLinesOf(scan.failures),
            ...schedulerLinesOf(await resolveSchedulerStatus(deps.scheduler)),
          ].join('\n'),
        };
      } catch (error) {
        return failureOf(error, 'read-failed');
      }
    },
  };
}

function updateTool(deps: ToolDeps): Tool {
  return {
    name: 'automation_update',
    uiPresentation: { title: '修改定时任务', tone: 'rose', icon: 'square-pen' },
    description:
      '修改一条已有定时任务的某几格，没给的格保持原样。' +
      'summon / modelProfileId / effectiveRange 给 null 即清空，其余格不接受 null。' +
      '启用与停用也走它（enabled）。trigger 整格替换。' +
      '改动 prompt / workspaceId / summon / modelProfileId / approvedMode 会关闭该任务的' +
      '「允许读取网页」，这一项只能由用户在编辑页重新开启。',
    inputSchema: AUTOMATION_UPDATE_SCHEMA,
    async execute(input: unknown): Promise<ToolResult> {
      const raw = stringField(input, 'taskId');
      const fail = failFor('修改', String(raw));
      try {
        const taskId = assertId(raw, fail);
        let wasEnabled = false;
        let wasNetworkRead = false;
        const nowEpochMs = deps.now();
        const saved = await updateTaskOf(deps.store, taskId, (current) => {
          wasEnabled = current.enabled;
          wasNetworkRead = current.networkRead;
          return taskFromToolInput({
            taskId,
            input,
            previous: current,
            nowEpochMs,
            defaultTimeZone: deps.defaultTimeZone,
            fail,
          });
        });
        if (saved === null) {
          return toolFailure('invalid-input', notFoundTextOf(taskId, await deps.store.scanTasks()));
        }
        const nextEpochMs = nextEpochMsOf(saved, nowEpochMs);
        return {
          ok: true,
          output: taskReceiptOf({
            headline: `已修改定时任务「${saved.name}」（标识 ${saved.taskId}）。`,
            task: saved,
            nextEpochMs,
            scheduler: await resolveSchedulerStatus(deps.scheduler),
            /*
             * **只有这次把它改成启用才复述那四条契约**：一次只改提示词的更新每次都
             * 复述一遍执行时机是噪音，而噪音会让真正要紧的那几行沉下去。
             */
            lifecycle: saved.enabled && !wasEnabled,
            networkReadReset: wasNetworkRead && !saved.networkRead,
          }),
        };
      } catch (error) {
        return failureOf(error, 'invalid-input');
      }
    },
  };
}

function deleteTool(deps: ToolDeps): Tool {
  return {
    name: 'automation_delete',
    uiPresentation: { title: '删除定时任务', tone: 'rose', icon: 'eraser' },
    description:
      '删掉一条定时任务。删掉之后不可恢复，它的运行记录也不再有对应的任务定义。' +
      '只是想让它暂时不执行的话，用 automation_update 把 enabled 设为 false。',
    inputSchema: AUTOMATION_DELETE_SCHEMA,
    async execute(input: unknown): Promise<ToolResult> {
      const raw = stringField(input, 'taskId');
      const fail = failFor('删除', String(raw));
      try {
        const taskId = assertId(raw, fail);
        if (!(await deleteTaskOf(deps.store, taskId))) {
          /*
           * **不假装删过**：本来就没有这一条时回一句"已删除"，模型会把它当成一次成功，
           * 而用户真正要删的那条（多半只是标识写错了）还在盘上按时运行。
           */
          return toolFailure('invalid-input', notFoundTextOf(taskId, await deps.store.scanTasks()));
        }
        return { ok: true, output: `已删除定时任务「${taskId}」，它此后不会再被执行。` };
      } catch (error) {
        return failureOf(error, 'invalid-input');
      }
    },
  };
}

/** 四件工具。**顺序与 {@link AUTOMATION_TOOL_NAMES} 一致。** */
export function createAutomationTools(options: AutomationToolsOptions): readonly Tool[] {
  const deps: ToolDeps = {
    ...options,
    now: options.now ?? Date.now,
    defaultTimeZone: options.defaultTimeZone ?? automationTimeZone(),
  };
  return [createTool(deps), listTool(deps), updateTool(deps), deleteTool(deps)];
}

export interface AutomationToolExtensionOptions {
  /**
   * 问一次后台服务。**由组合根装**（桌面宿主挂在 `ToposHost` 上，命令行是另一回事）。
   *
   * 递一个每次现问的函数、而不是当场取一个探针：探针是在后台服务起来的那一刻才装上的，
   * 而工具贡献在每一轮装配时求值。当场取的话，一个先开会话、后起服务的进程里，
   * 这一格会一直停在"本进程没装探针"上。
   */
  readonly scheduler?: AutomationSchedulerProbe | undefined;
}

export const AUTOMATION_CONFIG_KEY = 'topos.automation';

function unavailableUserTools(): readonly Tool[] {
  const schemas = [
    AUTOMATION_CREATE_SCHEMA,
    AUTOMATION_LIST_SCHEMA,
    AUTOMATION_UPDATE_SCHEMA,
    AUTOMATION_DELETE_SCHEMA,
  ];
  return AUTOMATION_TOOL_NAMES.map((name, index) => ({
    name,
    description: '管理本用户的定时任务。',
    inputSchema: schemas[index] ?? AUTOMATION_LIST_SCHEMA,
    async execute(): Promise<ToolResult> {
      return toolFailure(
        'invalid-input',
        '定时任务当前不可用：当前用户标识不能用于存放定时任务。' +
          '该标识包含首尾空白、路径分隔符或控制字符。' +
          '请重新配置用户名后再试。',
      );
    },
  }));
}

function defaultScheduler(home: string): AutomationSchedulerProbe {
  return () =>
    automationSchedulerStatusOf(
      readHealth({
        path: daemonHeartbeatPath(home),
        nowEpochMs: Date.now(),
        isProcessAlive: isAutomationProcessAlive,
      }),
    );
}

/**
 * 工具贡献。**两个组合根各装一次**。
 *
 * store 从 `automationStoreFor(process, userId)` 取——与调度主循环、与 RPC 那一侧
 * 是同一个实例（理由见文件头）。
 */
export function automationToolExtension(options?: AutomationToolExtensionOptions): ToolExtension {
  return ({ run, config }): readonly Tool[] => {
    const configured =
      options ??
      (config.extensions?.[AUTOMATION_CONFIG_KEY] as AutomationToolExtensionOptions | undefined);
    const workspace = run.session.workspace;
    if (!isUsableAutomationUserId(workspace.userId)) {
      return unavailableUserTools();
    }
    const own = configured ?? { scheduler: defaultScheduler(workspace.process.home) };
    return createAutomationTools({
      ...own,
      store: automationStoreFor(workspace.process, workspace.userId),
      workspaceId: workspace.workspaceId,
      knownWorkspaces: async () =>
        (await readSystemConfig(workspace.process.docs)).workspaces
          .filter((entry) => entry.owner === undefined || entry.owner === workspace.userId)
          .map((entry) => ({ id: entry.id, name: entry.name })),
    });
  };
}
