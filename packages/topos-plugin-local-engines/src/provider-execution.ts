import { isEngineProfile } from './engine/engines.js';
import type { ProviderEvent, ProviderResult } from './ports.js';
import type { SessionContinuity } from './context-packet.js';
import { prepareInstruction } from './task-input.js';
import type { TaskExecutionContext } from './task-execution.js';
import type { ExternalTask, TaskInstruction } from './task-types.js';

/** 本轮输入先完整持久化，再交给适配器执行。 */
export async function executeProvider(
  context: TaskExecutionContext,
  getTask: () => ExternalTask,
  update: (task: ExternalTask) => void,
  instruction: TaskInstruction,
  signal: AbortSignal,
  emit: (event: ProviderEvent) => Promise<void>,
): Promise<ProviderResult> {
  const { options } = context;
  const task = getTask();
  const adapter = options.adapters[task.profile.provider];
  const persistent = adapter.persistentSession?.(task.profile) === true;
  const preparePrompt = async ({ continuity }: { continuity: SessionContinuity }) => {
    const prepared = await prepareInstruction(context, getTask(), instruction, continuity);
    update(prepared.task);
    return prepared.prompt;
  };
  const prompt = adapter.preparesSession ? '' : await preparePrompt({ continuity: 'unknown' });
  await options.audit(getTask(), 'local-engines.start', 'succeeded');
  const permission = options.permissionFor?.(getTask());
  const tools = options.toolsFor?.(getTask(), instruction.id);
  // 插话只给常驻会话：每轮新起进程的那条路这一轮进行中接不住第二句。
  const steer = persistent ? options.steerFor?.(getTask()) : undefined;
  return await adapter.run({
    profile: task.profile,
    cwd: task.directory.cwd,
    prompt,
    preparePrompt,
    // 引擎会话（用户裁决）：原生会话无法续接时用会话记录重建上下文、新建原生会话。
    canRebuildContext: isEngineProfile(task.profile) && options.contextPacket !== undefined,
    signal,
    emit,
    ...(task.providerSessionId === undefined ? {} : { sessionId: task.providerSessionId }),
    ...(task.persona === undefined ? {} : { instructions: task.persona.instructions }),
    ...(persistent ? { sessionKey: task.id } : {}),
    ...(task.access === undefined ? {} : { access: task.access }),
    ...(permission === undefined ? {} : { permission }),
    ...(tools === undefined ? {} : { tools }),
    ...(steer === undefined ? {} : { steer }),
  });
}
