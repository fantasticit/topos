import { describe, expect, it } from 'vitest';

import { commandCapabilityOf } from '@/node/command-capability';

describe('命令能力的启动前判定', () => {
  it('受限模式按固定顺序报告沙箱与壳两个缺口', () => {
    expect(commandCapabilityOf({ sandboxUsable: false, shellFound: false })).toEqual({
      enabled: false,
      blocked: ['sandbox', 'shell'],
    });
  });

  it('完全访问模式不要求沙箱，但仍然要求壳', () => {
    expect(
      commandCapabilityOf({ sandboxUsable: false, shellFound: true, confinable: false }),
    ).toEqual({ enabled: true, blocked: [] });
    expect(
      commandCapabilityOf({ sandboxUsable: false, shellFound: false, confinable: false }),
    ).toEqual({ enabled: false, blocked: ['shell'] });
  });
});
