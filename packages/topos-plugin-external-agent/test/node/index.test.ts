import { describe, expect, it } from 'vitest';
import * as entry from '@/node/index.js';
import { createNodeProcessSupervisor } from '@/node/supervisor.js';
import { isExternalProcessAlive } from '@/node/process-alive.js';
import { createNodeWorkspaceManager } from '@/node/workspace.js';

/**
 * `./node` 是本包对两个组合根开放的 Node 侧入口（`package.json` 的 `exports`）。
 * 它少一样，组合根那边就装不出对应的接缝实现；指错一样，装出来的是另一个东西
 * 而 TypeScript 只要签名对得上就不会说话。
 */
describe('Node 侧入口', () => {
  it('三样都在，且指的就是各自模块里的那一个实现', () => {
    expect(entry.createNodeProcessSupervisor).toBe(createNodeProcessSupervisor);
    expect(entry.isExternalProcessAlive).toBe(isExternalProcessAlive);
    expect(entry.createNodeWorkspaceManager).toBe(createNodeWorkspaceManager);
  });

  it('入口不多带别的东西，避免组合根越过接缝直接拿内部实现', () => {
    expect(Object.keys(entry).sort()).toEqual([
      'createNodeProcessSupervisor',
      'createNodeWorkspaceManager',
      'isExternalProcessAlive',
    ]);
  });
});
