import { expect, it, vi } from 'vitest';
import { createSkillController, owner } from '@/ui/skill-controller.js';

it('读取正文携带插件归属、名称和工作区，正文原样返回', async () => {
  const call = vi.fn(async () => ({ body: '# 技能' }));
  expect(await createSkillController({ call }, 'w1').read('research')).toBe('# 技能');
  expect(call).toHaveBeenCalledWith(`${owner}.read`, { name: 'research', workspaceId: 'w1' });
});
it('读取失败或响应缺失正文时拒绝，不伪造空正文', async () => {
  await expect(
    createSkillController(
      {
        call: async () => {
          throw new Error('资产不存在');
        },
      },
      'w1',
    ).read('missing'),
  ).rejects.toThrow();
  await expect(
    createSkillController({ call: async () => ({}) }, 'w1').read('missing'),
  ).rejects.toThrow();
});
it('保存仅写入当前工作区，完成后重新读取清单', async () => {
  const call = vi.fn(async (method: string) => (method.endsWith('.list') ? [] : {}));
  await createSkillController({ call }, 'w1').write('research', '# 新正文');
  expect(call.mock.calls.map(([method]) => method)).toEqual([`${owner}.write`, `${owner}.list`]);
  expect(call).toHaveBeenCalledWith(`${owner}.write`, {
    name: 'research',
    body: '# 新正文',
    workspaceId: 'w1',
  });
});
it('没有指定工作区时不发送空的工作区字段', async () => {
  const call = vi.fn(async (method: string) => (method.endsWith('.list') ? [] : {}));
  await createSkillController({ call }, '').write('research', '# 新正文');
  expect(call).toHaveBeenCalledWith(`${owner}.write`, { name: 'research', body: '# 新正文' });
});
it('写失败向调用者报错，不继续刷新', async () => {
  const call = vi.fn(async () => {
    throw new Error('写不进去');
  });
  await expect(createSkillController({ call }, 'w1').write('research', '# 新正文')).rejects.toThrow(
    '写不进去',
  );
  expect(call).toHaveBeenCalledOnce();
});
it('清单保留描述、无描述记录及旧版字符串记录', async () => {
  const controller = createSkillController(
    { call: async () => [{ name: 'research', description: '调研' }, { name: '手写的' }, 'legacy'] },
    'w1',
  );
  await controller.refresh();
  expect(controller.snapshot().skills).toEqual([
    { name: 'research', description: '调研' },
    { name: '手写的' },
    { name: 'legacy' },
  ]);
});
