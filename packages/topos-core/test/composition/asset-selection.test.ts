import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createProcessContext, openWorkspaceContext, type ProcessContext } from '@/composition';
import {
  readSessionAssetSelection,
  writeSessionAssetSelection,
} from '@/composition/asset-selection';
import { dropHome, makeHome } from './support';

let home: string;
let process: ProcessContext;
beforeEach(async () => {
  home = await makeHome('asset-selection');
  process = createProcessContext({ home });
});
afterEach(async () => {
  process.dispose();
  await dropHome(home);
});

describe('会话资产引用存取', () => {
  it('保留开放kind/provider，显式none与缺失不同，legacy内容只搬运', async () => {
    const workspace = await openWorkspaceContext(process, { userId: 'u', workspaceId: 'w' });
    expect(await readSessionAssetSelection(workspace, 's')).toEqual({
      state: 'missing',
      raw: null,
    });
    const ref = { kind: 'fixture-kind', provider: '@topos/fixture', id: 'chosen' };
    await writeSessionAssetSelection(workspace, 's', ref);
    expect(await readSessionAssetSelection(workspace, 's')).toEqual({
      state: 'selected',
      selection: ref,
    });
    await writeSessionAssetSelection(workspace, 's', undefined);
    expect(await readSessionAssetSelection(workspace, 's')).toEqual({ state: 'none' });
    const key = path.join(workspace.scope.paths.sessions, 's', 'team.json');
    await process.docs.write(key, JSON.stringify({ fixtureLegacy: 7 }));
    expect(await readSessionAssetSelection(workspace, 's')).toEqual({
      state: 'legacy',
      raw: { fixtureLegacy: 7 },
    });
    await process.docs.write(key, '{');
    await expect(readSessionAssetSelection(workspace, 's')).rejects.toThrow();
    await process.docs.write(key, JSON.stringify({ summoned: { kind: 7, id: 'x' } }));
    await expect(readSessionAssetSelection(workspace, 's')).rejects.toThrow();
  });
});
