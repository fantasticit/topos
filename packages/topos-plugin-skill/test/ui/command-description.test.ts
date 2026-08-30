import { describe, expect, it } from 'vitest';
import { createUiExtensionRegistry } from '@topos/ui-extension';
import { activateUi, owner } from '@/ui/index';
describe('技能命令说明', () => {
  it('列表描述参与命令检索并传给消费者', async () => {
    const registry = createUiExtensionRegistry();
    await registry.activate(owner, activateUi);
    const source = registry.list('composer.plus').find((one) => one.commands !== undefined)!;
    const context = {
      owner,
      services: {
        control: {
          call: async () => [{ name: 'research', description: '查询资料' }, { name: 'review' }],
        },
      },
    };
    const items = await source.commands!({ workspaceId: 'w1', query: '资料' }, context);
    expect(items.map((one) => ({ id: one.id, description: one.description }))).toEqual([
      { id: 'research', description: '查询资料' },
    ]);
  });
});
