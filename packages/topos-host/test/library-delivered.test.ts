import { dispatchControl } from '@/control.js';
/**
 * **交付目录里已经没有的那些产物，不再列出来。**
 *
 * ## 这一页两次改了主意，第二次是用户拍的板
 *
 * 起点是实测报告：「资产页有 bug：内容和 out 对不上，out 删光了，还有内容」。
 * 根因是**没有任何一处在对账**：资料库的索引是 `<ws>/library` 上一条只追加的事件流，
 * 内容在进程级对象库里，两者都不在工作区的交付目录下。用户在文件管理器里删掉 `out/`
 * 不产生任何事件、也不动任何对象——于是列举照旧、取回照旧。产物是快照这一条是设计，
 * 不能改。
 *
 * 第一次的裁决是**说真话**：列举时每行多回答一句「那个交付文件还在吗」，没了的标一句
 * 「交付目录中已不存在」，但**照样列出来**（理由记在
 * `openspec/changes/topos-pluggable-core/tasks.md`：这一页叫资料库不叫 `out` 目录）。
 *
 * 用户看了那一页之后拍板推翻：**没了的干脆别列**。代价他知道并接受——那些内容仍在
 * 对象库里、`library.fetch` 仍取得回，但界面上从此没有任何入口能碰到它们。
 *
 * ## 对账本身一字未改，它现在是过滤的判据
 *
 * **三态，不是两态**：还在 / 已经没了 / 说不出来（残骸、越界的名字、老宿主）。
 * **只有第二态被滤掉**。第三态照列——把"答不上来"当成"没了"滤掉，就是让一件其实还在
 * 的东西凭空消失，而用户没有任何办法分辨，也没有任何一处会报错。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { ToposHost } from '@/host.js';
import { searchLibrary, userArtifactRowsOf } from '@/library-rpc.js';
import { artifactLibraryFor, DEFAULT_OUTPUT_DIRNAME } from '@topos/plugin-artifact';
import type { ArtifactVia } from '@topos/plugin-artifact';

import { publishDelivered } from './support.js';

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
 * 两步都做才是产线的形态，而且下一步能只删其中一半——那正是用户干的事。
 * 落盘那一半走公用夹具（`publishDelivered`），本文件不另抄一份：抄出来的那份
 * 迟早与产线的落点漂移，而漂移的形态是这一整份用例默默测了个不存在的场景。
 */
async function deliver(
  host: ToposHost,
  workspaceId: string,
  name: string,
  via: ArtifactVia = 'publish',
): Promise<string> {
  await host.createWorkspace(workspaceId, workspaceId);
  return (await publishDelivered(host, workspaceId, name, { via })).file;
}

describe('列举时对一次账：交付目录里那个文件还在吗', () => {
  it('把 out 删光之后，那些行不再列出来', async () => {
    const host = await openHost();
    try {
      await deliver(host, 'w1', '报告.md');
      const workspace = await host.workspaceOf('w1');
      fs.rmSync(path.join(workspace.scope.root, DEFAULT_OUTPUT_DIRNAME), {
        recursive: true,
        force: true,
      });

      const rows = await searchLibrary(artifactLibraryFor(workspace), workspace.scope.root);

      expect(rows).toEqual([]);
    } finally {
      host.dispose();
    }
  });

  /**
   * **滤掉的只是列举这一条路，不是那件产物本身。**
   *
   * 记录仍在索引里、内容仍在对象库里、`library.retrieve` 仍取得回——一个拿着 id 的
   * 调用方（转录里那张产物卡、诊断页）不该因为用户删了 `out/` 就取不到东西。
   * 两件事捆在一起的话，一次"清理磁盘"会连带打穿已经发出去的引用。
   */
  it('不列出不等于删掉：记录与内容都还在，按 id 照样取得回', async () => {
    const host = await openHost();
    try {
      await deliver(host, 'w1', '报告.md');
      const workspace = await host.workspaceOf('w1');
      const library = artifactLibraryFor(workspace);
      const [entry] = await library.search();
      fs.rmSync(path.join(workspace.scope.root, DEFAULT_OUTPUT_DIRNAME), {
        recursive: true,
        force: true,
      });

      const lookup = await library.get(entry?.artifact.id ?? '');

      expect(lookup.kind).toBe('available');
      expect(new TextDecoder().decode(await library.fetch(entry?.artifact.id ?? ''))).toBe(
        '报告.md 的内容',
      );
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

  /**
   * **第三态是这次过滤最要命的那条边界。**
   *
   * 残骸（`recovered`）说不出自己对应交付目录里的哪个文件——那是"答不上来"，不是
   * "没了"。把它一起滤掉，一件其实还躺在盘上的东西会从列表里凭空消失，
   * 而没有任何一处会报错。
   */
  it('说不出落点的残骸照样列出来，且这一位仍然缺席', async () => {
    const host = await openHost();
    try {
      await deliver(host, 'w1', '残骸.bin', 'recovered');
      const workspace = await host.workspaceOf('w1');

      const rows = await searchLibrary(artifactLibraryFor(workspace), workspace.scope.root);

      expect(rows).toHaveLength(1);
      expect(rows[0]).not.toHaveProperty('delivered');
    } finally {
      host.dispose();
    }
  });

  /**
   * **工作区根都不知道的时候，一行都不许滤。**
   *
   * 那说明调用方压根没提供对账依据，此时"还在不在"整页都答不上来。按"没了"处理的话
   * 用户会看到一个空的资料库——而他的东西一件没少。
   */
  it('没有对账依据时整份原样列出，不做任何过滤', async () => {
    const host = await openHost();
    try {
      await deliver(host, 'w1', '报告.md');
      const workspace = await host.workspaceOf('w1');
      fs.rmSync(path.join(workspace.scope.root, DEFAULT_OUTPUT_DIRNAME), {
        recursive: true,
        force: true,
      });

      const rows = await searchLibrary(artifactLibraryFor(workspace));

      expect(rows).toHaveLength(1);
    } finally {
      host.dispose();
    }
  });
});

/**
 * **桌面端那一页走的是跨空间那一档**（`library.search-all`），因此过滤必须也在那条路上。
 * 只接单空间那条的话，用户实际看的那一页原样还是老样子——而两条路对同一件产物给出
 * 相反的答案，是本仓踩过好几次的那种分叉。
 */
describe('跨空间那一档同样滤掉盘上没了的', () => {
  it('一个空间的 out 被删光，总览里只剩另一个空间那几行', async () => {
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

      expect(rows.map((row) => row.name)).toEqual(['乙.md']);
    } finally {
      host.dispose();
    }
  });

  /**
   * **一个空间打不开时，它那几行的这一位是缺席的**（`searchAllLibraries` 取不到根）。
   * 那是第三态，不是"没了"——照列。
   */
  it('取不到工作区根的那个空间，它的产物照样在总览里', async () => {
    const host = await openHost();
    try {
      await deliver(host, 'w1', '甲.md');
      const workspace = await host.workspaceOf('w1');
      fs.rmSync(path.join(workspace.scope.root, DEFAULT_OUTPUT_DIRNAME), {
        recursive: true,
        force: true,
      });

      const rows = userArtifactRowsOf([
        { ...(await artifactLibraryFor(workspace).search())[0]!, workspaceId: 'w1' },
      ]);

      expect(rows.map((row) => row.name)).toEqual(['甲.md']);
    } finally {
      host.dispose();
    }
  });
});

it('删除 RPC 只移除目标工作区落地文件，历史快照仍可读取', async () => {
  const host = await openHost();
  try {
    const file = await deliver(host, 'one', 'same.md');
    const other = await deliver(host, 'two', 'same.md');
    const workspace = await host.workspaceOf('one');
    const library = artifactLibraryFor(workspace);
    const [entry] = await library.search();
    const id = entry!.artifact.id;
    const call = (confirmed: boolean) =>
      dispatchControl(host, {
        jsonrpc: '2.0',
        id: 8,
        method: 'library.delete',
        params: { id, workspaceId: 'one', confirmed },
      });
    expect(await call(false)).toHaveProperty('error');
    expect(fs.existsSync(file)).toBe(true);
    expect(JSON.parse(JSON.stringify(await call(true)))).toHaveProperty('result.deleted', true);
    expect(fs.existsSync(file)).toBe(false);
    expect(fs.existsSync(other)).toBe(true);
    expect(await searchLibrary(library, workspace.scope.root)).toEqual([]);
    expect((await library.get(id)).kind).toBe('available');
  } finally {
    host.dispose();
  }
});
