import { expect, it } from 'vitest';
import { dispatchControl } from '@/control.js';
import { withPreferenceHost } from '@test/preferences-fixture.js';
it('R35 无偏好记录的真实控制入口经 JSON 往返仍返回完整默认值', async () => {
  await withPreferenceHost(async (host) => {
    const answer = await dispatchControl(host, {
      jsonrpc: '2.0',
      id: 1,
      method: 'task-island.preferences.get',
    });
    const received = JSON.parse(JSON.stringify(answer));
    expect(received).toMatchObject({
      jsonrpc: '2.0',
      id: 1,
      result: { schemaVersion: 1, enabled: false, position: 'top', display: 'main' },
    });
  });
});
