import { describe, expect, it } from 'vitest';

import { processIdentityOf, toolIdentityOf } from '@/shared/lib/agent-identity.js';
import { toolLabelOf } from '@/shared/lib/process-names.js';

describe('桌面宠物工具展示身份', () => {
  it('无回执的 v1 历史仍走安装工具 legacy fallback', () => {
    const name = 'desktop_pet_install';

    expect(toolLabelOf(name)).not.toBe(name);
    expect(toolIdentityOf(name)).toMatchObject({ tone: 'violet', icon: 'package-check' });
  });

  it('行上的持久展示快照优先于安装工具的 legacy v1 fallback', () => {
    expect(
      processIdentityOf({
        kind: 'tool',
        name: 'desktop_pet_install',
        uiPresentation: { title: '历史快照', tone: 'blue', icon: 'puzzle' },
      }),
    ).toEqual({ label: '历史快照', tone: 'blue', icon: 'puzzle' });
  });
});
