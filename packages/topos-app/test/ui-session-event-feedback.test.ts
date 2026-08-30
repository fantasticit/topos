import { expect, it, vi } from 'vitest';
import { createUiServices } from '@/ui-services.js';
import { createFakeHost } from '@/../test/fake-host.js';
it('公开服务里的插件监听器失败交给宿主错误出口，不阻断事件流', () => {
  const bridge = createFakeHost();
  const report = vi.fn();
  const services = createUiServices(bridge, () => undefined, report)('fixture');
  services.events!.subscribe('s', () => {
    throw Error('failed');
  });
  bridge.emit({
    type: 'frame',
    sessionId: 's',
    frame: {
      v: 1,
      runId: 'r',
      ts: 1,
      seq: 1,
      kind: 'event',
      event: { type: 'extension', namespace: 'fixture', payload: {} },
    },
  });
  expect(report).toHaveBeenCalledWith('fixture', expect.any(Error));
});
