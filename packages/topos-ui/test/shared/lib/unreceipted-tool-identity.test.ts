import { describe, expect, it } from 'vitest';

import { processIdentityOf, toolIdentityOf } from '@/shared/lib/agent-identity.js';
import { toolLabelOf } from '@/shared/lib/process-names.js';

const TOOL_NAMES = [
  'fixture_board_write',
  'fixture_board_read',
  'fixture_start',
  'fixture_create',
  'fixture_profile_create',
] as const;

describe('无回执的插件工具展示身份（中性合成工具名）', () => {
  it('无回执时插件工具原样显示名字、退成通用扳手，不再走 v1 兜底表', () => {
    for (const name of TOOL_NAMES) {
      expect(toolLabelOf(name)).toBe(name);
      expect(toolIdentityOf(name)).toMatchObject({ tone: 'slate', icon: 'wrench' });
    }
  });

  it('行上的持久展示快照决定工具身份', () => {
    expect(
      processIdentityOf({
        kind: 'tool',
        name: 'fixture_start',
        uiPresentation: { title: '历史快照', tone: 'blue', icon: 'puzzle' },
      }),
    ).toEqual({ label: '历史快照', tone: 'blue', icon: 'puzzle' });
  });
});
