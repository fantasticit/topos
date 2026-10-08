import { describe, expect, it } from 'vitest';

import { processIdentityOf, toolIdentityOf } from '@/shared/lib/agent-identity.js';
import { toolLabelOf } from '@/shared/lib/process-names.js';

describe('上下文工具展示身份', () => {
  it('无回执时插件工具原样显示名字、退成通用扳手，不再走 v1 兜底表', () => {
    for (const name of ['blob_read']) {
      expect(toolLabelOf(name)).toBe(name);
      expect(toolIdentityOf(name)).toMatchObject({ tone: 'slate', icon: 'wrench' });
    }
  });

  it('行上的持久展示快照优先于 blob_read legacy v1 fallback', () => {
    expect(
      processIdentityOf({
        kind: 'tool',
        name: 'blob_read',
        uiPresentation: { title: '历史快照', tone: 'violet', icon: 'puzzle' },
      }),
    ).toEqual({ label: '历史快照', tone: 'violet', icon: 'puzzle' });
  });
});
