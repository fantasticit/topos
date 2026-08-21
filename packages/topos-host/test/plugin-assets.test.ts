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
 */
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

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

async function seed(options: { trusted: boolean }): Promise<{ home: string; id: string }> {
  const home = await tempHome();
  const id = 'demo-surface';
  const root = plantPluginPackage(home, id);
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
