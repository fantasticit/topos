import { describe, expect, it } from 'vitest';

import { processIdentityOf, toolIdentityOf } from '@/shared/lib/agent-identity.js';
import { toolLabelOf } from '@/shared/lib/process-names.js';

describe('上下文工具展示身份', () => {
  it('无回执的 v1 历史仍走 blob_read legacy fallback', () => {
    expect(toolLabelOf('blob_read')).not.toBe('blob_read');
    expect(toolIdentityOf('blob_read')).toMatchObject({ tone: 'blue', icon: 'paperclip' });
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
