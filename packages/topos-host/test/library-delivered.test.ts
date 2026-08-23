/**
 * **「交付目录里那个文件还在不在」必须列得出来。**
 *
 * 实测报告：「资产页有 bug：内容和 out 对不上，out 删光了，还有内容」。
 *
 * 根因不是界面没刷新，是**没有任何一处在对账**：资料库的索引是 `<ws>/library` 上
 * 一条只追加的事件流，内容在进程级对象库里，两者都不在工作区的交付目录下。用户在
 * 文件管理器里删掉 `out/` 不产生任何事件、也不动任何对象——于是列举照旧、取回照旧。
 * 这一点本身是设计（产物是快照，删了原文件仍取得回），**错的是页面对此一个字都不说**。
 *
 * 因此对账的最小形态就落在列举这一步：每一行多回答一句「它对应的那个交付文件还在吗」。
 * 代价量过：3000 行做 3000 次 `existsSync` 是 7.8 毫秒，比同一份数据的渲染小两个数量级。
 *
 * **三态，不是两态**：还在 / 已经没了 / 说不出来（残骸、越界的名字）。第三种不许
 * 塌进"已经没了"——那会把一件其实还在的东西说成不在，而用户没有任何办法分辨。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { ToposHost } from '@/host.js';
import { searchLibrary } from '@/library-rpc.js';
import { artifactLibraryFor, DEFAULT_OUTPUT_DIRNAME } from '@topos/plugin-artifact';
import type { ArtifactVia } from '@topos/plugin-artifact';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function openHost() {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-lib-delivered-'));
  dirs.push(home);
  return new ToposHost({ home, homedir: home, env: {} });
}

/**
 * 造一件产物：内容进资料库，**同时**按新契约把它落进交付目录。
 *
 * 两步分开写而不是走工具，是为了下一步能只删其中一半——那正是用户干的事。
 */
async function deliver(
  host: ToposHost,
  workspaceId: string,
  name: string,
  via: ArtifactVia = 'publish',
): Promise<string> {
  await host.createWorkspace(workspaceId, workspaceId);
  const workspace = await host.workspaceOf(workspaceId);
  await artifactLibraryFor(workspace).publish({
    name,
    content: new TextEncoder().encode(`${name} 的内容`),
    mediaType: 'text/plain',
    origin: { sessionId: 's1', runId: 'r1', via },
  });
  const file = path.join(workspace.scope.root, DEFAULT_OUTPUT_DIRNAME, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${name} 的内容`);
  return file;
}

describe('列举时对一次账：交付目录里那个文件还在吗', () => {
  it('把 out 删光之后，每一行都说得出「盘上已经没了」——而记录本身照旧可用', async () => {
    const host = await openHost();
    try {
      await deliver(host, 'w1', '报告.md');
      const workspace = await host.workspaceOf('w1');
      fs.rmSync(path.join(workspace.scope.root, DEFAULT_OUTPUT_DIRNAME), {
        recursive: true,
        force: true,
      });

      const rows = await searchLibrary(artifactLibraryFor(workspace), workspace.scope.root);

      expect(rows).toHaveLength(1);
      expect(rows[0]?.delivered).toBe(false);
      // 记录没被删：产物是快照，内容仍取得回。两件事必须同时成立。
      expect(rows[0]?.status).toBe('available');
    } finally {
      host.dispose();
    }
  });

  it('文件还在时说的是「还在」——否则这一位恒为假，等于什么都没说', async () => {
    const host = await openHost();
    try {
      await deliver(host, 'w1', '报告.md');
      const workspace = await host.workspaceOf('w1');

      const rows = await searchLibrary(artifactLibraryFor(workspace), workspace.scope.root);

      expect(rows[0]?.delivered).toBe(true);
    } finally {
      host.dispose();
    }
  });

  it('层级不压平：out/ 下子目录里的那个文件也找得到', async () => {
    const host = await openHost();
    try {
      await deliver(host, 'w1', 'report/2024/q1.csv', 'output-dir');
      const workspace = await host.workspaceOf('w1');

      const rows = await searchLibrary(artifactLibraryFor(workspace), workspace.scope.root);

      expect(rows[0]?.delivered).toBe(true);
    } finally {
      host.dispose();
    }
  });

  it('说不出落点的残骸不许被说成「没了」——它没有答案，字段就该缺席', async () => {
    const host = await openHost();
    try {
      await deliver(host, 'w1', '残骸.bin', 'recovered');
      const workspace = await host.workspaceOf('w1');

      const rows = await searchLibrary(artifactLibraryFor(workspace), workspace.scope.root);

      expect(rows[0]).not.toHaveProperty('delivered');
    } finally {
      host.dispose();
    }
  });
});

/**
 * **桌面端那一页走的是跨空间那一档**（`library.search-all`），因此这一位必须也在那条路上。
 * 只接单空间那条的话，用户实际看的那一页仍然一个字都不说——bug 原样还在。
 */
describe('跨空间那一档同样带着这一位', () => {
  it('一个空间的 out 被删光，总览里那几行照样说得出来', async () => {
    const host = await openHost();
    try {
      await deliver(host, 'w1', '甲.md');
      await deliver(host, 'w2', '乙.md');
      const gone = await host.workspaceOf('w1');
      fs.rmSync(path.join(gone.scope.root, DEFAULT_OUTPUT_DIRNAME), {
        recursive: true,
        force: true,
      });

      const rows = await host.searchAllArtifacts();

      expect(Object.fromEntries(rows.map((row) => [row.name, row.delivered]))).toEqual({
        '甲.md': false,
        '乙.md': true,
      });
    } finally {
      host.dispose();
    }
  });
});
