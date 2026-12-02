import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  createProcessContext,
  openSessionContext,
  openWorkspaceContext,
  type SessionContext,
} from '@topos/core';

/** 一条真实落盘的派活方会话：只用 core 打开，不起任何宿主。 */
export async function ownerSessionFixture(name: string): Promise<{
  readonly home: string;
  readonly owner: SessionContext;
  readonly root: string;
  close(): Promise<void>;
}> {
  const home = await mkdtemp(path.join(os.tmpdir(), `topos-${name}-`));
  const process = createProcessContext({ home });
  const workspace = await openWorkspaceContext(process, {
    userId: 'local',
    workspaceId: 'workspace',
    createIfMissing: true,
  });
  const owner = openSessionContext(workspace, { sessionId: 'parent' });
  // 宿主建工作区时会建出文件根；这里只用 core，自己补上。
  await mkdir(owner.workspace.scope.root, { recursive: true });
  return {
    home,
    owner,
    root: owner.workspace.scope.root,
    async close() {
      workspace.dispose();
      process.dispose();
      await rm(home, { recursive: true, force: true });
    },
  };
}
