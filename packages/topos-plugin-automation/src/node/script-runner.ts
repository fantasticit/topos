import { createHash } from 'node:crypto';
import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { ControlError } from '@topos/core/plugin-control';
import {
  scopedDocuments,
  type PluginControlContext,
  type PluginProcessTaskAccess,
  type PluginWorkspaceAccess,
} from '@topos/plugin-node-api';
import type { ProcessContext } from '@topos/core';
import type { AutomationTask, ScheduleWindow } from '../index.js';
import type { LocalScript } from '../execution-config.js';
import { automationStoreFor } from './host-state.js';
export interface ScriptContext {
  runtime: ProcessContext;
  userId: string;
  processTasks?: PluginProcessTaskAccess | undefined;
  workspace?: PluginWorkspaceAccess | undefined;
}
export interface ScriptResult {
  taskId: string;
  windowKey: string;
  state: 'running' | 'succeeded' | 'failed' | 'skipped' | 'cancelled' | 'blocked' | 'interrupted';
  output: string;
  exitCode?: number | null;
}
const active = new WeakMap<
  ProcessContext,
  Map<
    string,
    {
      userId: string;
      taskId: string;
      controller: AbortController;
      settled: Promise<void>;
      result: Promise<ScriptResult>;
    }
  >
>();
export const executionId = (key: string) => createHash('sha256').update(key).digest('hex');
function records(c: ScriptContext) {
  return scopedDocuments<ScriptResult>(
    { home: c.runtime.home, runtime: c.runtime, userId: c.userId },
    'automation-execution',
  );
}
export async function cancelScriptRuns(
  c: Pick<ScriptContext, 'runtime' | 'userId'>,
  taskId?: string,
) {
  const pending: Promise<void>[] = [];
  for (const run of active.get(c.runtime)?.values() ?? []) {
    if (run.userId === c.userId && (taskId === undefined || run.taskId === taskId)) {
      run.controller.abort();
      pending.push(run.settled);
    }
  }
  await Promise.all(pending);
}
async function execute(
  c: ScriptContext,
  workspaceId: string,
  script: LocalScript,
  signal: AbortSignal,
  syntax: boolean,
): Promise<{ code: number | null; output: string }> {
  if (c.processTasks === undefined || c.workspace === undefined) {
    throw new ControlError('EXECUTION_UNAVAILABLE', '本机脚本执行能力不可用，请检查执行授权。');
  }
  signal.throwIfAborted();
  const root = await realpath(await c.workspace.rootOf(workspaceId));
  const file = await realpath(path.resolve(root, script.path));
  if (!file.startsWith(root + path.sep) || !(await stat(file)).isFile()) {
    throw new ControlError('ACCESS_DENIED', '脚本不在当前授权工作区内，请重新选择。');
  }
  const attachment = await c.processTasks.open({ workspaceId, operationId: crypto.randomUUID() });
  let output = '';
  let child: Awaited<ReturnType<typeof attachment.processes.launch>> | undefined;
  const deadline = AbortSignal.timeout(script.timeoutMs);
  const combined = AbortSignal.any([signal, deadline]);
  const abort = () => {
    void child?.stop();
  };
  combined.addEventListener('abort', abort, { once: true });
  try {
    const decoder = new StringDecoder('utf8');
    const append = (bytes: Uint8Array) => {
      output = (output + decoder.write(Buffer.from(bytes))).slice(-65536);
    };
    child = await attachment.processes.launch({
      requestId: 'local-scripts',
      executableId: script.runtime === 'node' ? 'script-node' : 'script-sh',
      args: [
        ...(syntax ? [script.runtime === 'node' ? '--check' : '-n'] : []),
        file,
        ...(syntax ? [] : script.args),
      ],
      inheritEnvKeys: ['PATH', 'LANG'],
      cwdKind: 'workspace',
      cwdReference: attachment.processes.workspaceCwd,
      network: false,
      gui: false,
      signals: ['terminate'],
      readyDeadlineMs: 5000,
      health: 'process',
      restart: { maxAttempts: 0, windowMs: 60000 },
      stdout: append,
      stderr: append,
    });
    if (combined.aborted) {
      await child.stop();
    }
    const exit = await child.exited;
    combined.throwIfAborted();
    return { code: exit.code, output };
  } finally {
    combined.removeEventListener('abort', abort);
    await attachment.close();
  }
}
async function pipeline(
  c: ScriptContext,
  task: AutomationTask,
  signal: AbortSignal,
): Promise<Omit<ScriptResult, 'taskId' | 'windowKey'>> {
  const workspaceId = task.workspaceId;
  if (workspaceId === undefined) {
    throw new ControlError('WORKSPACE_UNAVAILABLE', '脚本自动化需要有效工作区。');
  }
  if (task.precheck !== undefined) {
    const syntax = await execute(c, workspaceId, task.precheck, signal, true);
    if (syntax.code !== 0) {
      return { state: 'blocked', output: syntax.output, exitCode: syntax.code };
    }
    const precheck = await execute(c, workspaceId, task.precheck, signal, false);
    if (precheck.code === 2) {
      return { state: 'skipped', output: precheck.output, exitCode: 2 };
    }
    if (precheck.code !== 0) {
      return { state: 'blocked', output: precheck.output, exitCode: precheck.code };
    }
  }
  if (task.execution === undefined) {
    return { state: 'succeeded', output: '' };
  }
  const result = await execute(c, workspaceId, task.execution.script, signal, false);
  return {
    state: result.code === 0 ? 'succeeded' : 'failed',
    output: result.output,
    exitCode: result.code,
  };
}
export async function runScriptTask(
  c: ScriptContext,
  task: AutomationTask,
  window: ScheduleWindow,
): Promise<ScriptResult> {
  const id = executionId(window.idempotencyKey);
  const runs = active.get(c.runtime) ?? new Map();
  active.set(c.runtime, runs);
  const key = `${c.userId}\0${id}`;
  const existing = runs.get(key);
  if (existing !== undefined) {
    return existing.result;
  }
  const controller = new AbortController();
  let release!: () => void;
  const settled = new Promise<void>((resolve) => {
    release = resolve;
  });
  const result = performScriptTask(c, task, window, controller).finally(() => {
    runs.delete(key);
    release();
  });
  runs.set(key, { userId: c.userId, taskId: task.taskId, controller, settled, result });
  return result;
}
async function performScriptTask(
  c: ScriptContext,
  task: AutomationTask,
  window: ScheduleWindow,
  controller: AbortController,
): Promise<ScriptResult> {
  const id = executionId(window.idempotencyKey);
  const store = records(c);
  const previous = await store.read(id);
  if (previous !== null) {
    if (previous.value.taskId !== task.taskId) {
      throw new ControlError('SCOPE_MISMATCH', '执行窗口不属于当前自动化。');
    }
    return {
      ...previous.value,
      state: previous.value.state === 'running' ? 'interrupted' : previous.value.state,
    };
  }
  const initial: ScriptResult = {
    taskId: task.taskId,
    windowKey: window.idempotencyKey,
    state: 'running',
    output: '',
  };
  await store.write(id, 0, initial);
  let result: ScriptResult;
  try {
    result = { ...initial, ...(await pipeline(c, task, controller.signal)) };
  } catch {
    result = { ...initial, state: controller.signal.aborted ? 'cancelled' : 'failed' };
  }
  await store.write(id, 1, result);
  if (task.execution !== undefined || result.state !== 'succeeded') {
    await automationStoreFor({ process: c.runtime, userId: c.userId }).appendRun({
      task,
      windowKey: window.idempotencyKey,
      status: summaryStatus(result.state),
      detail: SCRIPT_DETAILS[result.state],
    });
  }
  return result;
}
export async function readScriptRun(c: PluginControlContext, windowKey: string) {
  const id = executionId(windowKey);
  const store = scopedDocuments<ScriptResult>(c, 'automation-execution');
  const record = await store.read(id);
  if (record === null) {
    return null;
  }
  return {
    ...record,
    value: {
      ...record.value,
      state:
        record.value.state === 'running' && !active.get(c.runtime!)?.has(`${c.userId}\0${id}`)
          ? 'interrupted'
          : record.value.state,
    },
  };
}

function summaryStatus(state: ScriptResult['state']): 'succeeded' | 'skipped' | 'failed' {
  if (state === 'succeeded' || state === 'skipped') {
    return state;
  }
  return 'failed';
}

const SCRIPT_DETAILS: Record<ScriptResult['state'], string> = {
  running: '本机脚本正在执行。',
  interrupted: '上次本机脚本运行已中断，请检查结果后手动重试。',
  succeeded: '本机脚本执行已完成。',
  failed: '本机脚本执行未完成，请检查执行记录与脚本配置。',
  skipped: '前置检查决定跳过本轮。',
  cancelled: '本机脚本运行已取消。',
  blocked: '前置检查未通过，本轮没有执行。',
};
