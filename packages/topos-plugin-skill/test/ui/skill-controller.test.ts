import { expect, it, vi } from 'vitest';
import { createSkillController } from '@/ui/skill-controller.js';

it('技能控制器独立加载、保存和安装后刷新，RPC严格属于插件', async () => {
  const call = vi.fn(async (method: string) => {
    if (method.endsWith('.list')) {
      return [{ name: 'sample' }];
    }
    if (method.endsWith('.read')) {
      return { body: '# sample' };
    }
    return { installed: ['sample'] };
  });
  const controller = createSkillController({ call }, 'w1');
  await controller.refresh();
  expect(controller.snapshot().skills).toEqual([{ name: 'sample' }]);
  expect(await controller.read('sample')).toBe('# sample');
  await controller.write('sample', '# updated');
  await controller.install({ kind: 'path', source: '/tmp/skills.zip', force: false });
  expect(call).toHaveBeenCalledWith('@topos/plugin-skill.write', {
    workspaceId: 'w1',
    name: 'sample',
    body: '# updated',
  });
  expect(call).toHaveBeenCalledWith('@topos/plugin-skill.install-dir', {
    source: '/tmp/skills.zip',
    force: false,
  });
  expect(call.mock.calls.filter(([method]) => method.endsWith('.list'))).toHaveLength(3);
  expect(call.mock.calls.every(([method]) => method.startsWith('@topos/plugin-skill.'))).toBe(true);
});
