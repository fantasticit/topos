import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createProcessContext, openWorkspaceContext } from '@topos/core';
import { describe, expect, it } from 'vitest';
import { runSkillControl } from '@/control';

describe('技能插件管理控制面', () => {
  it('写入、查询、读取与删除共用工作区来源，并拒绝越界删除', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-skill-control-'));
    const process = createProcessContext({ home, homedir: home });
    const workspace = await openWorkspaceContext(process, {
      userId: 'local',
      workspaceId: 'main',
      createIfMissing: true,
    });
    const context = {
      process,
      adapters: { host: { selectedWorkspaceId: 'main', openWorkspace: async () => workspace } },
    };
    try {
      await runSkillControl(context, 'write', {
        name: 'local-guide',
        body: '# Guide\n\nUse this guide.',
      });
      expect(
        await runSkillControl(context, 'reserved-command-names', {
          workspaceId: 'main',
          query: 'not-matching',
        }),
      ).toContain('local-guide');
      expect(
        await runSkillControl({ process, adapters: {} }, 'reserved-command-names', {}),
      ).toContain('decomposition');
      expect(await runSkillControl(context, 'list', {})).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'local-guide', origin: 'workspace', removable: true }),
        ]),
      );
      expect(await runSkillControl(context, 'read', { name: 'local-guide' })).toMatchObject({
        name: 'local-guide',
        body: '# Guide\n\nUse this guide.',
      });
      await expect(runSkillControl(context, 'remove', { name: '../outside' })).rejects.toThrow();
      expect(await runSkillControl(context, 'remove', { name: 'local-guide' })).toMatchObject({
        removed: true,
        origin: 'workspace',
      });
      await expect(runSkillControl(context, 'read', { name: 'local-guide' })).rejects.toMatchObject(
        { code: 'ASSET_MISSING' },
      );
    } finally {
      workspace.dispose();
      process.dispose();
      await rm(home, { recursive: true, force: true });
    }
  });
});
