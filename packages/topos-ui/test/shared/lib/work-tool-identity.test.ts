import { describe, expect, it } from 'vitest';

import { processIdentityOf, toolIdentityOf } from '@/shared/lib/agent-identity.js';
import { toolLabelOf } from '@/shared/lib/process-names.js';

const WORK_TOOL_NAMES = ['work_create', 'work_update', 'work_query', 'work_waive'] as const;

describe('工作项工具展示身份', () => {
  it('无回执的 v1 历史仍走四项 legacy fallback', () => {
    for (const name of WORK_TOOL_NAMES) {
      expect(toolLabelOf(name)).not.toBe(name);
      expect(toolIdentityOf(name)).toMatchObject({ tone: 'green', icon: 'list-checks' });
    }
  });

  it('行上的持久展示快照优先于同名工具的 legacy v1 fallback', () => {
    expect(
      processIdentityOf({
        kind: 'tool',
        name: 'work_query',
        uiPresentation: { title: '历史快照', tone: 'blue', icon: 'puzzle' },
      }),
    ).toEqual({ label: '历史快照', tone: 'blue', icon: 'puzzle' });
  });
});
