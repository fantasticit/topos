import { describe, expect, it } from 'vitest';

import { processIdentityOf, toolIdentityOf } from '@/shared/lib/agent-identity.js';
import { toolLabelOf } from '@/shared/lib/process-names.js';

const WORK_TOOL_NAMES = ['work_create', 'work_update', 'work_query', 'work_waive'] as const;

describe('工作项工具展示身份', () => {
  it('无回执时插件工具原样显示名字、退成通用扳手，不再走 v1 兜底表', () => {
    for (const name of WORK_TOOL_NAMES) {
      expect(toolLabelOf(name)).toBe(name);
      expect(toolIdentityOf(name)).toMatchObject({ tone: 'slate', icon: 'wrench' });
    }
  });

  it('行上的持久展示快照决定工具身份', () => {
    expect(
      processIdentityOf({
        kind: 'tool',
        name: 'work_query',
        uiPresentation: { title: '历史快照', tone: 'blue', icon: 'puzzle' },
      }),
    ).toEqual({ label: '历史快照', tone: 'blue', icon: 'puzzle' });
  });
});
