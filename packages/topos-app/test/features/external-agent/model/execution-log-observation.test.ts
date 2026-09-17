import { expect, it } from 'vitest';
import { interpretObservation } from '@/features/external-agent/model/execution-log-observation.js';

it.each([false, true])('Antigravity 工具结果映射到日志闭环，失败状态为 %s', (failed) => {
  const result = interpretObservation('antigravity', {
    event: 'step_update',
    step_update: {
      step_index: 3,
      step_type: 'tool',
      state: failed ? 'ERROR' : 'DONE',
      tool_name: 'run_command',
      tool_info: {
        parameters: { CommandLine: 'git status' },
        output: 'OUTPUT',
        ...(failed ? { error: { message: 'FAILED' } } : {}),
      },
    },
  });
  expect(result).toEqual([
    {
      type: 'tool-start',
      callId: 'agy-3',
      name: 'Bash',
      input: { command: 'git status', providerInput: { CommandLine: 'git status' } },
    },
    { type: 'tool-end', callId: 'agy-3', failed, text: 'OUTPUT' },
  ]);
  expect(interpretObservation('antigravity', { event: 'future' })).toEqual([]);
});
