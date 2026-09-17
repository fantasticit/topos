import { expect, it } from 'vitest';
import {
  interpretObservation,
  toolHeadline,
} from '@/features/external-agent/model/execution-log-observation.js';
import { toolSummaryOf } from '@/features/conversation/model/transcript/tool-input.js';

it.each([
  ['grep_search', { SearchPath: 'root', Query: 'needle' }, 'Grep', 'needle'],
  ['code_search', { Query: 'needle' }, 'Grep', 'needle'],
  ['find_by_name', { SearchDirectory: 'root', Pattern: '*.ts' }, 'Glob', '*.ts'],
  ['list_dir', { DirectoryPath: 'src' }, 'Glob', 'src'],
  ['write_to_file', { CodeContent: 'BODY', TargetFile: 'src/a.ts' }, 'Write', 'src/a.ts'],
  [
    'replace_file_content',
    { ReplacementContent: 'BODY', TargetFile: 'src/a.ts' },
    'Edit',
    'src/a.ts',
  ],
  [
    'multi_replace_file_content',
    { ReplacementChunks: [], TargetFile: 'src/a.ts' },
    'Edit',
    'src/a.ts',
  ],
  ['run_command', { Cwd: 'workspace', CommandLine: 'pnpm test' }, 'Bash', 'pnpm test'],
  ['view_file', { Description: 'BODY', AbsolutePath: 'src/a.ts' }, 'Read', 'src/a.ts'],
] as const)('%s 摘要按语义选取目标且保留原始参数', (name, parameters, canonical, expected) => {
  for (const input of [parameters, Object.fromEntries(Object.entries(parameters).reverse())]) {
    const actions = interpretObservation('antigravity', {
      event: 'step_update',
      step_update: {
        step_type: 'tool',
        state: 'DONE',
        step_index: 1,
        tool_name: name,
        tool_info: { parameters: input },
      },
    });
    const start = actions[0];
    if (start?.type !== 'tool-start') {
      throw new Error('缺少工具开始事件');
    }
    expect(start.name).toBe(canonical);
    expect(toolHeadline(start.name, start.input).hint).toBe(expected);
    expect(toolSummaryOf(start.name, start.input)).toBe(expected);
    expect(start.input.providerInput).toEqual(input);
  }
});

it.each(['write_to_file', 'run_command'])('%s 缺少目标字段时不拿正文或目录填摘要', (name) => {
  const actions = interpretObservation('antigravity', {
    event: 'step_update',
    step_update: {
      step_type: 'tool',
      state: 'ACTIVE',
      step_index: 2,
      tool_name: name,
      tool_info: { parameters: { CodeContent: 'BODY', Cwd: 'workspace' } },
    },
  });
  const start = actions[0];
  if (start?.type !== 'tool-start') {
    throw new Error('缺少工具开始事件');
  }
  expect(toolHeadline(start.name, start.input).hint).toBe('');
  expect(toolSummaryOf(start.name, start.input)).toBeUndefined();
});
