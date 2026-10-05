import { describe, expect, it } from 'vitest';

import { processIdentityOf, toolIdentityOf } from '@/shared/lib/agent-identity.js';
import { toolLabelOf } from '@/shared/lib/process-names.js';

const LEGACY_IDENTITIES = {
  blackboard_write: { tone: 'teal', icon: 'notebook-pen' },
  blackboard_read: { tone: 'teal', icon: 'notebook-pen' },
  team_start: { tone: 'teal', icon: 'users-round' },
  team_create: { tone: 'teal', icon: 'user-round-plus' },
  expert_create: { tone: 'teal', icon: 'bot' },
} as const;

describe('团队工具展示身份', () => {
  it('无回执的 v1 历史仍走五项 legacy fallback', () => {
    for (const [name, expected] of Object.entries(LEGACY_IDENTITIES)) {
      expect(toolLabelOf(name)).not.toBe(name);
      expect(toolIdentityOf(name)).toMatchObject(expected);
    }
  });

  it('行上的持久展示快照优先于同名工具的 legacy v1 fallback', () => {
    expect(
      processIdentityOf({
        kind: 'tool',
        name: 'team_start',
        uiPresentation: { title: '历史快照', tone: 'blue', icon: 'puzzle' },
      }),
    ).toEqual({ label: '历史快照', tone: 'blue', icon: 'puzzle' });
  });
});
