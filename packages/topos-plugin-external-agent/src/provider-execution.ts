import { isEngineProfile } from './engine/engines.js';
import type { ProviderEvent, ProviderResult } from './ports.js';
import type { SessionContinuity } from './context-packet.js';
import { prepareInstruction } from './task-input.js';
import type { TaskExecutionContext } from './task-execution.js';
import type { ExternalTask, TaskInstruction } from './task-types.js';

/** 桥接凭据只属于本轮；协作说明随实际输入持久化。 */
export async function executeProvider(
  context: TaskExecutionContext,
  getTask: () => ExternalTask,
  update: (task: ExternalTask) => void,
  instruction: TaskInstruction,
  signal: AbortSignal,
  emit: (event: ProviderEvent) => Promise<void>,
): Promise<ProviderResult> {
  const { options } = context;
  if (options.beforeInstruction) {
    update(await options.beforeInstruction(getTask(), instruction, signal));
  }
  const task = getTask();
  const adapter = options.adapters[task.profile.provider];
  const persistent = adapter.persistentSession?.(task.profile) === true;
  const bridge = persistent ? undefined : await options.openBridge?.(task, instruction, signal);
  try {
    const preparePrompt = async ({ continuity }: { continuity: SessionContinuity }) => {
      const prepared = await prepareInstruction(
        context,
        getTask(),
        instruction,
        continuity,
        bridge?.instructions,
      );
      update(prepared.task);
      return prepared.prompt;
    };
    const prompt = adapter.preparesSession ? '' : await preparePrompt({ continuity: 'unknown' });
    await options.audit(getTask(), 'external-agent.start', 'succeeded');
    const permission = options.permissionFor?.(getTask());
    return await adapter.run({
      profile: task.profile,
      cwd: task.directory.cwd,
      prompt,
      preparePrompt,
      // 引擎会话（用户裁决）：原生会话无法续接时同样用会话记录重建上下文、新建原生会话。
      canRebuildContext:
        (task.delivery === 'conversation' || isEngineProfile(task.profile)) &&
        options.contextPacket !== undefined,
      signal,
      emit,
      ...(task.providerSessionId === undefined ? {} : { sessionId: task.providerSessionId }),
      ...(persistent ? { sessionKey: task.id } : {}),
      ...(task.access === undefined ? {} : { access: task.access }),
      ...(bridge === undefined ? {} : { bridge }),
      ...(permission === undefined ? {} : { permission }),
    });
  } finally {
    await bridge?.close();
  }
}
