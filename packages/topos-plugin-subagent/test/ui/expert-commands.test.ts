import { createUiExtensionRegistry } from '@topos/ui-extension';
import { expect, it, vi } from 'vitest';
import { activateUi, owner } from '@/ui/index.js';

it('配置专家命令保留展示名职业，选择插入引用而不切换会话资产', async () => {
  const registry = createUiExtensionRegistry();
  await registry.activate(owner, activateUi);
  const call = vi.fn(async (_method: string) => [
    { name: 'engineer', displayName: '寇豆码', profession: '开发工程师', description: '实现方案' },
  ]);
  const insertReference = vi.fn();
  const context = {
    owner,
    services: {
      control: { call },
      navigation: {
        insertReference,
        compose: () => undefined,
        openRoute: () => undefined,
        openSettings: () => undefined,
      },
    },
  };
  const source = registry
    .list('composer.plus')
    .find((entry) => entry.id === `${owner}:expert-commands`);
  expect(source).toBeDefined();
  const commands = await source!.commands!({ query: '工程师', workspaceId: 'w' }, context);
  expect(commands).toHaveLength(1);
  expect(commands[0]).toMatchObject({
    id: 'engineer',
    label: '寇豆码 · 开发工程师',
    description: '实现方案',
  });
  await commands[0]!.execute(context);
  expect(insertReference).toHaveBeenCalledWith({
    kind: 'expert',
    id: 'engineer',
    label: '寇豆码 · 开发工程师',
  });
  expect(call.mock.calls.map(([method]) => method)).toEqual([`${owner}.expert-list`]);
  registry.disposeOwner(owner);
});
