import { chmod, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import { locateInWorkspace } from '@/workspace-browser.js';

import { openWorkspace, withHost } from './support.js';

type Reply = { result?: unknown; error?: { message: string; data?: { code?: string } } };

async function call(host: ToposHost, method: string, params: Record<string, unknown>) {
  return (await dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params })) as Reply;
}

/** 宿主回给界面的整段错误：不许带出任何本机路径。 */
function expectNoLocalPath(reply: Reply, ...paths: string[]) {
  const text = JSON.stringify(reply.error);
  for (const local of paths) {
    expect(text).not.toContain(local);
  }
}

async function withRoot(run: (host: ToposHost, root: string) => Promise<void>) {
  await withHost(async (host) => {
    await openWorkspace(host);
    await run(host, (await host.workspaceOf('w1')).scope.root);
  });
}

describe('工作区文件：不存在的文件', () => {
  it('读取不存在的文件回独立错误码，不把系统原文与本机路径透给界面', async () => {
    await withRoot(async (host, root) => {
      const reply = await call(host, 'workspace.browser.read', {
        workspaceId: 'w1',
        path: 'out/分镜-03.png',
      });
      expect(reply.error?.data?.code).toBe('WORKSPACE_BROWSER_NOT_FOUND');
      expectNoLocalPath(reply, root, await realpath(root), 'ENOENT');
    });
  });

  it('版本检查遇到刚被删除的文件，同样回不存在', async () => {
    await withRoot(async (host, root) => {
      await mkdir(path.join(root, 'out'));
      const reply = await call(host, 'workspace.browser.revision', {
        workspaceId: 'w1',
        path: 'out/gone.txt',
      });
      expect(reply.error?.data?.code).toBe('WORKSPACE_BROWSER_NOT_FOUND');
      expectNoLocalPath(reply, root, await realpath(root));
    });
  });
});

describe('工作区文件：绝对路径由宿主换算', () => {
  it('落在工作区内的绝对路径换算成工作区相对路径，登记路径与真实路径两种写法都认', async () => {
    await withRoot(async (host, root) => {
      await mkdir(path.join(root, 'out'));
      await writeFile(path.join(root, 'out', 'a.png'), 'png');
      for (const base of [root, await realpath(root)]) {
        const reply = await call(host, 'workspace.browser.locate', {
          workspaceId: 'w1',
          path: path.join(base, 'out', 'a.png'),
        });
        expect(reply.result).toEqual({ path: 'out/a.png' });
      }
      const dotted = await call(host, 'workspace.browser.locate', {
        workspaceId: 'w1',
        path: `${root}/notes/../out/./a.png`,
      });
      expect(dotted.result).toEqual({ path: 'out/a.png' });
    });
  });

  it('名字以 .. 开头的普通文件与目录仍在工作区内，与相对路径链接结论一致', async () => {
    await withRoot(async (host, root) => {
      await mkdir(path.join(root, '..cache'));
      await writeFile(path.join(root, '..cache', 'a.png'), 'png');
      await writeFile(path.join(root, '..env'), 'x');
      for (const relative of ['..cache/a.png', '..env']) {
        const reply = await call(host, 'workspace.browser.locate', {
          workspaceId: 'w1',
          path: path.join(root, relative),
        });
        expect(reply.result).toEqual({ path: relative });
      }
    });
  });

  it('工作区内但文件不存在时照回相对路径，交给随后的读取报不存在', async () => {
    await withRoot(async (host, root) => {
      const reply = await call(host, 'workspace.browser.locate', {
        workspaceId: 'w1',
        path: path.join(root, 'out', 'missing.png'),
      });
      expect(reply.result).toEqual({ path: 'out/missing.png' });
    });
  });

  it('工作区外与用 .. 跳出根的绝对路径一律拒绝，错误里没有本机路径', async () => {
    await withRoot(async (host, root) => {
      const outside = await mkdtemp(path.join(tmpdir(), 'topos-locate-outside-'));
      try {
        await writeFile(path.join(outside, 'secret.txt'), 'x');
        for (const target of [
          path.join(outside, 'secret.txt'),
          `${root}/../${path.basename(outside)}/secret.txt`,
          '/etc/hosts',
        ]) {
          const reply = await call(host, 'workspace.browser.locate', {
            workspaceId: 'w1',
            path: target,
          });
          expect(reply.error?.data?.code).toBe('WORKSPACE_BROWSER_OUTSIDE');
          expectNoLocalPath(reply, root, outside, target);
        }
      } finally {
        await rm(outside, { recursive: true, force: true });
      }
    });
  });

  it('经工作区内的符号链接逃到外面，realpath 复验后按越界拒绝', async () => {
    await withRoot(async (host, root) => {
      const outside = await mkdtemp(path.join(tmpdir(), 'topos-locate-escape-'));
      try {
        await writeFile(path.join(outside, 'secret.txt'), 'x');
        await symlink(outside, path.join(root, 'escape'));
        const reply = await call(host, 'workspace.browser.locate', {
          workspaceId: 'w1',
          path: path.join(root, 'escape', 'secret.txt'),
        });
        expect(reply.error?.data?.code).toBe('WORKSPACE_BROWSER_OUTSIDE');
        expectNoLocalPath(reply, root, outside);
      } finally {
        await rm(outside, { recursive: true, force: true });
      }
    });
  });

  it('工作区内互指的符号链接与读取一样拒绝，不换算成链接目标', async () => {
    await withRoot(async (host, root) => {
      await mkdir(path.join(root, 'out'));
      await writeFile(path.join(root, 'out', 'a.png'), 'png');
      await symlink(path.join(root, 'out'), path.join(root, 'alias'));
      const reply = await call(host, 'workspace.browser.locate', {
        workspaceId: 'w1',
        path: path.join(root, 'alias', 'a.png'),
      });
      expect(reply.error?.data?.code).toBe('WORKSPACE_BROWSER_LINK');
    });
  });

  it('相对路径与工作区根目录本身都不是这条能力的入参', async () => {
    await withRoot(async (host, root) => {
      const relative = await call(host, 'workspace.browser.locate', {
        workspaceId: 'w1',
        path: 'out/a.png',
      });
      expect(relative.error?.data?.code).toBe('INVALID_PARAMS');
      const itself = await call(host, 'workspace.browser.locate', {
        workspaceId: 'w1',
        path: root,
      });
      expect(itself.error?.data?.code).toBe('WORKSPACE_BROWSER_NOT_FILE');
    });
  });
});

describe('工作区文件：系统错误一律转成宿主错误码', () => {
  /** 拒绝必须带宿主错误码，且整段错误里没有本机路径与系统错误名。 */
  async function expectRejected(reply: Reply, code: string, root: string, ...system: string[]) {
    expect(reply.error?.data?.code).toBe(code);
    expectNoLocalPath(reply, root, await realpath(root), ...system);
  }

  it('自环的符号链接按符号链接拒绝，不透出 ELOOP 原文', async () => {
    await withRoot(async (host, root) => {
      await symlink('loop', path.join(root, 'loop'));
      const reply = await call(host, 'workspace.browser.locate', {
        workspaceId: 'w1',
        path: path.join(root, 'loop', 'a.png'),
      });
      await expectRejected(reply, 'WORKSPACE_BROWSER_LINK', root, 'ELOOP');
    });
  });

  it('没有读权限的目录：换算、读取与列目录都回权限错误码，不透出 EACCES 原文', async () => {
    await withRoot(async (host, root) => {
      const locked = path.join(root, 'locked');
      await mkdir(locked);
      await writeFile(path.join(locked, 'a.png'), 'png');
      await chmod(locked, 0o000);
      try {
        const located = await call(host, 'workspace.browser.locate', {
          workspaceId: 'w1',
          path: path.join(locked, 'a.png'),
        });
        await expectRejected(located, 'WORKSPACE_BROWSER_DENIED', root, 'EACCES');
        const read = await call(host, 'workspace.browser.read', {
          workspaceId: 'w1',
          path: 'locked/a.png',
        });
        await expectRejected(read, 'WORKSPACE_BROWSER_DENIED', root, 'EACCES');
        const listed = await call(host, 'workspace.browser.list', {
          workspaceId: 'w1',
          path: 'locked',
        });
        await expectRejected(listed, 'WORKSPACE_BROWSER_DENIED', root, 'EACCES');
      } finally {
        await chmod(locked, 0o755);
      }
    });
  });

  /*
   * 经 RPC 复现不了：每次取工作区都会先把根目录建回来（`restoreSandboxRoot`）。但那一步建失败是
   * 静默的（外置磁盘没接上时 `/Volumes/…` 建不出来），所以换算这一层自己也必须守住。
   */
  it('工作区文件夹已不在原处：回工作区缺失错误码，不透出根目录', async () => {
    const parent = await mkdtemp(path.join(tmpdir(), 'topos-locate-gone-'));
    const root = path.join(parent, 'unplugged');
    try {
      const failure = await locateInWorkspace(root, path.join(root, 'out', 'a.png')).catch(
        (cause: unknown) => cause,
      );
      expect((failure as { code?: string }).code).toBe('WORKSPACE_ROOT_MISSING');
      expect(String((failure as Error).message)).not.toContain(parent);
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });

  it('其余系统错误（名字过长等）回「无法读取」错误码，不透出系统原文', async () => {
    await withRoot(async (host, root) => {
      const reply = await call(host, 'workspace.browser.locate', {
        workspaceId: 'w1',
        path: path.join(root, 'x'.repeat(300)),
      });
      await expectRejected(reply, 'WORKSPACE_BROWSER_UNREADABLE', root, 'ENAMETOOLONG');
    });
  });
});
