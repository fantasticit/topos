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
import { evaluateSchedule, isUsableAutomationUserId } from '@topos/plugin-automation';
import { automationStoreFor } from '@topos/plugin-automation/node';
import type { AutomationStore } from '@topos/plugin-automation/node';
import type { AutomationTask } from '@topos/plugin-automation';
import type { ProcessContext } from '@topos/core';

import { EXIT_CODES } from '../exit-codes.js';

import { AUTOMATION_CREATE_HINT } from './args.js';
import { automationSchedulerStatusFor } from './automation-scheduler.js';
import { failureLinesOf, runLinesOf, taskDetailLinesOf, taskLinesOf } from './automation-format.js';
import { remedyText, type Remedy } from './daemon.js';
import { openProcess } from './runtime.js';
import { resolveHome, resolveSettings } from './settings.js';
import type { AutomationTargetAction } from './args.js';
import type { CliIo } from '../cli.js';
import type { EnvTable } from './config.js';

export type AutomationCommandInput =
  | { readonly action: 'list' }
  | { readonly action: AutomationTargetAction; readonly taskId: string };

export interface AutomationDeps {
  readonly io: CliIo;
  readonly env: EnvTable;
  /** 用户主目录（引导文件的落点）。**测试注入的就是它**，生产取 `os.homedir()`。 */
  readonly homedir?: string | undefined;
  /**
   * 墙钟。注入有两个用处：算"下一次什么时候执行"，以及健康判定里那几档"心跳陈旧"
   * ——后者的输入之一就是"现在几点"，而固定墙钟 sleep 在本仓不算等待。
   */
  readonly now?: (() => number) | undefined;
  /** 进程存活探测。注入同上；用例不该去探一个真进程。 */
  readonly alive?: ((pid: number) => boolean) | undefined;
}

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

/**
 * 用户标识存不下定时任务时那一句。
 *
 * **不许把底层那声抛原样摔给用户**：它说的是"定时任务「小明」保存失败"，指向一个他
 * 根本没建过的任务，而真正出问题的是用户名。整段成因写在
 * `runtime-plugin-wiring.ts` 的 `automationWiringOf` 上。
 */
function unusableUserRemedy(userId: string): Remedy {
  return {
    what: `定时任务当前不可用：无法为用户「${userId}」读写定时任务。`,
    why: '定时任务的存放位置由用户名决定，而用户名要当作一段目录名——它不能为空、不能带首尾空白，也不能包含斜杠、反斜杠或控制字符。',
    next: '请执行 topos init 重新设置用户名后重试；也可以在执行命令前将环境变量 TOPOS_USER 设为一个可用的名称。',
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
  readonly runtime: ProcessContext;
  readonly store: AutomationStore;
  readonly userId: string;
  readonly home: string;
}

/**
 * 开一个进程上下文并取到这个用户的那份存储。
 *
 * **用户名存不下时在这里就拦住**（返回 `null`，那条三段式已经打出去了）：再往下走一步
 * 就是 `createAutomationStore` 当场抛，而那条错说的是"定时任务「小明」保存失败"——
 * 指向一个用户根本没建过的任务。
 *
 * **用户名与 `topos run` 读同一套解析**（`resolveSettings`）：各读各的话，
 * `topos automation list` 会去另一个用户目录下找任务，然后诚实地说"当前没有定时任务"。
 */
async function open(deps: AutomationDeps): Promise<Opened | null> {
  const runtime = openProcess({
    home: resolveHome(deps.env, { homedir: deps.homedir }),
    ...(deps.homedir === undefined ? {} : { homedir: deps.homedir }),
    env: deps.env,
  });
  try {
    const { userId } = await resolveSettings(runtime, deps.env, {
      ...(deps.homedir === undefined ? {} : { homedir: deps.homedir }),
    });
    if (!isUsableAutomationUserId(userId)) {
      deps.io.err(remedyText(unusableUserRemedy(userId)));
      runtime.dispose();
      return null;
    }
    return { runtime, store: automationStoreFor(runtime, userId), userId, home: runtime.home };
  } catch (error) {
    runtime.dispose();
    throw error;
  }
}

interface HealthOptions {
  readonly nowEpochMs?: number | undefined;
  readonly alive?: ((pid: number) => boolean) | undefined;
}

function healthOptionsOf(deps: AutomationDeps): HealthOptions {
  return {
    ...(deps.now === undefined ? {} : { nowEpochMs: deps.now() }),
    ...(deps.alive === undefined ? {} : { alive: deps.alive }),
  };
}

/**
 * 后台服务那一行。**凡是回答"它接下来会不会执行"的动作都带它**（`list` / `show` /
 * `enable` / `disable`），理由见文件头第 2 条。`rm` 不带——那一条此后不存在了，
 * 后台服务在不在跑与它无关。
 */
function schedulerLineOf(deps: AutomationDeps, home: string): string {
  return `后台服务：${automationSchedulerStatusFor(home, healthOptionsOf(deps)).detail}`;
}

async function listCommand(opened: Opened, deps: AutomationDeps): Promise<number> {
  const scan = await opened.store.scanTasks();
  const nowEpochMs = deps.now?.() ?? Date.now();
  deps.io.out(
    [
      ...(scan.tasks.length === 0
        ? ['当前没有定时任务。', `${AUTOMATION_CREATE_HINT}。`]
        : [`共 ${String(scan.tasks.length)} 条定时任务：`]),
      ...scan.tasks.flatMap((task) => taskLinesOf(task, nextEpochMsOf(task, nowEpochMs))),
      ...failureLinesOf(scan.failures),
      schedulerLineOf(deps, opened.home),
    ].join('\n'),
  );
  /*
   * **列出来了就是成功，哪怕后台服务没在跑。** 那件事由 `topos daemon status` 的退出码
   * 回答，两条命令各答各的问题；这里跟着它走的话，一个只是想看看有哪些任务的用户会在
   * 脚本里拿到一个非零码，而他要的东西完整地打出来了。
   */
  return EXIT_CODES.OK;
}

async function showCommand(opened: Opened, taskId: string, deps: AutomationDeps): Promise<number> {
  const task = await opened.store.readTask(taskId);
  if (task === null) {
    deps.io.err(remedyText(notFoundRemedy(taskId, opened.userId)));
    return EXIT_CODES.ERROR;
  }
  const nowEpochMs = deps.now?.() ?? Date.now();
  deps.io.out(
    [
      ...taskLinesOf(task, nextEpochMsOf(task, nowEpochMs)),
      ...taskDetailLinesOf(task),
      ...runLinesOf(await opened.store.listRuns(taskId), task.timeZone, RECENT_RUNS),
      schedulerLineOf(deps, opened.home),
    ].join('\n'),
  );
  return EXIT_CODES.OK;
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
    return EXIT_CODES.ERROR;
  }
  deps.io.out(`已删除定时任务「${taskId}」，它此后不会再被执行。`);
  return EXIT_CODES.OK;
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
    return EXIT_CODES.ERROR;
  }
  const verb = enabled ? '启用' : '停用';
  if (!changed) {
    deps.io.out(
      [
        `定时任务「${taskId}」当前已经是${verb}状态，本次没有改动。`,
        schedulerLineOf(deps, opened.home),
      ].join('\n'),
    );
    return EXIT_CODES.OK;
  }
  const nowEpochMs = deps.now?.() ?? Date.now();
  deps.io.out(
    [
      `已${verb}定时任务「${saved.taskId}」。`,
      ...(enabled
        ? taskLinesOf(saved, nextEpochMsOf(saved, nowEpochMs))
        : [`它此后不会再被执行；需要恢复请执行 topos automation enable ${saved.taskId}。`]),
      schedulerLineOf(deps, opened.home),
    ].join('\n'),
  );
  return EXIT_CODES.OK;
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
   * `open()` 自己已经处理了"用户名当不了目录名"那一档（打完三段式返回 `null`），
   * 这里兜的是它之外的：数据根读不动、设置文件坏了、时区名拼错。
   */
  let opened: Opened | null = null;
  try {
    opened = await open(deps);
    if (opened === null) {
      return EXIT_CODES.ERROR;
    }
    return await dispatchAction(input, opened, deps);
  } catch (error) {
    deps.io.err(remedyText(failedRemedy(error instanceof Error ? error.message : String(error))));
    return EXIT_CODES.ERROR;
  } finally {
    /*
     * **`open()` 内部抛出时它已经自己 dispose 过了**（那里的 catch 就是干这个的），
     * 所以这里只处理"开出来了"的那一支——`opened` 仍是 `null` 就没有东西要还。
     */
    opened?.runtime.dispose();
  }
}
