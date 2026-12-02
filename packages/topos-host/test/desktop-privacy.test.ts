import { expect, it } from 'vitest';
import { dispatchControl } from '@/control.js';
import { withPreferenceHost } from '@test/preferences-fixture.js';

it('隐私遮罩跨窗口共享代际，恢复输入只消费一次，新窗口先读遮挡状态', async () => {
  await withPreferenceHost(async (host) => {
    const call = async (method: string, params = {}) => {
      const result = await dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params });
      if ('error' in result) {
        throw new Error(JSON.stringify(result.error));
      }
      return result.result;
    };
    await call('desktop.privacy.register', { windowId: 'one' });
    const covered = await call('desktop.privacy.cover');
    expect(covered).toMatchObject({ phase: 'covered' });
    expect(await call('desktop.privacy.register', { windowId: 'two' })).toMatchObject({
      phase: 'covered',
      windows: ['one', 'two'],
    });
    expect(
      await call('desktop.privacy.input', { trusted: false, intentional: true }),
    ).toMatchObject({ snapshot: { phase: 'covered' }, consumed: false });
    expect(await call('desktop.privacy.input', { trusted: true, intentional: true })).toMatchObject(
      { snapshot: { phase: 'visible' }, consumed: true },
    );
    expect(await call('desktop.privacy.input', { trusted: true, intentional: true })).toMatchObject(
      { consumed: false },
    );
  });
});
