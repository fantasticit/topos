import { describe, expect, it } from 'vitest';

import { processIdentityOf, toolIdentityOf } from '@/shared/lib/agent-identity.js';
import { toolLabelOf } from '@/shared/lib/process-names.js';

const PLUGIN_TOOLS = ['synthetic_list', 'synthetic_load', 'synthetic_start'] as const;

describe('插件工具的展示身份只来自回执', () => {
  it('无回执时插件工具原样显示名字、退成通用扳手，不走任何兜底表', () => {
    for (const name of PLUGIN_TOOLS) {
      expect(toolLabelOf(name)).toBe(name);
      expect(toolIdentityOf(name)).toMatchObject({ tone: 'slate', icon: 'wrench' });
    }
  });

  it('行上的持久展示快照决定工具身份', () => {
    expect(
      processIdentityOf({
        kind: 'tool',
        name: 'synthetic_list',
        uiPresentation: { title: '历史快照', tone: 'blue', icon: 'puzzle' },
      }),
    ).toEqual({ label: '历史快照', tone: 'blue', icon: 'puzzle' });
  });
});
