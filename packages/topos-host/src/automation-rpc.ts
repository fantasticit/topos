/**
 * 自动化任务的控制面：`automation.*` 五条。
 *
 * 存储层（`automation/store.ts`）与调度层（`automation/schedule.ts`）都已经落地，但**一个
 * 消费者都没有**。这一层是它们与界面之间那条线，且只做三件两边都刻意不做的事：
 *
 * ## 一、替界面算出「下一次什么时候」
 *
 * 这是任务列表上最要紧的一列，而**只有宿主算得出**：界面既没有任务的时区（它是文档
 * 里的字段，一个人可以有跑在两个时区上的两条任务），也没有调度游标。
 *
 * 算法上一个字都不在这里——原样调 `evaluateSchedule`，只取它的 `next`。两个细节值得写下来：
 *
 * - **墙钟读数用的是任务自己的时区**（`task.timeZone`），不是宿主的。喂宿主时区进去，
 *   一条"北京时间九点"的任务在一台纽约的机器上会算出另一个时刻，而没有任何一处会报错。
 * - **游标一律传 `null`，不是伪造一个**。游标是 daemon 的持久状态（tasks §5），控制面
 *   没有、也不该有。传 `null` 对 `next` 没有影响（它只是 `windowAfter(task, now, …)` 的
 *   函数，与历史无关），却能避免这一层凭空造出一份"上次判到哪"的假账。
 *
 * **停用的任务不报时刻**：它不会跑，报一个时刻就是一句假话。这一格与"不会再有下一次"
 * （单次任务已过、生效区间已过完）是两回事，因此形状上分成两档，而不是一个 `null` 让
 * 界面自己猜。
 *
 * ## 二、把存储层抛的错原样端出去
 *
 * **这里不写第二份校验。** `store.ts` 的解析层已经 fail-closed（拒 `danger-full-access`、
 * 拒未知触发形态、拒非法时区），且它抛的就是带错误码、带下一步的 `HostError`——
 * `control.ts` 的 `failure()` 会把它翻成一条 JSON-RPC 失败。这一层再抄一遍判据的下场是
 * 两份上下界迟早漂开，然后出现"控制面放行、存储层拒收"这种自相矛盾的失败。
 *
 * 唯一被翻译过的是**调度层抛的裸 `Error`**：那一条按 `store.ts` 的设计不该发生
 * （"存得进去的一定跑得起来"），真发生时它是两层漂开的信号，而裸 `Error` 会以
 * `-32000` 加一句没有下一步的话砸到用户脸上。
 *
 * ## 三、每一条回执都带着「后台服务在不在」
 *
 * 今天没有任何东西会到点执行这些任务（daemon 尚未落地）。**存得进去、但不会跑**——
 * 这句话必须能被界面说出来，否则本层就是在造谎言。因此它不是一条单独的方法，而是
 * **五条方法的公共字段**：少任何一条，界面就有一条路径能画出一屏"任务已保存"而不说
 * 它不会跑。那一档怎么来的写在 `automation/wiring.ts` 的文件头。
 *
 * ## 运行记录：不区分"从没跑过"与"跑过但记录被清了"
 *
 * **判断是：不区分，而且今天也答不出来。** 两条理由：
 *
 * 1. **盘上没有区别可读。** 一条从未写过的流与一条被删掉 jsonl 的流在 `EventStore`
 *    上逐字节相同。要答出这个区别只能引入第二个真相来源（比如往任务文档里记一个
 *    `lastRunAt`），而那一格会在用户手工编辑文档时与运行记录漂开——于是界面上多出一句
 *    自信的假话，比"什么都不说"糟得多。
 * 2. **今天没有第二种情形。** 没有东西在跑，空表的原因只有一个，而那个原因已经在
 *    `scheduler` 这一格里说清楚了。为一个还不存在的情形先造一个标志，等于先写一段
 *    没有用例杀得死的死代码。
 *
 * 界面据 `scheduler` 说明空表：后台服务不在 → "尚未执行过，因为后台服务未启用"；
 * 将来后台服务在了而表仍空 → 那才是"还没到第一次触发"。这个区别**用得着的时候
 * 自然是准的**，不需要现在猜。
 */
import {
  createAutomationDiagnostics,
  type AutomationDiagnosticsPort,
  type AutomationExportReceipt,
} from './automation/export.js';
import { evaluateSchedule, type ScheduleDecision } from './automation/schedule.js';
import type { AutomationStore } from './automation/store.js';
import type { AutomationRunRecord, AutomationTask } from './automation/types.js';
import {
  automationSchedulerProbeFor,
  automationStoreFor,
  resolveSchedulerStatus,
  type AutomationSchedulerProbe,
  type AutomationSchedulerStatus,
} from './automation/wiring.js';
import { HostError } from './errors.js';
import type { ToposHost } from './host.js';
import { asRecord, requiredString } from './json-rpc.js';

/**
 * 在册的方法名。`control.ts` 用它注册，用例用它保证注册表与实现对得上。
 *
 * **指一条任务的那一格，入参与回执统一叫 `taskId`**（不是 `id`）：`AutomationRunRecord`
 * 上它本来就叫这个名字，两边不一致的话，`automation.runs` 会出现"发 `id`、收 `taskId`"
 * 这种要靠读代码才知道的不对称，而客户端把它写反了不会报错——只会拿到一条
 * "必须是非空字符串"的参数错，指向一个它明明填了的字段。
 */
export const AUTOMATION_METHODS = [
  'automation.list',
  'automation.read',
  'automation.save',
  'automation.delete',
  'automation.runs',
  /*
   * **导出诊断信息那两条。**
   *
   * 它们与上面五条的分工：那五条是「用这些任务」，这两条是「把这些任务此刻的样子
   * 原样交出去，好让人排障」。落点与揭示都归宿主（`automation/export.ts`），
   * 界面一个路径都不碰——与 `workspace.upload` / `library.reveal` 同一条裁决。
   */
  'automation.export',
  'automation.reveal-export',
] as const;

/**
 * 「下一次什么时候」。**三档，判别式而不是"一个可空的时刻加一个原因字段"**：
 * 后者能表达出"有时刻但被停用了"这种自相矛盾的组合，而它一旦出现，界面画什么都是错的。
 */
export type AutomationNextRun =
  | { readonly state: 'scheduled'; readonly atEpochMs: number }
  | { readonly state: 'disabled' }
  | { readonly state: 'exhausted' };

/** 列表上的一行：一条任务定义，加上只有宿主算得出的那一列。 */
export interface AutomationTaskRow {
  readonly task: AutomationTask;
  readonly nextRun: AutomationNextRun;
}

export interface AutomationRpcContext {
  readonly store: AutomationStore;
  /** 墙钟。**入参不是环境**，否则用例只能靠睡觉去验"下一次什么时候"。 */
  readonly now: () => number;
  /** 后台服务探针。**缺席是今天的正常形态**（见 `automation/wiring.ts`）。 */
  readonly scheduler?: AutomationSchedulerProbe | undefined;
  /**
   * 导出诊断信息那一对。**缺省一个都不接**，与 `preview.seam` 同一个路子：
   * 不接的结果是一句说得清的降级，而不是一个含糊的失败。命令行那个组合根今天就不接
   * ——那个进程里没有「设置 → 诊断」这一页。
   */
  readonly diagnostics?: AutomationDiagnosticsPort | undefined;
}

interface WithScheduler {
  readonly scheduler: AutomationSchedulerStatus;
}

/**
 * 五条方法各自那一半回执。**联合而不是一个宽的 `Record`**：宽类型下少写一个字段
 * 编译器一声不吭，而少的那个字段正好是界面据以画表的那一列。
 */
export type AutomationResultBody =
  | { readonly tasks: readonly AutomationTaskRow[] }
  | { readonly task: AutomationTaskRow }
  | { readonly taskId: string; readonly deleted: boolean }
  | { readonly taskId: string; readonly runs: readonly AutomationRunRecord[] }
  | AutomationExportReceipt
  | { readonly path: string };

/** 线上那一整条。`scheduler` 是**每一条都有**的那一格。 */
export type AutomationResult = WithScheduler & AutomationResultBody;

/**
 * 调度层抛的裸 `Error` → 一条说得清的失败。
 *
 * **不是第二份校验**：这里不判任何东西，只在两层漂开时把结论翻译得像句人话。
 */
function decisionOf(task: AutomationTask, now: number): ScheduleDecision {
  try {
    return evaluateSchedule(
      task,
      { lastEvaluatedEpochMs: null },
      {
        epochMs: now,
        timeZone: task.timeZone,
      },
    );
  } catch (cause) {
    throw new HostError(
      'AUTOMATION_TASK_UNSCHEDULABLE',
      `定时任务「${task.taskId}」的触发设置无法解析，因此无法推算它的下次执行时间。` +
        '该任务的触发方式或生效区间可能已被外部修改。' +
        '请打开该任务重新设置触发方式后保存；若不再需要它，请将其删除。',
      { cause, rpcCode: -32602 },
    );
  }
}

function rowOf(task: AutomationTask, now: number): AutomationTaskRow {
  if (!task.enabled) {
    // 停用的任务不进调度层：它没有"下一次"，而算一个出来就是摆给用户看的一句假话。
    return { task, nextRun: { state: 'disabled' } };
  }
  const next = decisionOf(task, now).next;
  return {
    task,
    nextRun:
      next === null ? { state: 'exhausted' } : { state: 'scheduled', atEpochMs: next.startEpochMs },
  };
}

function notFound(id: string): HostError {
  return new HostError(
    'AUTOMATION_TASK_NOT_FOUND',
    `未找到名为「${id}」的定时任务，无法打开：它可能已被删除，或它的配置文件已被移走。` +
      '请返回「定时任务」列表刷新后重新选择。',
    { rpcCode: -32602 },
  );
}

async function listRows(ctx: AutomationRpcContext): Promise<readonly AutomationTaskRow[]> {
  const now = ctx.now();
  return (await ctx.store.listTasks()).map((task) => rowOf(task, now));
}

async function readRow(ctx: AutomationRpcContext, id: string): Promise<AutomationTaskRow> {
  const task = await ctx.store.readTask(id);
  if (task === null) {
    throw notFound(id);
  }
  return rowOf(task, ctx.now());
}

/**
 * 新建或整条替换。
 *
 * **校验一个字都不在这里**：`writeTask` 走的是与读盘同一套解析，因此"存得进去的一定
 * 读得回来"。回执用的是**它落盘后的那一份**（补齐缺省、补上时区之后的），不是调用方
 * 递进来的那份——否则界面上显示的与盘上的会差一个缺省。
 */
async function saveRow(
  ctx: AutomationRpcContext,
  params: Record<string, unknown>,
): Promise<AutomationTaskRow> {
  const draft = asRecord(params.task, 'task') as unknown as AutomationTask;
  return rowOf(await ctx.store.writeTask(draft), ctx.now());
}

const HANDLERS: Record<
  string,
  (ctx: AutomationRpcContext, params: Record<string, unknown>) => Promise<AutomationResultBody>
> = {
  'automation.list': async (ctx) => ({ tasks: await listRows(ctx) }),
  'automation.read': async (ctx, params) => ({
    task: await readRow(ctx, requiredString(params, 'taskId')),
  }),
  'automation.save': async (ctx, params) => ({ task: await saveRow(ctx, params) }),
  'automation.delete': async (ctx, params) => {
    const taskId = requiredString(params, 'taskId');
    // 删一条本来就不存在的**不是错**：与用户自己把那个文件删掉是同一件事，
    // 而两个客户端同时点删除时，后一个不该看到一条红色的失败。
    return { taskId, deleted: await ctx.store.deleteTask(taskId) };
  },
  /*
   * 运行记录**不要求那条任务还在**：它是审计，不是配置的镜子。任务删掉之后历史仍然
   * 查得到，正是审计这个词的含义。
   */
  'automation.runs': async (ctx, params) => {
    const taskId = requiredString(params, 'taskId');
    return { taskId, runs: await ctx.store.listRuns(taskId) };
  },
  'automation.export': async (ctx) => diagnosticsOf(ctx).export(),
  'automation.reveal-export': async (ctx) => diagnosticsOf(ctx).reveal(),
};

/**
 * 导出那一对的提供方，**没有就说清楚为什么没有**。
 *
 * 这一档今天只有命令行会走到（桌面宿主装着它）。措辞里不指任何界面位置：那个进程里
 * 根本没有「设置 → 诊断」这一页，指过去等于指向一个不存在的东西。
 */
function diagnosticsOf(ctx: AutomationRpcContext): AutomationDiagnosticsPort {
  if (ctx.diagnostics === undefined) {
    throw new HostError(
      'AUTOMATION_DIAGNOSTICS_UNAVAILABLE',
      '当前运行环境不提供定时任务的诊断信息导出。' +
        '该功能由桌面客户端提供，请在桌面客户端的「设置 → 诊断」中导出。',
      { rpcCode: -32601 },
    );
  }
  return ctx.diagnostics;
}

/**
 * 跑一条 `automation.*`。**回执一律带上 `scheduler`**（理由见文件头第三节）。
 *
 * 先问后台服务再干活：探针失败只会让那一格变成"未响应"，不该把整条方法拖垮。
 */
export async function runAutomation(
  ctx: AutomationRpcContext,
  method: string,
  params: Record<string, unknown>,
): Promise<AutomationResult> {
  const run = HANDLERS[method];
  if (run === undefined) {
    throw new HostError('UNKNOWN_METHOD', `未知方法 ${method}`, { rpcCode: -32601 });
  }
  const scheduler = await resolveSchedulerStatus(ctx.scheduler);
  return { scheduler, ...(await run(ctx, params)) };
}

/** `control.ts` 的入口：从宿主装出上下文，再跑。 */
export function handleAutomation(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<AutomationResult> {
  const probe = automationSchedulerProbeFor(host);
  return runAutomation(
    {
      store: automationStoreFor(host),
      now: Date.now,
      // **桌面与命令行都从这里装**：宿主手上有数据根、有用户、有探针，而这三样
      // 正是那份包要写的东西。控制面自己仍然一个字节的文件系统都不认识。
      diagnostics: createAutomationDiagnostics(host),
      ...(probe === undefined ? {} : { scheduler: probe }),
    },
    method,
    params,
  );
}
