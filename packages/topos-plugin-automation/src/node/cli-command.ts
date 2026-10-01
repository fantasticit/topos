import { evaluateSchedule, isUsableAutomationUserId } from '@topos/plugin-automation';
import { automationStoreFor } from '@topos/plugin-automation/node';
import type { AutomationStore } from '@topos/plugin-automation/node';
import type { AutomationTask } from '@topos/plugin-automation';
import type { ProcessContext } from '@topos/core';
import { daemonHeartbeatPath, readHealth } from '@topos/core/health';
import {
  cliCommandContribution,
  type PluginCliCommandContext,
  type PluginCliCommandContribution,
} from '@topos/plugin-node-api';

const EXIT_CODES = { OK: 0, ERROR: 1, USAGE: 2 } as const;

import { AUTOMATION_CREATE_HINT } from './cli-hints.js';
import { automationSchedulerStatusOf } from './health.js';

import { failureLinesOf, runLinesOf, taskDetailLinesOf, taskLinesOf } from './cli-format.js';
interface Remedy {
  what: string;
  why: string;
  next: string;
}
const remedyText = (value: Remedy): string => [value.what, value.why, value.next].join('\n');

export type AutomationCommandInput =
  | { readonly action: 'list' }
  | { readonly action: 'show' | 'rm' | 'enable' | 'disable'; readonly taskId: string };

export const AUTOMATION_ACTIONS = ['list', 'show', 'rm', 'enable', 'disable'] as const;
type AutomationTargetAction = Exclude<(typeof AUTOMATION_ACTIONS)[number], 'list'>;
export type AutomationCommandParseResult =
  { readonly input: AutomationCommandInput } | { readonly error: string };

/** 插件自己拥有命令语法；宿主只按顶层命令名路由。 */
export function parseAutomationCommand(argv: readonly string[]): AutomationCommandParseResult {
  const action = argv[0];
  if (action === 'add' || action === 'new' || action === 'create') {
    return { error: `automation 没有 ${action} 子命令。${AUTOMATION_CREATE_HINT}` };
  }
  if (action === undefined || !(AUTOMATION_ACTIONS as readonly string[]).includes(action)) {
    return {
      error: `automation 只有 ${AUTOMATION_ACTIONS.join(' / ')} 五个子命令，收到：${action ?? '（空）'}`,
    };
  }
  if (action === 'list') {
    return argv.length > 1
      ? { error: `未知参数：${String(argv[1])}` }
      : { input: { action: 'list' } };
  }
  const taskId = argv[1];
  if (taskId === undefined || taskId.startsWith('-')) {
    return { error: `automation ${action} 需要一个定时任务标识` };
  }
  return argv.length > 2
    ? { error: `未知参数：${String(argv[2])}` }
    : { input: { action: action as AutomationTargetAction, taskId } };
}

export interface AutomationDeps {
  readonly io: { out(text: string): void; err(text: string): void };
  readonly open: () => Promise<{
    runtime: ProcessContext;
    userId: string;
    close?: (() => void) | undefined;
  }>;
  readonly scheduler: (home: string, options: HealthOptions) => { detail: string };
  readonly now?: (() => number) | undefined;
  readonly alive?: ((pid: number) => boolean) | undefined;
}

const RECENT_RUNS = 5;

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

function unusableUserRemedy(userId: string): Remedy {
  return {
    what: `定时任务当前不可用：无法为用户「${userId}」读写定时任务。`,
    why: '定时任务的存放位置由用户名决定，而用户名要当作一段目录名——它不能为空、不能带首尾空白，也不能包含斜杠、反斜杠或控制字符。',
    next: '请执行 topos init 重新设置用户名后重试；也可以在执行命令前将环境变量 TOPOS_USER 设为一个可用的名称。',
  };
}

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
  readonly close?: (() => void) | undefined;
}

async function open(deps: AutomationDeps): Promise<Opened | null> {
  const { runtime, userId, close } = await deps.open();
  try {
    if (!isUsableAutomationUserId(userId)) {
      deps.io.err(remedyText(unusableUserRemedy(userId)));
      close?.();
      return null;
    }
    return {
      runtime,
      store: automationStoreFor(runtime, userId),
      userId,
      home: runtime.home,
      close,
    };
  } catch (error) {
    close?.();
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

function schedulerLineOf(deps: AutomationDeps, home: string): string {
  return `后台服务：${deps.scheduler(home, healthOptionsOf(deps)).detail}`;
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
    deps.io.err(remedyText(notFoundRemedy(taskId, opened.userId)));
    return EXIT_CODES.ERROR;
  }
  deps.io.out(`已删除定时任务「${taskId}」，它此后不会再被执行。`);
  return EXIT_CODES.OK;
}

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
    opened?.close?.();
  }
}

function schedulerStatus(
  home: string,
  options: HealthOptions,
  context: PluginCliCommandContext,
): { detail: string } {
  return automationSchedulerStatusOf(
    readHealth({
      path: daemonHeartbeatPath(home),
      nowEpochMs: options.nowEpochMs ?? context.now(),
      isProcessAlive: options.alive ?? context.isProcessAlive,
    }),
  );
}

async function executeAutomationCommand(context: PluginCliCommandContext): Promise<number> {
  const parsed = parseAutomationCommand(context.argv);
  if ('error' in parsed) {
    context.io.err(parsed.error);
    return EXIT_CODES.USAGE;
  }
  return automationCommand(parsed.input, {
    io: context.io,
    open: async () => ({ runtime: context.runtime, userId: context.userId }),
    scheduler: (home, options) => schedulerStatus(home, options, context),
    now: context.now,
    alive: context.isProcessAlive,
  });
}

/** 由统一 catalog 激活的顶层命令贡献。 */
export const automationCliCommand: PluginCliCommandContribution = cliCommandContribution({
  execute: executeAutomationCommand,
});
