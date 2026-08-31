import { expect, it, vi } from 'vitest';
import { createExpertController } from '@/ui/expert-controller.js';

it('专家正文读写保留显式工作区，未提供时不伪造作用域', async () => {
  const call = vi.fn(async () => ({ body: '{"name":"a"}' }));
  await createExpertController({ call }).read('a');
  expect(call).toHaveBeenLastCalledWith('@topos/plugin-subagent.expert-read', { name: 'a' });
  const scoped = createExpertController({ call }, 'w');
  await scoped.write('a', '{}');
  expect(call).toHaveBeenLastCalledWith('@topos/plugin-subagent.expert-write', {
    name: 'a',
    workspaceId: 'w',
    body: '{}',
  });
});
