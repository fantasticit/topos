/**
 * **浏览器里也点得着工作目录**：宿主这一半。
 *
 * 判据一律落在**盘上真有的那些目录**上——用例自己在临时主目录里造目录树，再看列举
 * 回的是不是它们。不造替身文件系统：这条路要守的三件事（只回目录、路径一律规范化、
 * 不出主目录）全是文件系统语义，替身把它们模拟掉之后，测的就只剩自己写的那份桩。
 *
 * **每条用例在主目录下自己开一间**，不直接列主目录：临时主目录同时是数据根，
 * 宿主自己会往里写 `users/`、`plugins/` 这些，拿它当基准的断言会随宿主的布局变动而红，
 * 而红的原因与被测的事情无关。
 */
import { realpathSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import { browseDirectories, DIRECTORY_BROWSE_LIMIT } from '@/directory-browse.js';
import type { ToposHost } from '@/host.js';

import { openWorkspace, withHost } from './support.js';

let nextId = 0;

async function call(host: ToposHost, method: string, params?: Record<string, unknown>) {
  nextId += 1;
  return dispatchControl(host, {
    jsonrpc: '2.0',
    id: nextId,
    method,
    ...(params === undefined ? {} : { params }),
  });
}

interface Browsed {
  readonly path: string;
  readonly parent: string | null;
  readonly directories: readonly { readonly name: string; readonly path: string }[];
  readonly truncated: boolean;
  readonly hidden: number;
}

function resultOf(reply: unknown): Browsed {
  const record = reply as { result?: Browsed; error?: { message: string } };
  if (record.result === undefined) {
    throw new Error(`期望成功应答，实际是错误：${record.error?.message ?? '(无)'}`);
  }
  return record.result;
}

function failureCodeOf(reply: unknown): string | undefined {
  const record = reply as { error?: { data?: { code?: string } } };
  return record.error?.data?.code;
}

/** 真解析器下的规范路径。macOS 的 `/var` 是指向 `/private/var` 的软链，临时目录就在其下。 */
function real(target: string): string {
  return realpathSync.native(target);
}

/** 在主目录下开一间只属于这条用例的房间，返回它的**未解析**路径。 */
async function room(home: string): Promise<string> {
  return mkdtemp(path.join(home, 'browse-'));
}

function browse(host: ToposHost, target: string, home: string) {
  return browseDirectories({ target, root: home, resolver: host.process.pathResolver });
}

describe('列一层本机目录', () => {
  it('只回子目录，文件一个都不回', async () => {
    await withHost(async (host, home) => {
      const here = await room(home);
      await mkdir(path.join(here, 'frontend'));
      await mkdir(path.join(here, 'backend'));
      await writeFile(path.join(here, 'README.md'), '# 说明\n', 'utf8');

      const listing = await browse(host, here, home);

      // 名字取拉丁字母：次序本身是断言的一部分，而中文的排序结果随 ICU 数据变。
      expect(listing.directories.map((row) => row.name)).toEqual(['backend', 'frontend']);
      expect(listing.directories.map((row) => row.path)).toEqual([
        path.join(real(here), 'backend'),
        path.join(real(here), 'frontend'),
      ]);
    });
  });

  it('回去的路径是解析之后的那一条，不是客户端交上来的写法', async () => {
    await withHost(async (host, home) => {
      const here = await room(home);
      await mkdir(path.join(here, '前端'));

      const listing = await browse(host, path.join(here, '前端', '..'), home);

      expect(listing.path).toBe(real(here));
    });
  });

  it('主目录之外一律拒，`..` 逐级爬出去也算', async () => {
    await withHost(async (host, home) => {
      const here = await room(home);

      await expect(browse(host, path.dirname(real(home)), home)).rejects.toMatchObject({
        code: 'PATH_OUTSIDE_HOME',
      });
      await expect(browse(host, path.join(here, '..', '..', '..'), home)).rejects.toMatchObject({
        code: 'PATH_OUTSIDE_HOME',
      });
    });
  });

  /*
   * **根在这一条里必须用已解析的那一份。**
   *
   * 临时主目录落在 `/var/folders/…` 下，而 `/var` 自己就是一条软链——拿未解析的根去
   * 比，任何词法比较都会因为 `/var` ≠ `/private/var` 而落空，于是一份"先规范化再比较"
   * 的错实现照样能让这条用例通过（**变异检验实测：它是唯一没被杀掉的那一条**）。
   * 换成已解析的根之后，词法与真实路径对根一致，两者的差别就只剩这条软链本身。
   */
  it('指向主目录之外的软链，词法上看着还在里面，照样拒', async () => {
    await withHost(async (host, home) => {
      const here = await room(home);
      await symlink(real(os.tmpdir()), path.join(here, '外面'));

      await expect(browse(host, path.join(real(here), '外面'), real(home))).rejects.toMatchObject({
        code: 'PATH_OUTSIDE_HOME',
      });
    });
  });

  it('指向主目录之内的软链是一个正当选项：列得出来，也进得去', async () => {
    await withHost(async (host, home) => {
      const here = await room(home);
      await mkdir(path.join(here, '真身/子目录'), { recursive: true });
      await symlink(path.join(here, '真身'), path.join(here, '快捷方式'));

      const listing = await browse(host, here, home);
      expect([...listing.directories.map((row) => row.name)].sort()).toEqual(['快捷方式', '真身']);

      const entered = await browse(host, path.join(here, '快捷方式'), home);
      expect(entered.path).toBe(path.join(real(here), '真身'));
      expect(entered.directories.map((row) => row.name)).toEqual(['子目录']);
    });
  });

  it('相对路径不收——它会以宿主的当前目录为基准，而客户端说不出那是哪儿', async () => {
    await withHost(async (host, home) => {
      await expect(browse(host, '项目', home)).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    });
  });

  it('走到主目录就没有上一级了；再往下每一级都指得回去', async () => {
    await withHost(async (host, home) => {
      const here = await room(home);

      expect((await browse(host, home, home)).parent).toBeNull();
      expect((await browse(host, here, home)).parent).toBe(real(home));
    });
  });

  it('隐藏目录不列，但数出来交给界面说', async () => {
    await withHost(async (host, home) => {
      const here = await room(home);
      await mkdir(path.join(here, '.缓存'));
      await mkdir(path.join(here, '.配置'));
      await mkdir(path.join(here, '项目'));

      const listing = await browse(host, here, home);

      expect(listing.directories.map((row) => row.name)).toEqual(['项目']);
      expect(listing.hidden).toBe(2);
    });
  });

  it('超过上限时截断，并把截断说出来', async () => {
    await withHost(async (host, home) => {
      const here = await room(home);
      await Promise.all(
        Array.from({ length: DIRECTORY_BROWSE_LIMIT + 3 }, (_unused, index) =>
          mkdir(path.join(here, `d-${String(index).padStart(4, '0')}`)),
        ),
      );

      const listing = await browse(host, here, home);

      expect(listing.directories).toHaveLength(DIRECTORY_BROWSE_LIMIT);
      expect(listing.truncated).toBe(true);
    });
  });

  it('「不存在」与「没有权限」不是同一句话，各有各的码', async () => {
    await withHost(async (host, home) => {
      const here = await room(home);

      await expect(browse(host, path.join(here, '从来没有过'), home)).rejects.toMatchObject({
        code: 'DIRECTORY_MISSING',
      });

      if (os.platform() === 'win32' || process.getuid?.() === 0) {
        return;
      }
      const locked = path.join(here, '锁着的');
      await mkdir(locked);
      await chmod(locked, 0o000);
      try {
        await expect(browse(host, locked, home)).rejects.toMatchObject({
          code: 'DIRECTORY_FORBIDDEN',
        });
      } finally {
        await chmod(locked, 0o700);
      }
    });
  });

  it('一个读不动的子项不该让整份列举塌掉', async () => {
    await withHost(async (host, home) => {
      const here = await room(home);
      await mkdir(path.join(here, '读得动'));
      await symlink(path.join(here, '并不存在的目标'), path.join(here, '断链'));

      const listing = await browse(host, here, home);

      expect(listing.directories.map((row) => row.name)).toEqual(['读得动']);
    });
  });
});

describe('path.browse', () => {
  it('不给路径时从当前工作区的根起手', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const root = (await host.workspaceOf('w1')).scope.root;
      await mkdir(path.join(root, '素材'), { recursive: true });

      const listing = resultOf(await call(host, 'path.browse'));

      expect(listing.path).toBe(real(root));
      expect(listing.directories.map((row) => row.name)).toContain('素材');
    });
  });

  it('一个工作区都没选时从主目录起手，且顶端没有上一级', async () => {
    await withHost(async (host, home) => {
      const listing = resultOf(await call(host, 'path.browse'));

      expect(listing.path).toBe(real(home));
      expect(listing.parent).toBeNull();
    });
  });

  it('指名一个目录就列它，回的是规范路径', async () => {
    await withHost(async (host, home) => {
      const here = await room(home);
      await mkdir(path.join(here, '前端'));

      const listing = resultOf(await call(host, 'path.browse', { path: here }));

      expect(listing.path).toBe(real(here));
      expect(listing.directories.map((row) => row.name)).toEqual(['前端']);
    });
  });

  it('主目录之外的路径经控制面同样被拒，且带着可分辨的码', async () => {
    await withHost(async (host, home) => {
      const reply = await call(host, 'path.browse', { path: path.dirname(real(home)) });

      expect(failureCodeOf(reply)).toBe('PATH_OUTSIDE_HOME');
      expect((reply as { result?: unknown }).result).toBeUndefined();
    });
  });
});
