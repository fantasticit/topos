/**
 * **接线：`config.json` 里登记的路径，真的成为这个工作空间的沙箱根。**
 *
 * `system-config.ts` 与 `scope/workspace.ts` 各自全绿，也不代表它们接上了——那会是
 * 一个"登记了但没人读"的字段，用户在界面上选了文件夹，agent 仍然写在内置落点里，
 * 而**没有任何地方会报错**。
 *
 * 接在 `openWorkspaceContext` 这一层：它是两个宿主唯一共用的入口，接这里，命令行与
 * 桌面端同时生效。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  createProcessContext,
  openWorkspaceContext,
  registerWorkspaceEntry,
  readSystemConfig,
  writeSystemConfig,
} from '@/composition';
import { WorkspaceBoundaryError } from '@/scope/errors.js';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempDir(prefix: string): Promise<string> {
  const made = await mkdtemp(path.join(os.tmpdir(), prefix));
  dirs.push(made);
  return made;
}

describe('登记了自定义路径的工作空间', () => {
  it('沙箱根就是那个文件夹——用户选的目录要真的生效', async () => {
    const home = await tempDir('topos-croot-home-');
    const mine = await tempDir('topos-croot-mine-');
    const runtime = createProcessContext({ home });
    try {
      await writeSystemConfig(
        runtime.docs,
        registerWorkspaceEntry(await readSystemConfig(runtime.docs), {
          id: 'w1',
          name: '我的项目',
          root: mine,
        }),
      );

      const workspace = await openWorkspaceContext(runtime, {
        userId: 'u1',
        workspaceId: 'w1',
        createIfMissing: true,
      });
      try {
        expect(workspace.scope.root).toContain(path.basename(mine));
        // 日志不跟着搬：审计链的根不该由用户挑的文件夹决定。
        expect(workspace.scope.paths.sessions).toContain(path.join('workspaces', 'w1'));
        expect(workspace.scope.paths.sessions.startsWith(workspace.scope.root)).toBe(false);
      } finally {
        workspace.dispose();
      }
    } finally {
      runtime.dispose();
    }
  });

  it('没登记的仍用内置落点——现有行为一个字不变', async () => {
    const home = await tempDir('topos-croot-home-');
    const runtime = createProcessContext({ home });
    try {
      const workspace = await openWorkspaceContext(runtime, {
        userId: 'u1',
        workspaceId: 'w2',
        createIfMissing: true,
      });
      try {
        expect(workspace.scope.root).toContain(path.join('w2', 'files'));
      } finally {
        workspace.dispose();
      }
    } finally {
      runtime.dispose();
    }
  });

  it('调用方显式给的 root 压过登记——单次运行要能指到别处', async () => {
    const home = await tempDir('topos-croot-home-');
    const registered = await tempDir('topos-croot-reg-');
    const explicit = await tempDir('topos-croot-exp-');
    const runtime = createProcessContext({ home });
    try {
      await writeSystemConfig(
        runtime.docs,
        registerWorkspaceEntry(await readSystemConfig(runtime.docs), {
          id: 'w3',
          name: 'x',
          root: registered,
        }),
      );

      const workspace = await openWorkspaceContext(runtime, {
        userId: 'u1',
        workspaceId: 'w3',
        createIfMissing: true,
        root: explicit,
      });
      try {
        expect(workspace.scope.root).toContain(path.basename(explicit));
      } finally {
        workspace.dispose();
      }
    } finally {
      runtime.dispose();
    }
  });

  it('登记的路径会把日志圈进去时**当场拒绝**，而不是打开一个能改自己历史的工作区', async () => {
    const home = await tempDir('topos-croot-home-');
    const runtime = createProcessContext({ home });
    try {
      await writeSystemConfig(
        runtime.docs,
        registerWorkspaceEntry(await readSystemConfig(runtime.docs), {
          id: 'w4',
          name: '踩中的那种',
          // 指到 AGENT_HOME 自己——日志、清单、密钥全在 agent 可写范围里了。
          root: home,
        }),
      );

      // **认类型**：裸 `rejects.toThrow()` 连 "配置里少个字段" 之类的无关错误
      // 也算通过。同一条不变量在 `test/scope/workspace-root.test.ts` 就是这么钉的。
      await expect(
        openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w4', createIfMissing: true }),
      ).rejects.toThrow(WorkspaceBoundaryError);
    } finally {
      runtime.dispose();
    }
  });
});
