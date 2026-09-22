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
  const bridge = await options.openBridge?.(task, instruction, signal);
  try {
    const adapter = options.adapters[task.profile.provider];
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
    return await adapter.run({
      profile: task.profile,
      cwd: task.directory.cwd,
      prompt,
      preparePrompt,
      canRebuildContext: task.delivery === 'conversation' && options.contextPacket !== undefined,
      signal,
      emit,
      ...(task.providerSessionId === undefined ? {} : { sessionId: task.providerSessionId }),
      ...(task.access === undefined ? {} : { access: task.access }),
      ...(bridge === undefined ? {} : { bridge }),
    });
  } finally {
    await bridge?.close();
  }
}
