/**
 * 配置二级页对平台是通用的：入口只由目录里的声明生成（topos-plugin-config-subpage 裁决 6）。
 * App 非测试源码里不得出现原先占 route 槽、现已迁入插件页二级页的那几个界面的 id 与包名。
 *
 * 身份从各 owner 自己的清单读出来，不在平台一侧抄一份——抄下来的名单本身就是平台对插件的认识。
 * 放在验收包：它同时读插件清单与 App 源码，任何一包都不该自己越界去读对方。
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const PACKAGES_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const APP_SRC = path.join(PACKAGES_DIR, 'topos-app', 'src');

interface Manifest {
  readonly name: string;
  readonly toposPlugin?: {
    readonly declares?: {
      readonly surfaces?: readonly {
        readonly id: string;
        readonly slot: string;
        readonly settingsPlacement?: string;
      }[];
    };
  };
}

/** 声明了插件页配置界面（settings 槽、plugin 放置含缺省）的包：它们的界面 id 与包名平台不得认识。 */
function configOwners(): readonly {
  readonly name: string;
  readonly surfaceIds: readonly string[];
}[] {
  return readdirSync(PACKAGES_DIR)
    .filter((dir) => dir.startsWith('topos-plugin-'))
    .flatMap((dir) => {
      const manifest = JSON.parse(
        readFileSync(path.join(PACKAGES_DIR, dir, 'package.json'), 'utf8'),
      ) as Manifest;
      const surfaceIds = (manifest.toposPlugin?.declares?.surfaces ?? [])
        .filter(
          (one) =>
            one.slot === 'settings' &&
            (one.settingsPlacement === undefined || one.settingsPlacement === 'plugin'),
        )
        .map((one) => one.id);
      return surfaceIds.length === 0 ? [] : [{ name: manifest.name, surfaceIds }];
    });
}

function sourceFiles(root: string): readonly string[] {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(?:ts|tsx)$/.test(entry.name))
    .map((entry) => path.join(entry.parentPath, entry.name));
}

describe('App 源码不认识配置界面的 owner', () => {
  const owners = configOwners();

  it('至少枚举到四个配置界面 owner', () => {
    expect(owners.length).toBeGreaterThanOrEqual(4);
  });

  it('非测试源码里没有这些界面 id（带引号的字面量）与包名', () => {
    const needles = owners.flatMap((owner) => [
      owner.name,
      ...owner.surfaceIds.flatMap((id) => [`'${id}'`, `"${id}"`, `\`${id}\``]),
    ]);
    const files = sourceFiles(APP_SRC);
    expect(files.length).toBeGreaterThan(50);
    const leaks = files.flatMap((file) => {
      const text = readFileSync(file, 'utf8');
      return needles
        .filter((needle) => text.includes(needle))
        .map((needle) => `${path.relative(APP_SRC, file)}: ${needle}`);
    });

    expect(leaks).toEqual([]);
  });
});
