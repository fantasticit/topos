/**
 * `topos automation list | show | rm | enable | disable`。
 *
 * ## 五个动作，**没有 `add`**
 *
 * 这是一条裁决不是遗漏（`proposal.md` 的「明确不做」）：建一条任务要填触发形态、时区、
 * 执行权限、工作区与提示词——那是一张表单，塞进命令行参数会变成十几个 flag，而那正是
 * `automation_create` 那四件工具存在的理由。**命令行上要新建，就跟模型说一句话。**
 * 闭集与那句指路都在 `args.ts`（`AUTOMATION_ACTIONS` / `AUTOMATION_CREATE_HINT`）。
 *
 * ## 三条口径
 *
 * 1. **定时任务是用户级的，不是工作区级的。** 它落在 `<home>/users/<uid>/automation/`，
 *    因此这条命令只开到进程上下文，不开工作区——开了反而要求用户先有一个存在的工作区，
 *    而他的任务与那件事无关。
 * 2. **`list` 必须说得出后台服务此刻的处境。** 一台没跑后台服务的机器上，一张只写着
 *    "下一次执行 09:00"的列表**就是一句假话**。那一行走的是与 `topos daemon status`、
 *    与模型手里那四件工具**同一份判定**（`automation-scheduler.ts`）。
 * 3. **失败一律三段式**（`rules/user-facing-copy.md`）：发生了什么 / 为什么 / 接下来
 *    做什么，而"接下来"指向的必须是此刻真的执行得了的一条命令。拼装走 `daemon.ts` 的
 *    `remedyText`——**同一个函数**，让用例守得住"那三段在不在"而不必断言字面。
 */
import type { PluginCliCommandContext, PluginCliProcess } from '@topos/core/extension';

import { evaluateSchedule } from '../schedule.js';
import type { AutomationTask } from '../types.js';
import { automationSchedulerStatusOf } from '../node/health.js';
import type { AutomationStore } from '../node/store.js';
import { automationStoreFor } from '../node/wiring.js';

import { AUTOMATION_CREATE_HINT, type AutomationCommandInput } from './args.js';
import { failureLinesOf, runLinesOf, taskDetailLinesOf, taskLinesOf } from './format.js';
import { remedyText, type Remedy } from './remedy.js';

export const AUTOMATION_CLI_EXIT_CODES = { OK: 0, ERROR: 1, USAGE: 2 } as const;

export type AutomationDeps = PluginCliCommandContext;

/** `show` 一次最多回溯几条执行记录。再多就该去看运行记录本身了。 */
const RECENT_RUNS = 5;

/**
 * 下一次触发的绝对时刻；此后不会再有时是 `null`。
 *
 * **由 `evaluateSchedule` 现算**，本命令不自己推（理由见 `automation-format.ts` 的
 * 文件头）。游标给空的那一档：没有历史就没有"错过"可言，而这里只要 `next`。
 */
function nextEpochMsOf(task: AutomationTask, nowEpochMs: number): number | null {
  const decision = evaluateSchedule(
    task,
    { lastEvaluatedEpochMs: null },
    { epochMs: nowEpochMs, timeZone: task.timeZone },
  );
  return decision.next?.startEpochMs ?? null;
}

function notFoundRemedy(taskId: string, userId: string): Remedy {
  return {
    what: `未找到定时任务：当前没有标识为「${taskId}」的定时任务。`,
    why: `定时任务按用户存放，当前用户是「${userId}」；标识区分大小写，也可能是这一条已经被删除。`,
    next: '请执行 topos automation list 查看现有的定时任务及其标识，确认后重试。',
  };
}

/** 读写盘出岔子时那一句。**把底层那条消息原样带上**——它是唯一说得清是哪一份坏了的。 */
function failedRemedy(reason: string): Remedy {
  return {
    what: `定时任务读写失败：${reason}`,
    why: '定时任务存放在数据根目录下，读写它需要该目录可读可写，且其中的任务文件未被外部程序改动。',
    next: '请执行 topos doctor 检查运行环境；若提示某一份任务文件无法读取，请修正该文件后重试。',
  };
}

interface Opened {
  readonly runtime: PluginCliProcess;
  readonly store: AutomationStore;
  readonly userId: string;
  readonly home: string;
}

/**
 * 开一个进程上下文并取到这个用户的那份存储。
 *
 * 用户标识由通用宿主适配器解析；插件只消费同一份进程事实。
 * 存储初始化失败时先释放进程，再由命令入口统一转换为三段式错误。
 */
async function open(deps: AutomationDeps): Promise<Opened> {
  const runtime = await deps.services.openProcess();
  try {
    return {
      runtime,
      store: automationStoreFor(runtime.process, runtime.userId),
      userId: runtime.userId,
      home: runtime.home,
    };
  } catch (error) {
    runtime.dispose();
    throw error;
  }
}

/**
 * 后台服务那一行。**凡是回答"它接下来会不会执行"的动作都带它**（`list` / `show` /
 * `enable` / `disable`），理由见文件头第 2 条。`rm` 不带——那一条此后不存在了，
 * 后台服务在不在跑与它无关。
 */
function schedulerLineOf(deps: AutomationDeps): string {
  return `后台服务：${automationSchedulerStatusOf(deps.services.daemonHealth()).detail}`;
}

async function listCommand(opened: Opened, deps: AutomationDeps): Promise<number> {
  const scan = await opened.store.scanTasks();
  const nowEpochMs = deps.services.now();
  deps.io.out(
    [
      ...(scan.tasks.length === 0
        ? ['当前没有定时任务。', `${AUTOMATION_CREATE_HINT}。`]
        : [`共 ${String(scan.tasks.length)} 条定时任务：`]),
      ...scan.tasks.flatMap((task) => taskLinesOf(task, nextEpochMsOf(task, nowEpochMs))),
      ...failureLinesOf(scan.failures),
      schedulerLineOf(deps),
    ].join('\n'),
  );
  /*
   * **列出来了就是成功，哪怕后台服务没在跑。** 那件事由 `topos daemon status` 的退出码
   * 回答，两条命令各答各的问题；这里跟着它走的话，一个只是想看看有哪些任务的用户会在
   * 脚本里拿到一个非零码，而他要的东西完整地打出来了。
   */
  return AUTOMATION_CLI_EXIT_CODES.OK;
}

async function showCommand(opened: Opened, taskId: string, deps: AutomationDeps): Promise<number> {
  const task = await opened.store.readTask(taskId);
  if (task === null) {
    deps.io.err(remedyText(notFoundRemedy(taskId, opened.userId)));
    return AUTOMATION_CLI_EXIT_CODES.ERROR;
  }
  const nowEpochMs = deps.services.now();
  deps.io.out(
    [
      ...taskLinesOf(task, nextEpochMsOf(task, nowEpochMs)),
      ...taskDetailLinesOf(task),
      ...runLinesOf(await opened.store.listRuns(taskId), task.timeZone, RECENT_RUNS),
      schedulerLineOf(deps),
    ].join('\n'),
  );
  return AUTOMATION_CLI_EXIT_CODES.OK;
}

async function removeCommand(
  opened: Opened,
  taskId: string,
  deps: AutomationDeps,
): Promise<number> {
  if (!(await opened.store.deleteTask(taskId))) {
    /*
     * **不假装删过。** 本来就没有这一条时回一句"已删除"，用户会以为事情办完了，
     * 而他真正想删的那条（多半只是标识写错了）还在盘上按时执行。
     */
    deps.io.err(remedyText(notFoundRemedy(taskId, opened.userId)));
    return AUTOMATION_CLI_EXIT_CODES.ERROR;
  }
  deps.io.out(`已删除定时任务「${taskId}」，它此后不会再被执行。`);
  return AUTOMATION_CLI_EXIT_CODES.OK;
}

/**
 * 启用 / 停用。
 *
 * **已经是那个状态时如实说，不假装改过**：回一句"已启用"读起来像一次成功的改动，而
 * 盘上一个字节都没动——下一次用户来问"我不是启用过了吗"，没有任何一处说得出真相。
 *
 * 启用那一路**要带上后台服务的处境**：这一刻正是用户以为"从现在起它会按时跑"的时刻，
 * 而它跑不跑得起来取决于那个服务在不在。
 */
async function toggleCommand(
  opened: Opened,
  taskId: string,
  enabled: boolean,
  deps: AutomationDeps,
): Promise<number> {
  let changed = false;
  const saved = await opened.store.updateTask(taskId, (task) => {
    if (task.enabled === enabled) {
      return task;
    }
    changed = true;
    return { ...task, enabled };
  });
  if (saved === null) {
    deps.io.err(remedyText(notFoundRemedy(taskId, opened.userId)));
    return AUTOMATION_CLI_EXIT_CODES.ERROR;
  }
  const verb = enabled ? '启用' : '停用';
  if (!changed) {
    deps.io.out(
      [`定时任务「${taskId}」当前已经是${verb}状态，本次没有改动。`, schedulerLineOf(deps)].join(
        '\n',
      ),
    );
    return AUTOMATION_CLI_EXIT_CODES.OK;
  }
  const nowEpochMs = deps.services.now();
  deps.io.out(
    [
      `已${verb}定时任务「${saved.taskId}」。`,
      ...(enabled
        ? taskLinesOf(saved, nextEpochMsOf(saved, nowEpochMs))
        : [`它此后不会再被执行；需要恢复请执行 topos automation enable ${saved.taskId}。`]),
      schedulerLineOf(deps),
    ].join('\n'),
  );
  return AUTOMATION_CLI_EXIT_CODES.OK;
}

function dispatchAction(
  input: AutomationCommandInput,
  opened: Opened,
  deps: AutomationDeps,
): Promise<number> {
  if (input.action === 'list') {
    return listCommand(opened, deps);
  }
  if (input.action === 'show') {
    return showCommand(opened, input.taskId, deps);
  }
  if (input.action === 'rm') {
    return removeCommand(opened, input.taskId, deps);
  }
  return toggleCommand(opened, input.taskId, input.action === 'enable', deps);
}

export async function automationCommand(
  input: AutomationCommandInput,
  deps: AutomationDeps,
): Promise<number> {
  /*
   * **`open()` 也在 try 里面。**
   *
   * 它一度排在外面，于是 `openProcess` / `resolveSettings` / `automationStoreFor`
   * 任何一处抛出去都**绕过 `failedRemedy`**，一路冒到 `cli.ts` 的兜底——用户读到的是
   * 一句裸的 `error.message`，**没有第三段**。而本文件头第 3 条承诺的是"失败一律
   * 三段式"，那条路上它不成立。
   *
   * 初始化与读写失败统一在此转换；已经取得的资源由各自的所有权边界释放。
   */
  let opened: Opened | null = null;
  try {
    opened = await open(deps);
    return await dispatchAction(input, opened, deps);
  } catch (error) {
    deps.io.err(remedyText(failedRemedy(error instanceof Error ? error.message : String(error))));
    return AUTOMATION_CLI_EXIT_CODES.ERROR;
  } finally {
    /*
     * **`open()` 内部抛出时它已经自己 dispose 过了**（那里的 catch 就是干这个的），
     * 所以这里只处理"开出来了"的那一支——`opened` 仍是 `null` 就没有东西要还。
     */
    opened?.runtime.dispose();
  }
}
