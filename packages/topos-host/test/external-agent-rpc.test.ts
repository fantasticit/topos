import { expect, it } from 'vitest';

import { externalSelectionOf } from '@/external-agent-rpc.js';

it('执行引擎选择只认「不给」与 topos 两种不选，其余形状一律当调用方出错', () => {
  expect(externalSelectionOf(undefined)).toBeUndefined();
  expect(externalSelectionOf('topos')).toBeUndefined();
  expect(externalSelectionOf({ agent: 'codex', project: 'project-dir' })).toEqual({
    agent: 'codex',
    project: 'project-dir',
  });
  // 'codex' 这类裸字符串从前会被当成"不选"静默放过，而用户选的正是那一位。
  expect(() => externalSelectionOf('codex')).toThrow();
  expect(() => externalSelectionOf([{ agent: 'codex', project: 'project-dir' }])).toThrow();
  expect(() => externalSelectionOf(null)).toThrow();
  // 两项缺一不可：只有 agent 没有目录，起来之后不知道在哪儿跑。
  expect(() => externalSelectionOf({ agent: 'codex' })).toThrow();
  expect(() => externalSelectionOf({ project: 'project-dir' })).toThrow();
});
