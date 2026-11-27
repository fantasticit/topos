import type { AgentConfig } from '@topos/core';
import type { ToposHost } from './host.js';
import { builtinToolFinalizer, builtinToolSelection } from './builtin-tools.js';
import { readTaskPreferenceSnapshot } from './task-preferences-snapshot.js';
import { DEFAULT_TASK_PREFERENCES, taskPreferenceText } from './task-preferences.js';

export async function withPreferenceWiring(
  host: ToposHost,
  workspaceId: string,
  sessionId: string,
  wiring: Partial<AgentConfig>,
): Promise<Partial<AgentConfig>> {
  const snapshot = await readTaskPreferenceSnapshot(host, workspaceId, sessionId);
  const text = taskPreferenceText(snapshot?.value ?? DEFAULT_TASK_PREFERENCES);
  if (Object.hasOwn(wiring.promptContext?.vars ?? {}, 'userTaskPreferences')) {
    throw new Error('PLATFORM_PROMPT_VAR_SHADOWED');
  }
  return {
    ...wiring,
    toolFinalizers: [
      ...(wiring.toolFinalizers ?? []),
      builtinToolFinalizer(await builtinToolSelection(host, workspaceId)),
    ],
    promptContext: {
      ...wiring.promptContext,
      vars: { ...wiring.promptContext?.vars, userTaskPreferences: text },
    },
  };
}
