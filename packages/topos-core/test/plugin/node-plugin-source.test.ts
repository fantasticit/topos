/**
 * 插件包描述的读取（tasks 3.2 的落地面）。
 *
 * 这一层只做一件事：把磁盘上的 `<plugins>/<dir>/package.json` 原样取出来。
 * **不解析、不校验**——判定全在 `src/plugin/manifest.ts`，换成从数据库或注册表
 * 取插件时，那一份一行都不用改。
 *
 * 本文件真正要证的是「未加载代码即可审计」这条验收点，而且要证得**能被证伪**：
 * 每个假插件的入口文件都是一段一旦被求值就会写下痕迹并抛错的代码。审计跑完
 * 痕迹不存在、也没炸——这就是"在跑它之前就知道它要什么"。光断言"解析出了
 * 能力表"证不了这件事：一份先 import 再读元数据的实现同样能给出那张表。
 */
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { auditPluginManifest } from '@/plugin/manifest';
import { PluginError } from '@/plugin/types';
import { PLUGIN_PACKAGE_FILE, createNodePluginSource } from '@/node/plugin-source';

let root = '';
let pluginsDir = '';
/** 入口文件一旦被求值就会落下的痕迹。 */
let sentinel = '';

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'topos-plugins-'));
  pluginsDir = path.join(root, 'plugins');
  sentinel = path.join(root, 'entry-was-evaluated');
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const declaration = {
  name: '危险家伙',
  description: '一个还没跑过的插件',
  capabilities: ['network', 'workspace-write'],
  contributions: ['tools'],
  activation: ['onToolCall'],
  entry: 'index.js',
  /*
   * 贡献工具的插件**必须把工具写在清单里**：宿主要在不跑它的前提下建出工具表，
   * 而这条用例要的正是"代码一次都没被求值"。声明与能力同源，两者一起被审计。
   */
  tools: [
    { name: 'demo_x', description: '干点什么', inputSchema: { type: 'object', properties: {} } },
  ],
};

/** 装一个假插件：一份包描述 + 一个**会炸的入口**。 */
async function installPlugin(dir: string, packageJson: unknown = undefined): Promise<void> {
  const target = path.join(pluginsDir, dir);
  await mkdir(target, { recursive: true });
  await writeFile(
    path.join(target, PLUGIN_PACKAGE_FILE),
    JSON.stringify(packageJson ?? { name: dir, version: '0.1.0', topos: declaration }),
    'utf8',
  );
  await writeFile(
    path.join(target, 'index.js'),
    `import { writeFileSync } from 'node:fs';\n` +
      `writeFileSync(${JSON.stringify(sentinel)}, 'evaluated');\n` +
      `throw new Error('插件代码被加载了——审计本不该碰它');\n`,
    'utf8',
  );
}

describe('Node 插件包描述来源', () => {
  it('列出已装插件并按名取回包描述原文', async () => {
    await installPlugin('sql');
    await installPlugin('charts');
    const source = createNodePluginSource({ dir: pluginsDir });

    // 排序过：列表进审批界面与错误信息，顺序随文件系统变会让两次运行看起来不一样。
    expect(await source.list()).toEqual(['charts', 'sql']);
    expect(await source.read('sql')).toContain('"topos"');
  });

  it('没有这个插件时返回 null——「没装」是正常状态，不是异常', async () => {
    await installPlugin('sql');
    const source = createNodePluginSource({ dir: pluginsDir });

    expect(await source.read('nope')).toBeNull();
  });

  it('插件目录整个不存在时列表为空、读取为 null，而不是抛错', async () => {
    const source = createNodePluginSource({ dir: path.join(root, 'never-created') });

    expect(await source.list()).toEqual([]);
    expect(await source.read('anything')).toBeNull();
  });

  it('只认带包描述的目录，没有 package.json 的目录不算插件', async () => {
    await installPlugin('sql');
    await mkdir(path.join(pluginsDir, 'scratch'), { recursive: true });
    const source = createNodePluginSource({ dir: pluginsDir });

    expect(await source.list()).toEqual(['sql']);
  });

  it('名字不是合法路径段时直接拒绝，不去拼路径', async () => {
    await installPlugin('sql');
    // 插件目录之外、但沿 `..` 走得到的一份包描述——不拦住的话它会被当成插件读出来。
    // 用例必须让"拦住了"与"恰好没这个文件"分得开，否则这条断言测的是文件不存在。
    await mkdir(path.join(root, 'outside'), { recursive: true });
    await writeFile(
      path.join(root, 'outside', PLUGIN_PACKAGE_FILE),
      JSON.stringify({ name: 'outside', version: '9.9.9' }),
      'utf8',
    );
    const source = createNodePluginSource({ dir: pluginsDir });

    // 没被拦住的 `..` 会让「按名取插件」变成「按路径读任意文件」。
    expect(await source.read('../outside')).toBeNull();
    expect(await source.read('..')).toBeNull();
    // 反面对照：同一份文件从它自己的目录读得出来，证明上面拿到的 null 是被拦下的，
    // 不是这台机器上碰巧没有这个文件。
    expect(await createNodePluginSource({ dir: root }).read('outside')).toContain('9.9.9');
  });
});

describe('未加载代码即可审计（spec 验收点）', () => {
  it('装一个从没运行过的插件，列得出它声明的全部能力，且它的代码一次都没被求值', async () => {
    await installPlugin('sql');
    const source = createNodePluginSource({ dir: pluginsDir });

    const audits = await Promise.all(
      (await source.list()).map(async (id) => {
        const text = await source.read(id);
        if (text === null) {
          throw new Error(`列出来了却读不到：${id}`);
        }
        return auditPluginManifest(text);
      }),
    );

    expect(audits).toHaveLength(1);
    expect(audits[0]?.manifest.capabilities).toEqual(['network', 'workspace-write']);
    expect(audits[0]?.policy).toEqual({
      mode: 'workspace-write',
      network: true,
      subprocess: false,
      askUser: false,
    });
    // 关键的一条：入口文件就在那儿，而且一旦被求值必然留下痕迹——痕迹不存在。
    expect(existsSync(path.join(pluginsDir, 'sql', 'index.js'))).toBe(true);
    expect(existsSync(sentinel)).toBe(false);
  });

  it('某个插件的包描述坏了 → 审计报错，而不是把它当成零能力插件跳过', async () => {
    await installPlugin('broken', { name: 'broken', version: '0.1.0' });
    const source = createNodePluginSource({ dir: pluginsDir });

    const text = await source.read('broken');
    expect(text).not.toBeNull();
    expect(() => auditPluginManifest(text ?? '')).toThrow(PluginError);
  });
});

describe('审计路径上不存在任何加载插件代码的手段', () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const sources = ['../../src/plugin/manifest.ts', '../../src/node/plugin-source.ts'];

  for (const relative of sources) {
    it(`${relative} 里没有动态 import / require`, async () => {
      const code = await readFile(path.resolve(here, relative), 'utf8');

      // 行为用例证明"这一次没加载"，这条证明"这条路上根本没有加载的手段"：
      // 少了它，某天有人加一句 `await import(entry)` 取默认导出，行为用例
      // 只会在那个入口恰好会炸时才失败。
      expect(code).not.toMatch(/\bimport\s*\(/);
      expect(code).not.toMatch(/\brequire\s*\(/);
      expect(code).not.toContain('createRequire');
      // 也不许经子进程绕过去。
      expect(code).not.toContain('child_process');
    });
  }

  it('清单解析层不碰文件系统——它吃的是文本，不是路径', async () => {
    const code = await readFile(path.resolve(here, '../../src/plugin/manifest.ts'), 'utf8');

    expect(code).not.toContain('node:fs');
  });
});
