import { expect, it } from 'vitest';
import { userDocKey } from '@topos/core';
import { withLocalHost } from '@/../test/local-host-fixture.js';
import {
  readLogPolicy,
  updateLogPolicy,
  recordDiagnosticActivity,
} from '@/diagnostics/log-policy.js';

it('调试仅记录当前用户白名单数值，缺异常观测时拒绝启用崩溃准备', async () => {
  await withLocalHost(async (host) => {
    expect((await readLogPolicy(host)).desired.debugEnabled).toBe(false);
    await expect(
      updateLogPolicy(host, { debugEnabled: true, prepareAfterCrash: true }),
    ).rejects.toMatchObject({ code: 'CRASH_OBSERVATION_UNAVAILABLE' });
    expect((await readLogPolicy(host)).desired.debugEnabled).toBe(false);
    await updateLogPolicy(host, { debugEnabled: true, prepareAfterCrash: false });
    await recordDiagnosticActivity(host, 'prepared', 10);
    const text = await host.process.docs.read(
      userDocKey(host.userId, 'desktop-diagnostics-events.json'),
    );
    expect(JSON.parse(text!).entries).toEqual([
      expect.objectContaining({ code: 'prepared', bytes: 10 }),
    ]);
    await updateLogPolicy(host, { debugEnabled: false, prepareAfterCrash: false });
    await recordDiagnosticActivity(host, 'exported', 20);
    expect(
      await host.process.docs.read(userDocKey(host.userId, 'desktop-diagnostics-events.json')),
    ).toBe(text);
  });
});
