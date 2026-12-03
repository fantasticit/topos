import { expect, it, vi } from 'vitest';

const commands = vi.hoisted(() => [] as { method: string; params: Record<string, unknown> }[]);
const targets = vi.hoisted(() => ({ value: [] as { targetId: string; type: string }[] }));

vi.mock('@/chromium-pipe.js', () => ({
  launchChromium: async () => ({
    connected: true,
    close: () => undefined,
    onEvent: () => undefined,
    command: async (method: string, params: Record<string, unknown>) => {
      commands.push({ method, params });
      if (method === 'Target.getTargets') {
        return { targetInfos: targets.value };
      }
      if (method === 'Target.createTarget') {
        return { targetId: 'created' };
      }
      if (method === 'Target.attachToTarget') {
        return { sessionId: `session:${String(params.targetId)}` };
      }
      return {};
    },
  }),
}));

const { openBrowserBackend } = await import('@/backend.js');

it('接管启动时已有的页面，不再额外新建一个不受控的标签', async () => {
  commands.length = 0;
  targets.value = [
    { targetId: 'worker', type: 'service_worker' },
    { targetId: 'startup', type: 'page' },
  ];
  await openBrowserBackend('/bin/chromium', '/tmp/profile', () => undefined);
  expect(commands.some((entry) => entry.method === 'Target.createTarget')).toBe(false);
  expect(commands.find((entry) => entry.method === 'Target.attachToTarget')?.params.targetId).toBe(
    'startup',
  );
});

it('启动时还没有页面时才新建一个并接管它', async () => {
  commands.length = 0;
  targets.value = [];
  await openBrowserBackend('/bin/chromium', '/tmp/profile', () => undefined);
  expect(commands.filter((entry) => entry.method === 'Target.createTarget')).toHaveLength(1);
  expect(commands.find((entry) => entry.method === 'Target.attachToTarget')?.params.targetId).toBe(
    'created',
  );
});
