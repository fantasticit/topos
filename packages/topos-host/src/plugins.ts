import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parsePluginManifest, type PluginManifest } from '@topos/core';

/**
 * **宿主自带的插件**所在目录。
 *
 * 自带一份是为了让"插件"这件事有个能跑的样板：装了 Topos 的人打开插件页就看得见它，
 * 想写自己的插件照着那两个文件抄（清单 + 入口）。躺在仓库里没人知道的示例等于没有。
 *
 * 从本模块位置回推包根，`src/` 与 `dist/` 到包根都是一级（与 `HOST_PROMPTS_DIR` 同一手法）。
 * 目录要随包发布：`package.json` 的 `files` 少了它，装完包的宿主就没有自带插件，
 * 而**没有任何地方会报错**——插件页只是空着。
 */
export const BUNDLED_PLUGINS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'plugins',
);

export interface DiscoveredPlugin {
  readonly id: string;
  /** 包根的绝对路径。起进程时的入口按它拼。 */
  readonly root: string;
  readonly enabled: boolean;
  /** 自带的那些。界面据它说明"这是随 Topos 一起来的"。 */
  readonly bundled: boolean;
  readonly manifest?: PluginManifest | undefined;
  /** 清单坏了时的理由。**坏一个不该让其余从页面上消失**。 */
  readonly error?: string | undefined;
}

/**
 * 列出这台机器上的插件：**自带的 + 用户装的**。
 *
 * 同名以用户装的为准——他自己装了一份，说明他要的是那一份，而不是我们捆的那个。
 * 自带的**默认不启用**：它要调外部端点、要读工作区，开不开是用户点头的事。
 */
export async function discoverPlugins(
  userPluginsDir: string,
  enabled: ReadonlySet<string>,
): Promise<readonly DiscoveredPlugin[]> {
  const found = new Map<string, DiscoveredPlugin>();
  // 先自带、后用户：同名时后写的覆盖前面那份。
  for (const [dir, bundled] of [
    [BUNDLED_PLUGINS_DIR, true],
    [userPluginsDir, false],
  ] as const) {
    for (const one of readDir(dir, bundled, enabled)) {
      found.set(one.id, one);
    }
  }
  return [...found.values()];
}

/** 扫一层目录：每个子目录一个 `package.json`。目录不在就是没有，不是错。 */
function readDir(
  dir: string,
  bundled: boolean,
  enabled: ReadonlySet<string>,
): readonly DiscoveredPlugin[] {
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const rows: DiscoveredPlugin[] = [];
  for (const name of names) {
    const root = path.join(dir, name);
    const file = path.join(root, 'package.json');
    if (!fs.existsSync(file)) {
      continue;
    }
    try {
      const manifest = parsePluginManifest(fs.readFileSync(file, 'utf8'));
      rows.push({ id: manifest.id, root, bundled, enabled: enabled.has(manifest.id), manifest });
    } catch (error) {
      /*
       * 坏清单**只坏它自己**：用不了的插件要在页面上露面并说明坏在哪，
       * 用户才改得动它。整张表一起塌掉的话，他连"还有别的插件"都不知道。
       */
      rows.push({
        id: name,
        root,
        bundled,
        enabled: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return rows;
}

/**
 * 取一份插件的包描述原文。**按发现器解析包根**，不假定它在用户目录下。
 *
 * 这条存在的理由是一次实测事故：`plugin.list` 改用了发现器（自带 + 用户装的），
 * 而审计与启用还按 `<home>/plugins/<id>/package.json` 去 `DocStore` 里读——自带的那份
 * 根本不在那个目录。于是插件列得出来、点启用却过不了审计，用户卡在"看得见摸不着"。
 *
 * **同一个东西不许有两条查找路径**：这个函数就是那唯一一条。
 */
export async function manifestTextOf(
  userPluginsDir: string,
  pluginId: string,
): Promise<string | undefined> {
  const found = await discoverPlugins(userPluginsDir, new Set());
  const target = found.find((one) => one.id === pluginId);
  if (target === undefined) {
    return undefined;
  }
  try {
    return fs.readFileSync(path.join(target.root, 'package.json'), 'utf8');
  } catch {
    return undefined;
  }
}
