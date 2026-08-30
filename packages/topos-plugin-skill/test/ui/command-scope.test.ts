import { expect, it, vi } from 'vitest';
import { createUiExtensionRegistry } from '@topos/ui-extension';
import { activateUi, owner } from '@/ui/index.js';
const dormant = { count: 2, names: ['document-skills/docx', 'ui-designer/impeccable'] };
async function commands(query: string) {
  const registry = createUiExtensionRegistry();
  await registry.activate(owner, activateUi);
  const call = vi.fn(async (method: string) =>
    method === `${owner}.list` ? [{ name: 'research', description: '调研' }] : dormant,
  );
  const contribution = registry.list('composer.plus')[0]!;
  const items = await contribution.commands!(
    { query, workspaceId: 'w1' },
    { owner, services: { control: { call } } },
  );
  registry.disposeOwner(owner);
  return { items, call };
}
it('命令目录只含当前可用技能，不合并未选中专家的私有技能', async () => {
  expect((await commands('')).items.map((item) => item.id)).toEqual(['research']);
});
it('按包名和私有技能名搜索都不会暴露未激活技能', async () => {
  expect((await commands('document-skills')).items).toEqual([]);
  expect((await commands('docx')).items).toEqual([]);
});
it('命令来源只读本插件可用目录，不读沉睡技能目录', async () => {
  const result = await commands('');
  expect(result.call.mock.calls).toEqual([[`${owner}.list`, { workspaceId: 'w1' }]]);
  expect(dormant.names).toHaveLength(2);
});
