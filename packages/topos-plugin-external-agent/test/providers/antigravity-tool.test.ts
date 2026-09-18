import { expect, it } from 'vitest';
import { createProviderPresentation } from '@/presentation.js';

it.each([
  ['run_command', { Cwd: 'workspace', CommandLine: 'pnpm test' }, 'Bash', { command: 'pnpm test' }],
  [
    'write_to_file',
    { CodeContent: 'BODY', TargetFile: 'src/a.ts' },
    'Write',
    { path: 'src/a.ts', file_path: 'src/a.ts' },
  ],
  ['view_file', { AbsolutePath: 'src/a.ts' }, 'Read', { path: 'src/a.ts', file_path: 'src/a.ts' }],
  [
    'replace_file_content',
    { TargetFile: 'src/a.ts' },
    'Edit',
    { path: 'src/a.ts', file_path: 'src/a.ts' },
  ],
] as const)('%s 的实际转录事件携带通用身份和摘要字段', (name, parameters, canonical, input) => {
  const mapper = createProviderPresentation('antigravity', 'turn');
  const result = mapper.observe({
    event: 'step_update',
    step_update: {
      step_index: 1,
      step_type: 'tool',
      state: 'DONE',
      tool_name: name,
      tool_info: { parameters },
    },
  });
  expect(result.events[0]).toMatchObject({
    type: 'tool.started',
    name: canonical,
    input: { ...input, providerInput: parameters },
  });
  expect(result.files).toEqual(['Write', 'Edit'].includes(canonical) ? ['src/a.ts'] : []);
});
