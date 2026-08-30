import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createProcessContext, openWorkspaceContext, type LoadedExpertPackage } from '@topos/core';
import { expect, it, vi } from 'vitest';
import { runSubagentControl } from '@/node/control';
import { packageListing } from '@/node/listing';

it('专家包的目录、选择、头像和删除属于同一 owner，动态包与内置包删除权限不同', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-expert-package-control-'));
  const process = createProcessContext({ home });
  const workspace = await openWorkspaceContext(process, {
    userId: 'local',
    workspaceId: 'default',
    createIfMissing: true,
  });
  const root = path.join(process.layout.pluginsDir, 'fixture');
  const manifest = {
    id: 'fixture',
    kind: 'agent' as const,
    source: path.join(root, 'expert.json'),
    lead: 'lead',
    members: [],
    agentsDir: 'agents',
    skillDirs: ['skills/review'],
    people: new Map(),
    displayName: 'Fixture',
    profession: 'Reviewer',
    category: 'Engineering',
    avatar: 'avatar.png',
    tags: ['review'],
    quickPrompts: ['Review'],
  };
  const lead = {
    source: path.join(root, 'lead.md'),
    name: 'lead',
    description: 'Description',
    tools: ['Read'],
    body: 'Persona',
  };
  const pkg: LoadedExpertPackage = {
    pluginId: 'fixture',
    root,
    manifest,
    roster: {
      manifest,
      lead,
      members: [],
      persona: { id: 'persona', body: lead.body, source: lead.source },
    },
  };
  const removed = vi.fn(async () => ({ restartRequired: true }));
  const facts = {
    selectedWorkspaceId: 'default',
    openWorkspace: async () => workspace,
    assets: async () => ({ packages: [pkg] }),
    removePlugin: removed,
  };
  const context = { process, adapters: { host: facts } };
  try {
    await mkdir(root, { recursive: true });
    await writeFile(path.join(root, 'avatar.png'), new Uint8Array([1, 2, 3]));
    expect(packageListing(process.layout.pluginsDir, pkg)).toMatchObject({
      removable: true,
      providerId: 'fixture',
      skills: ['fixture/review'],
    });
    expect(packageListing(root, pkg)).not.toHaveProperty('removable');
    expect(await runSubagentControl(context, 'list', {})).toMatchObject({
      experts: [{ id: 'fixture' }],
      teams: [],
    });
    const selected = { kind: 'expert', id: 'fixture', provider: '@topos/plugin-subagent' };
    expect(await runSubagentControl(context, 'select', { sessionId: 'one', ...selected })).toEqual({
      summoned: selected,
    });
    expect(await runSubagentControl(context, 'current', { sessionId: 'one' })).toEqual({
      summoned: selected,
    });
    expect(
      await runSubagentControl(context, 'avatar', { id: 'fixture', path: 'avatar.png' }),
    ).toEqual({ mediaType: 'image/png', bytes: 'AQID' });
    expect(
      await runSubagentControl(context, 'catalog-avatar', {
        reference: { owner: '@topos/plugin-subagent', id: 'fixture', path: 'avatar.png' },
      }),
    ).toEqual({ url: 'data:image/png;base64,AQID' });
    expect(await runSubagentControl(context, 'catalog-avatar', { agent: 'lead' })).toEqual({
      url: 'data:image/png;base64,AQID',
    });
    expect(
      await runSubagentControl(context, 'catalog-avatar', { agent: 'missing' }),
    ).toBeUndefined();
    expect(await runSubagentControl(context, 'remove', { id: 'fixture' })).toMatchObject({
      removed: true,
      restartRequired: true,
    });
    expect(removed).toHaveBeenCalledWith('fixture');
    await expect(runSubagentControl(context, 'remove', { id: 'missing' })).rejects.toMatchObject({
      code: 'SUMMON_NOT_REMOVABLE',
    });
    await expect(
      runSubagentControl(context, 'select', { sessionId: 'one', kind: 'team', id: 'fixture' }),
    ).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    await expect(
      runSubagentControl(context, 'expert-read', { name: 'missing' }),
    ).rejects.toMatchObject({ code: 'ASSET_MISSING' });
    expect(await runSubagentControl(context, 'expert-list', {})).toBeInstanceOf(Array);
  } finally {
    workspace.dispose();
    process.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
