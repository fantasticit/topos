import { PREFERENCE_METHODS, terminalPreferences, resolveShell } from './preferences.js';
import { randomUUID } from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';
import { ControlError, requiredString } from '@topos/core/plugin-control';
import {
  controlContribution,
  scopedDocuments,
  type DuplexProcess,
  type PluginControlContext,
} from '@topos/plugin-node-api';

export const TERMINAL_METHODS = [
  ...PREFERENCE_METHODS,
  'terminal.open',
  'terminal.list',
  'terminal.read',
  'terminal.write',
  'terminal.resize',
  'terminal.interrupt',
  'terminal.close',
] as const;
interface Descriptor {
  id: string;
  generation: string;
  workspaceId: string;
  sessionId: string;
  requestId: string;
  shellId?: string;
  fallback?: boolean;
  state: 'starting' | 'running' | 'exited' | 'failed' | 'interrupted';
  closed?: boolean;
  exitCode?: number | null;
  failureReason?: string;
  failureKind?: string;
}
interface Entry {
  descriptor: Descriptor;
  child?: DuplexProcess;
  close(): Promise<void>;
  sequence: number;
  chunks: { sequence: number; text: string }[];
}
function count(value: unknown): number {
  if (!Number.isSafeInteger(value) || Number(value) < 1 || Number(value) > 1000) {
    throw new ControlError('INVALID_PARAMS', '终端尺寸必须是 1 至 1000 的整数。');
  }
  return Number(value);
}
function scoped(context: PluginControlContext) {
  return scopedDocuments<Descriptor>(context, 'terminal-sessions');
}
type OwnerRegistry = WeakMap<object, Map<string, Map<string, Promise<Entry>>>>;
function entries(owners: OwnerRegistry, context: PluginControlContext) {
  if (context.runtime === undefined || context.userId === undefined) {
    throw new ControlError('SCOPE_UNAVAILABLE', '当前终端作用域不可用，请重新打开任务。');
  }
  const users: Map<string, Map<string, Promise<Entry>>> = owners.get(context.runtime) ?? new Map();
  owners.set(context.runtime, users);
  const found: Map<string, Promise<Entry>> = users.get(context.userId) ?? new Map();
  users.set(context.userId, found);
  return found;
}

function terminalOutput(entry: Entry) {
  const decoder = new StringDecoder('utf8');
  return (bytes: Uint8Array) => {
    const text = decoder.write(Buffer.from(bytes));
    if (!text) {
      return;
    }
    entry.chunks.push({ sequence: ++entry.sequence, text });
    while (
      entry.chunks.length > 256 ||
      Buffer.byteLength(entry.chunks.map((x) => x.text).join('')) > 256 * 1024
    ) {
      entry.chunks.shift();
    }
  };
}

const PROCESS_FAILURE_REASON = '终端进程意外结束，请重试以重新启动终端。';

function terminalFailureReason(error: unknown) {
  const code = error instanceof Error ? (error as NodeJS.ErrnoException).code : undefined;
  const message = error instanceof Error ? error.message : '';
  const reasons: Record<string, [string, string]> = {
    'grant-missing-or-revoked': ['authorization', '命令执行授权已失效，请重新授权后重试。'],
    PTY_COMPONENT_NOT_EXECUTABLE: [
      'component-not-executable',
      '终端组件缺少执行权限，请重新安装依赖或重新打包。',
    ],
    PTY_COMPONENT_MISSING: ['component-missing', '终端组件缺失，请重新安装依赖或重新打包。'],
    PROCESS_CWD_UNAVAILABLE: ['workspace', '工作区目录不可用，请确认目录存在且有访问权限后重试。'],
    'cwd-resolution-failed': ['workspace', '工作区目录不可用，请确认目录存在且有访问权限后重试。'],
    'cwd-resolution-unavailable': ['workspace', '工作区目录不可用，请重新打开工作区后重试。'],
    PROCESS_EXECUTABLE_UNAVAILABLE: ['shell', '未找到可用的命令解释器，请安装后重新检测。'],
    'executable-resolution-failed': [
      'shell',
      '命令解释器不可用，请确认已安装且有执行权限后重新检测。',
    ],
    SHELL_UNAVAILABLE: ['shell', '未找到可用的命令解释器，请安装后重新检测。'],
    PROCESS_EXITED: ['process', PROCESS_FAILURE_REASON],
  };
  const [failureKind, failureReason] =
    reasons[code ?? ''] ??
    (message.includes('grant-missing-or-revoked')
      ? reasons['grant-missing-or-revoked']!
      : ['unknown', '终端启动失败，请重试；如问题持续，请重新打开工作区。']);
  return { failureKind, failureReason };
}

async function openTerminal(
  context: PluginControlContext,
  params: Record<string, unknown>,
): Promise<Entry> {
  const workspaceId = requiredString(params, 'workspaceId');
  const sessionId = requiredString(params, 'sessionId');
  const requestId = requiredString(params, 'requestId');
  const columns = count(params.columns);
  const rows = count(params.rows);
  if (
    context.processTasks === undefined ||
    !(await context.sessions?.exists?.(workspaceId, sessionId))
  ) {
    throw new ControlError(
      'TERMINAL_UNAVAILABLE',
      '本机任务或执行能力不可用，请检查任务与执行授权。',
    );
  }
  const store = scoped(context);
  const descriptor: Descriptor = {
    id: randomUUID(),
    generation: randomUUID(),
    workspaceId,
    sessionId,
    requestId,
    state: 'starting',
  };
  await store.write(descriptor.id, 0, descriptor);
  let attachment: Awaited<ReturnType<typeof context.processTasks.open>> | undefined;
  let closing: Promise<void> | undefined;
  let settled: Promise<void> = Promise.resolve();
  let attachmentClosed: Promise<void> | undefined;
  const closeAttachment = () => (attachmentClosed ??= attachment?.close() ?? Promise.resolve());
  const entry: Entry = {
    descriptor,
    sequence: 0,
    chunks: [],
    close() {
      closing ??= (async () => {
        await entry.child?.stop();
        await settled;
        await closeAttachment();
      })();
      return closing;
    },
  };
  const output = terminalOutput(entry);
  try {
    attachment = await context.processTasks.open({ workspaceId, operationId: descriptor.id });
    const shell = await resolveShell(context);
    descriptor.shellId = shell.id;
    descriptor.fallback = shell.fallback;
    entry.child = await attachment.processes.launch({
      requestId: 'interactive',
      executableId: `shell-${shell.id}`,
      args: [],
      inheritEnvKeys: ['PATH', 'LANG'],
      cwdKind: 'workspace',
      cwdReference: attachment.processes.workspaceCwd,
      network: false,
      gui: false,
      signals: ['terminate', 'interrupt'],
      readyDeadlineMs: 5000,
      health: 'process',
      restart: { maxAttempts: 0, windowMs: 60000 },
      stdout: output,
      stderr: output,
      pty: { columns, rows },
    });
    descriptor.state = 'running';
    await store.write(descriptor.id, 1, descriptor);
    settled = entry.child.exited
      .then(async (exit) => {
        descriptor.state = 'exited';
        if (exit.error || exit.signal) {
          descriptor.state = closing ? 'interrupted' : 'failed';
        }
        if (descriptor.state === 'failed') {
          descriptor.failureKind = 'process';
          descriptor.failureReason = PROCESS_FAILURE_REASON;
        }
        descriptor.exitCode = exit.code;
        await store.write(descriptor.id, 2, descriptor);
      })
      .catch(async () => {
        descriptor.state = 'failed';
        descriptor.failureReason = '终端状态保存失败，请重新打开任务后重试。';
        await store.write(descriptor.id, 2, descriptor);
      })
      .finally(closeAttachment)
      .catch(() => undefined);
    return entry;
  } catch (error) {
    descriptor.state = 'failed';
    Object.assign(descriptor, terminalFailureReason(error));
    // 先记录失败，即使附件回收失败也不能让描述符永久停在 starting。
    await store.write(descriptor.id, 1, descriptor);
    await closeAttachment().catch(() => undefined);
    return entry;
  }
}

async function actOnTerminal(entry: Entry, method: string, params: Record<string, unknown>) {
  if (method === 'terminal.read') {
    const after = typeof params.afterSequence === 'number' ? params.afterSequence : 0;
    return {
      ...entry.descriptor,
      chunks: entry.chunks.filter((x) => x.sequence > after),
      sequence: entry.sequence,
      gap: after < (entry.chunks[0]?.sequence ?? 1) - 1,
    };
  }
  if (entry.descriptor.state !== 'running') {
    throw new ControlError('PROCESS_CLOSED', '终端进程已结束，请新建终端后重试。');
  }
  if (method === 'terminal.write') {
    if (typeof params.text !== 'string' || params.text.length === 0) {
      throw new ControlError('INVALID_PARAMS', '终端输入必须是非空字符串。');
    }
    await entry.child!.write(params.text);
  } else if (method === 'terminal.resize') {
    entry.child!.resize!(count(params.columns), count(params.rows));
  } else if (method === 'terminal.interrupt') {
    entry.child!.interrupt!();
  } else {
    throw new ControlError('UNKNOWN_METHOD', '终端操作不可用。');
  }
  return { ...entry.descriptor };
}
function assertTerminalScope(descriptor: Descriptor | undefined, params: Record<string, unknown>) {
  if (
    descriptor === undefined ||
    descriptor.workspaceId !== params.workspaceId ||
    descriptor.sessionId !== params.sessionId
  ) {
    throw new ControlError('NOT_FOUND', '终端不属于当前任务，请重新打开。');
  }
  if (descriptor.generation !== params.generation) {
    throw new ControlError('STALE_GENERATION', '终端已重新启动，请刷新后重试。');
  }
}
async function closeTerminal(
  context: PluginControlContext,
  params: Record<string, unknown>,
  entry?: Entry,
): Promise<Descriptor> {
  const store = scoped(context);
  const id = requiredString(params, 'id');
  // 活实例先等待退出落盘，避免关闭事实被退出回调覆盖。
  await entry?.close();
  for (;;) {
    const document = await store.read(id);
    assertTerminalScope(document?.value, params);
    const descriptor = document!.value;
    if (!(await context.sessions?.exists?.(descriptor.workspaceId, descriptor.sessionId))) {
      throw new ControlError('ACCESS_DENIED', '任务访问已失效，终端已关闭。');
    }
    if (descriptor.closed) {
      return { ...descriptor };
    }
    const closed = { ...descriptor, closed: true };
    try {
      await store.write(id, document!.revision, closed);
      if (entry) {
        entry.descriptor = closed;
      }
      return { ...closed };
    } catch (error) {
      if (!(error instanceof ControlError) || error.code !== 'REVISION_CONFLICT') {
        throw error;
      }
      // 并发关闭重新读取并校验身份；其他错误保持原有失败语义。
    }
  }
}
export function createTerminalControl() {
  const owners = new WeakMap<object, Map<string, Map<string, Promise<Entry>>>>();
  return controlContribution(
    TERMINAL_METHODS,
    async (context, method, params) => {
      context.userScope?.assertActive();
      context.signal?.throwIfAborted();
      if (PREFERENCE_METHODS.includes(method as (typeof PREFERENCE_METHODS)[number])) {
        return terminalPreferences(context, method, params);
      }
      const owned = entries(owners, context);
      if (method === 'terminal.list') {
        return Promise.all(
          (await scoped(context).list())
            .filter(({ document }) => !document.value.closed)
            .map(async ({ document }) => {
              const live = await owned.get(document.value.requestId);
              return (
                (live?.descriptor.id === document.value.id ? live.descriptor : undefined) ?? {
                  ...document.value,
                  state: ['starting', 'running'].includes(document.value.state)
                    ? 'interrupted'
                    : document.value.state,
                }
              );
            }),
        );
      }
      if (method === 'terminal.open') {
        const requestId = requiredString(params, 'requestId');
        let pending = owned.get(requestId);
        if (pending === undefined) {
          const live = await Promise.all(owned.values());
          if (
            live.filter((x) => ['starting', 'running'].includes(x.descriptor.state)).length >= 16 ||
            owned.size >= 1024
          ) {
            throw new ControlError(
              'LIMIT_EXCEEDED',
              '终端数量已达到上限，请关闭终端或重新打开任务后重试。',
            );
          }
          pending = openTerminal(context, params);
          owned.set(requestId, pending);
          pending.catch(() => owned.delete(requestId));
        }
        const entry = await pending;
        if (
          entry.descriptor.workspaceId !== params.workspaceId ||
          entry.descriptor.sessionId !== params.sessionId
        ) {
          throw new ControlError('SCOPE_MISMATCH', '请求与原任务不匹配，请重新打开终端。');
        }
        return { ...entry.descriptor };
      }
      const entry = (await Promise.all(owned.values())).find((x) => x.descriptor.id === params.id);
      if (entry === undefined && method === 'terminal.close') {
        return closeTerminal(context, params);
      }
      assertTerminalScope(entry?.descriptor, params);
      if (entry === undefined) {
        throw new ControlError('NOT_FOUND', '终端不属于当前任务，请重新打开。');
      }
      if (
        !(await context.sessions?.exists?.(
          entry.descriptor.workspaceId,
          entry.descriptor.sessionId,
        ))
      ) {
        await entry.close();
        throw new ControlError('ACCESS_DENIED', '任务访问已失效，终端已关闭。');
      }
      if (method === 'terminal.close') {
        return closeTerminal(context, params, entry);
      }
      if (entry.descriptor.closed) {
        throw new ControlError('PROCESS_CLOSED', '终端进程已结束，请新建终端后重试。');
      }
      return actOnTerminal(entry, method, params);
    },
    { dataScope: 'user' },
  );
}
