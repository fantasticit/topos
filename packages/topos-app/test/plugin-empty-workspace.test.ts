import { expect, it, vi } from 'vitest';
import { createUiExtensionRegistry } from '@topos/ui-extension';
import { activateUi as activateExpert, owner as expertOwner } from '@topos/plugin-subagent/ui';
import { activateUi as activateTeam, owner as teamOwner } from '@topos/plugin-team/ui';
import { activateUi as activateSkill, owner as skillOwner } from '@topos/plugin-skill/ui';
import { queryComposerCommands } from '@/ui-composer-commands.js';

async function registryOf() {
  const registry = createUiExtensionRegistry();
  await registry.activate(expertOwner, activateExpert);
  await registry.activate(teamOwner, activateTeam);
  await registry.activate(skillOwner, activateSkill);
  return registry;
}

it.each(['', undefined])(
  '未选择工作区（%s）时不请求专家团队目录，全局技能仍可查询',
  async (workspaceId) => {
    const registry = await registryOf();
    const error = vi.fn();
    const call = vi.fn(async (method: string) => {
      if (method === `${skillOwner}.list`) {
        return [{ name: 'global-skill' }];
      }
      throw new Error('workspace required');
    });
    const choices = await queryComposerCommands(
      registry.list('composer.plus'),
      { query: '', workspaceId },
      () => ({ control: { call }, feedback: { error } }),
    );
    expect(call.mock.calls.map(([method]) => method)).toEqual([`${skillOwner}.list`]);
    expect(choices.map((choice) => [choice.source.owner, choice.command.id])).toEqual([
      [skillOwner, 'global-skill'],
    ]);
    const mention = registry.keyed('mention.source', 'expert')!;
    expect(
      await mention.query!(
        { query: '', workspaceId },
        { owner: expertOwner, services: { control: { call } } },
      ),
    ).toEqual([]);
    expect(call).toHaveBeenCalledTimes(1);
    expect(error).not.toHaveBeenCalled();
    for (const owner of [expertOwner, teamOwner, skillOwner]) {
      registry.disposeOwner(owner);
    }
  },
);

it('有效工作区的真正目录错误仍由通用命令反馈面显示', async () => {
  const registry = await registryOf();
  const error = vi.fn();
  const call = vi.fn(async (method: string) => {
    if (method === `${skillOwner}.list`) {
      return [];
    }
    throw new Error('directory denied');
  });
  await queryComposerCommands(
    registry.list('composer.plus'),
    { query: '', workspaceId: 'w' },
    () => ({ control: { call }, feedback: { error } }),
  );
  expect(call).toHaveBeenCalledWith(`${expertOwner}.expert-list`, { workspaceId: 'w' });
  expect(call).toHaveBeenCalledWith(`${teamOwner}.list`, { workspaceId: 'w' });
  expect(error).toHaveBeenCalledWith('directory denied');
  for (const owner of [expertOwner, teamOwner, skillOwner]) {
    registry.disposeOwner(owner);
  }
});
