/**
 * **已授信插件的前端资源这条路**：谁的字节进得了页面。
 *
 * 这一层守的是两件事，两件都不能靠"目录名对得上"糊过去：
 *
 *  1. **授信**——账本里那份摘要与此刻磁盘上的对得上才给。批过之后往目录里丢一个
 *     文件，摘要就变了，于是这条路当场关上。这正是"授信的是插件作者，不是插件
 *     目录里此刻躺着的那个文件"那句话的可执行形式。
 *  2. **路径**——`..` 与软链两种越狱形态都得挡住，且判定复用沙箱那一条链
 *     （`resolveWithinWorkspace`：先 realpath 再词法规范化），不自己写一份。
 *
 * 外加一条**代价**上的判据（不是口味）：一次请求只许对**被请求的那一个包**算摘要。
 * 判法见 `digestedPackages`——数的是"哪几个包的字节被读进了摘要"，不是墙钟时间。
 */
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { createAgentHomeLayout, type AgentHomeLayout } from '@topos/core';

import { parsePluginAssetPath, readPluginAsset } from '@/plugin-assets.js';

import {
  nodePathResolver,
  plantLedger,
  plantPluginPackage,
  trustPlantedPlugin,
} from './plugin-fixture.js';
import { tempHome } from './support.js';

const resolver = nodePathResolver;

/**
 * **数一次请求到底读了谁的字节。**
 *
 * 替身只包 `readFile` 一层、其余原样转发：摘要那一步在 core 里，从本包这一侧
 * 够不着它的函数，但够得着它对文件系统的动作——而"读了哪些文件"恰恰就是代价本身。
 *
 * 刻意不断言墙钟时间：那在并行跑用例的机器上必然 flaky（本仓踩过），而且时间快了
 * 也答不出"是不是真的只算了一个包"。
 */
const probe = vi.hoisted(() => ({ reads: [] as string[] }));

vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>();
  const readFile = (...args: Parameters<typeof real.readFile>): Promise<unknown> => {
    probe.reads.push(String(args[0]));
    return real.readFile(...args);
  };
  return { ...real, default: real, readFile };
});

/**
 * 摘要读过哪几个包。
 *
 * 判据是**包入口 `index.mjs` 被读过**：整棵树逐文件读只发生在算摘要那一步，而
 * 资源那条路发出去的是 `ui/index.js`，两者分得开。于是这份名单的长度就是
 * "这一次请求替几个包 hash 了整棵树"。
 */
function digestedPackages(home: string, reads: readonly string[]): string[] {
  const dir = `${path.join(home, 'plugins')}${path.sep}`;
  return reads
    .filter((one) => one.startsWith(dir) && path.basename(one) === 'index.mjs')
    .map((one) => path.relative(path.join(home, 'plugins'), one).split(path.sep)[0] ?? '')
    .sort();
}

async function seed(options: {
  trusted: boolean;
  declareUi?: boolean;
}): Promise<{ home: string; id: string }> {
  const home = await tempHome();
  const id = 'demo-surface';
  const root = plantPluginPackage(home, id, {
    ...(options.declareUi === undefined ? {} : { declareUi: options.declareUi }),
  });
  writeFileSync(path.join(root, 'ui', 'index.js'), 'globalThis.__demo = 1;\n');
  if (options.trusted) {
    await trustPlantedPlugin(home, id);
  }
  return { home, id };
}

function layoutOf(home: string): AgentHomeLayout {
  return createAgentHomeLayout(home);
}

describe('已授信插件的前端资源', () => {
  it('批过且没变，资源取得到，且带得出可执行的 MIME', async () => {
    const { home, id } = await seed({ trusted: true });
    const result = await readPluginAsset({
      layout: layoutOf(home),
      resolver,
      pluginId: id,
      path: 'ui/index.js',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.bytes.toString('utf8')).toBe('globalThis.__demo = 1;\n');
    expect(result.contentType).toBe('text/javascript; charset=utf-8');
  });

  /**
   * **一次请求 = 一个包的摘要**，与盘上装了几个插件无关。
   *
   * 这条曾经是坏的：`readPluginAsset` 先普查全部包（逐包 hash 整棵树，含
   * `node_modules/`）再从结果里 `find` 出那一个。一张摆 N 个头像的目录页于是要付
   * N × 全量 的同步哈希，全落在 sidecar 那一条事件循环上——**同一条循环还在跑控制面**，
   * 现象不是"头像慢"，是整个界面在目录页打开时卡住。
   */
  it('一次资源请求只对被请求的那个包算摘要——盘上另外几个包的字节一个都不读', async () => {
    const { home, id } = await seed({ trusted: true });
    plantPluginPackage(home, 'bystander-one');
    plantPluginPackage(home, 'bystander-two');
    probe.reads.length = 0;

    const result = await readPluginAsset({
      layout: layoutOf(home),
      resolver,
      pluginId: id,
      path: 'ui/index.js',
    });

    expect(result.ok).toBe(true);
    expect(digestedPackages(home, probe.reads)).toEqual([id]);
  });

  it('没批过的插件，资源取不到——目录在、文件在，仍然不给', async () => {
    const { home, id } = await seed({ trusted: false });
    const result = await readPluginAsset({
      layout: layoutOf(home),
      resolver,
      pluginId: id,
      path: 'ui/index.js',
    });
    expect(result).toMatchObject({ ok: false, status: 403 });
  });

  it('批过之后往目录里丢一个新文件：整个插件的资源当场都不给了', async () => {
    const { home, id } = await seed({ trusted: true });
    // 用户批的是**那一份内容**。多这一个文件，它就不是那一份了。
    writeFileSync(path.join(home, 'plugins', id, 'ui', 'evil.js'), 'globalThis.__evil = 1;\n');
    const result = await readPluginAsset({
      layout: layoutOf(home),
      resolver,
      pluginId: id,
      path: 'ui/index.js',
    });
    expect(result).toMatchObject({ ok: false, status: 403 });
  });

  it('`..` 穿不出插件目录', async () => {
    const { home, id } = await seed({ trusted: true });
    writeFileSync(path.join(home, 'secret.js'), 'globalThis.__secret = 1;\n');
    const result = await readPluginAsset({
      layout: layoutOf(home),
      resolver,
      pluginId: id,
      path: '../../secret.js',
    });
    expect(result).toMatchObject({ ok: false, status: 403 });
  });

  it('软链越狱在**摘要那一道**就断了：带软链的插件连"批得过"都做不到', async () => {
    const home = await tempHome();
    const id = 'linky';
    const root = plantPluginPackage(home, id);
    writeFileSync(path.join(root, 'ui', 'index.js'), 'globalThis.__demo = 1;\n');
    writeFileSync(path.join(home, 'secret.js'), 'globalThis.__secret = 1;\n');
    symlinkSync(path.join(home, 'secret.js'), path.join(root, 'ui', 'out.js'));
    // 账本里**真有**它的一条记录——挡住它的不是"没批过"。
    plantLedger(home, [{ id, digest: 'sha256:0000' }]);
    const result = await readPluginAsset({
      layout: layoutOf(home),
      resolver,
      pluginId: id,
      path: 'ui/out.js',
    });
    /*
     * **判据是 404 不是 403**，这一条有区分力：
     *
     *  - `403` = "发现了它，但没批过 / 内容变了"；
     *  - `404` = "它连候选都不是"。
     *
     * 软链落在后者，因为 `kernelPluginDigest` 对树里的任何软链直接抛
     * （`plugin-digest-failed`）——**算不出摘要就没有可授信的对象**，账本里那条
     * 记录再怎么写都兑不出来。这比路径判定更早、也更彻底。
     *
     * 如实记下来：正因为这道闸在前面，`readWithinPlugin` 里那次 realpath 对
     * "插件目录内部的软链"是够不着的，它守的是插件根**之上**那段路径
     * （macOS 的 `/var` → `/private/var` 就是一例）与将来摘要规矩被放松的情形。
     */
    expect(result).toMatchObject({ ok: false, status: 404 });
  });

  it('绝对路径也要过边界——"调用方给的是绝对路径"不是放行的理由', async () => {
    const { home, id } = await seed({ trusted: true });
    writeFileSync(path.join(home, 'secret.js'), 'globalThis.__secret = 1;\n');
    const result = await readPluginAsset({
      layout: layoutOf(home),
      resolver,
      pluginId: id,
      path: path.join(home, 'secret.js'),
    });
    expect(result).toMatchObject({ ok: false, status: 403 });
  });

  it('盘上没有这个插件，是 404 而不是 403——两者要分得开', async () => {
    const { home } = await seed({ trusted: true });
    const result = await readPluginAsset({
      layout: layoutOf(home),
      resolver,
      pluginId: 'nobody',
      path: 'ui/index.js',
    });
    expect(result).toMatchObject({ ok: false, status: 404 });
  });

  it('插件目录里没有这个文件，是 404', async () => {
    const { home, id } = await seed({ trusted: true });
    const result = await readPluginAsset({
      layout: layoutOf(home),
      resolver,
      pluginId: id,
      path: 'ui/missing.js',
    });
    expect(result).toMatchObject({ ok: false, status: 404 });
  });

  it('没有扩展名的路径连闭集都够不着——目录名正是这一种', async () => {
    const { home, id } = await seed({ trusted: true });
    const result = await readPluginAsset({
      layout: layoutOf(home),
      resolver,
      pluginId: id,
      path: 'ui',
    });
    expect(result).toMatchObject({ ok: false, status: 403 });
  });

  it('名字像资源的目录也取不到——判据是"它是不是文件"，不是"它叫什么"', async () => {
    const home = await tempHome();
    const id = 'demo-surface';
    const root = plantPluginPackage(home, id);
    writeFileSync(path.join(root, 'ui', 'index.js'), 'globalThis.__demo = 1;\n');
    mkdirSync(path.join(root, 'ui', 'bundle.js'));
    writeFileSync(path.join(root, 'ui', 'bundle.js', 'real.js'), 'globalThis.__inner = 1;\n');
    await trustPlantedPlugin(home, id);
    const result = await readPluginAsset({
      layout: layoutOf(home),
      resolver,
      pluginId: id,
      path: 'ui/bundle.js',
    });
    expect(result).toMatchObject({ ok: false, status: 404 });
  });

  it('扩展名不在闭集里就不给——MIME 是白名单，不是"猜一个"', async () => {
    const home = await tempHome();
    const id = 'demo-surface';
    const root = plantPluginPackage(home, id);
    writeFileSync(path.join(root, 'ui', 'index.js'), 'globalThis.__demo = 1;\n');
    writeFileSync(path.join(root, 'ui', 'notes.md'), '# 不该被当资源发出去\n');
    await trustPlantedPlugin(home, id);
    const result = await readPluginAsset({
      layout: layoutOf(home),
      resolver,
      pluginId: id,
      path: 'ui/notes.md',
    });
    expect(result).toMatchObject({ ok: false, status: 403 });
  });
});

describe('资源 URL 的解析', () => {
  it('第一段是插件 id，其余是插件目录内的相对路径', () => {
    expect(parsePluginAssetPath('/plugin-asset/demo/ui/index.js')).toEqual({
      pluginId: 'demo',
      path: 'ui/index.js',
    });
  });

  /**
   * **跨包契约**：界面那边 `pluginAssetUrl()` 拼出来的就是这个形状（相对路径整体
   * 编码，于是 `/` 变成 `%2F`）。两个包各写各的，中间没有编译期约束——这条用例
   * 是它们之间唯一咬合的地方。
   */
  it('认得界面拼出来的那一种：相对路径整体编码', () => {
    expect(parsePluginAssetPath('/plugin-asset/demo/ui%2Findex.js')).toEqual({
      pluginId: 'demo',
      path: 'ui/index.js',
    });
  });

  it('百分号编码要解开——否则 `%2e%2e` 会绕过后面那道路径判定', () => {
    expect(parsePluginAssetPath('/plugin-asset/demo/%2e%2e%2fsecret.js')).toEqual({
      pluginId: 'demo',
      path: '../secret.js',
    });
  });

  it('不是这条路的、缺插件 id 的、缺文件路径的，一律不认', () => {
    expect(parsePluginAssetPath('/control')).toBeUndefined();
    expect(parsePluginAssetPath('/plugin-asset/')).toBeUndefined();
    expect(parsePluginAssetPath('/plugin-asset/demo')).toBeUndefined();
    expect(parsePluginAssetPath('/plugin-asset/demo/')).toBeUndefined();
  });
});

/**
 * **「它贡献了一位专家」不等于「它可以在页面里跑代码」。**
 *
 * 页面那一侧对**每一个已授信且装上了的**插件都会去探一次 `ui/index.js`，探得通就
 * `import()`——而那段代码与应用同 realm、同权限（裁决全文在
 * `topos-app/src/plugin-surface.ts`：本轮没有隔离）。于是一个只为专家点的头，会变成
 * 一段第三方代码拿到控制面的全部权限，**而确认卡片上只说了"它贡献了一个专家"**。
 *
 * 闸放在这一侧不是随手选的位置：`plugin-surface.ts` 自己写着"真正的闸在 sidecar
 * 那一侧，页面这边就算把条件删了，服务端照样不给"。这几条钉的就是那句话。
 */
describe('前端入口要在清单里声明过，宿主才发可执行 JS', () => {
  it('没声明前端入口的插件，它的 ui/index.js 不进页面——即使批过、即使文件就在那儿', async () => {
    const { home, id } = await seed({ trusted: true, declareUi: false });

    const result = await readPluginAsset({
      layout: layoutOf(home),
      resolver,
      pluginId: id,
      path: 'ui/index.js',
    });

    expect(result).toMatchObject({ ok: false, status: 403 });
  });

  it('声明了就照发：这一档判的是"它声明没声明"，不是"这个路径对不对"', async () => {
    const { home, id } = await seed({ trusted: true });

    const result = await readPluginAsset({
      layout: layoutOf(home),
      resolver,
      pluginId: id,
      // **不是声明里那个路径**：同 realm 的代码 import 进来的每个文件都已经同权限，
      // 逐文件放行买不到任何东西，只会让模块图断在第二跳。
      path: 'ui/index.js',
    });

    expect(result.ok).toBe(true);
  });

  /**
   * **不可执行的资源不受这一档影响**：专家的头像走的正是这条路（D3），一个只贡献
   * 专家的插件必须发得出它的图，否则这一刀顺手把头像那条路砍了。
   */
  it('图片照发：这一档管的是可执行的字节，不是整个目录', async () => {
    const { home, id } = await seed({ trusted: true, declareUi: false });
    writeFileSync(path.join(home, 'plugins', id, 'ui', 'avatar.svg'), '<svg/>');
    await trustPlantedPlugin(home, id);

    const result = await readPluginAsset({
      layout: layoutOf(home),
      resolver,
      pluginId: id,
      path: 'ui/avatar.svg',
    });

    expect(result.ok).toBe(true);
  });
});
