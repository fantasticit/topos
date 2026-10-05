import { describe, expect, it } from 'vitest';

import { processIdentityOf, toolIdentityOf } from '@/shared/lib/agent-identity.js';
import { toolLabelOf } from '@/shared/lib/process-names.js';

const LEGACY_IDENTITIES = {
  memory_write: { tone: 'teal', icon: 'database' },
  memory_search: { tone: 'teal', icon: 'database' },
  memory_update: { tone: 'teal', icon: 'square-pen' },
  memory_remove: { tone: 'teal', icon: 'eraser' },
} as const;

describe('Memory 工具展示身份', () => {
  it('无回执的 v1 历史仍走四项 legacy fallback', () => {
    for (const [name, expected] of Object.entries(LEGACY_IDENTITIES)) {
      expect(toolLabelOf(name)).not.toBe(name);
      expect(toolIdentityOf(name)).toMatchObject(expected);
    }
  });

  it('行上的持久展示快照优先于同名工具的 legacy v1 fallback', () => {
    expect(
      processIdentityOf({
        kind: 'tool',
        name: 'memory_search',
        uiPresentation: { title: '历史快照', tone: 'blue', icon: 'puzzle' },
      }),
    ).toEqual({ label: '历史快照', tone: 'blue', icon: 'puzzle' });
  });
});
