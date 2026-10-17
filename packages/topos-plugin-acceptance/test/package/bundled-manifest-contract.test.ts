/**
 * 随仓的每个插件包清单都能通过契约校验（含「同一插件至多一个插件页配置界面」这条收紧，
 * topos-plugin-config-subpage 裁决 1）。按 `package.json#toposPlugin` 枚举（含连接器与消息通道），不按包名前缀、不抄包名清单。
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { parseToposPluginManifest } from '@topos/plugin-contract';

const PACKAGES_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

/** 还停在 `protocol < 1.8` 的存量插件（20 个）；升协议并声明 internalTerms 后从这里删。 */
const PRE_1_8_PLUGINS: readonly string[] = [
  'topos-assistant-channel-wecom',
  'topos-assistant-channel-weixin',
  'topos-connector-canva',
  'topos-connector-feishu',
  'topos-connector-github',
  'topos-connector-netease-mail',
  'topos-connector-notion',
  'topos-connector-tencent-meeting',
  'topos-plugin-app-theme',
  'topos-plugin-assistant-channels',
  'topos-plugin-context',
  'topos-plugin-document-render',
  'topos-plugin-image-generation',
  'topos-plugin-image-understanding',
  'topos-plugin-mcp',
  'topos-plugin-skill',
  'topos-plugin-trajectory',
  'topos-plugin-web',
  'topos-plugin-wiki',
  'topos-plugin-workflow',
];

function declaresInternalTerms(raw: string): boolean {
  const declares = (JSON.parse(raw) as { toposPlugin: { declares?: Record<string, unknown> } })
    .toposPlugin.declares;
  return Array.isArray(declares?.internalTerms);
}

function belowInternalTermsProtocol(raw: string): boolean {
  const protocol = (JSON.parse(raw) as { toposPlugin: { protocol: string } }).toposPlugin.protocol;
  const [major = 0, minor = 0] = protocol.split('.').map(Number);
  return major < 1 || (major === 1 && minor < 8);
}

function bundledManifests(): readonly { readonly dir: string; readonly raw: string }[] {
  return readdirSync(PACKAGES_DIR)
    .map((dir) => ({ dir, file: path.join(PACKAGES_DIR, dir, 'package.json') }))
    .flatMap(({ dir, file }) => {
      const raw = readFileSync(file, 'utf8');
      return (JSON.parse(raw) as { toposPlugin?: unknown }).toposPlugin === undefined
        ? []
        : [{ dir, raw }];
    });
}

describe('随仓插件清单通过契约校验', () => {
  it('至少枚举到若干个带 toposPlugin 的包', () => {
    expect(bundledManifests().length).toBeGreaterThan(5);
  });

  it('逐个解析都不抛', () => {
    for (const { dir, raw } of bundledManifests()) {
      expect(() => parseToposPluginManifest(raw), dir).not.toThrow();
    }
  });

  /*
   * **随仓插件必须表态 `declares.internalTerms`**（可以是空数组）。它是插件自报的「内部写法」，
   * 平台据此告诉模型别把它们端给用户；漏报只会退回既有行为，所以「没写」和「评估过、没有」
   * 在文件里必须分得开——只有显式写出来，评审才看得出作者想过这件事。
   * 词是内部英文标识，不含通用词（`web`、`context` 这类日常词写进去会让模型对用户也不敢用）。
   *
   * 这个字段要求 `protocol >= 1.8`，而下面这 20 个插件还停在更低的版本。它们列在 `PRE_1_8_PLUGINS`
   * 里作为**封闭名单**：名单只许缩短（升到 1.8 并声明后必须从名单删掉，否则下面的用例会红），
   * 不在名单里的插件一律必须声明——新插件不能靠写低协议版本绕过这一条。
   */
  it('不在封闭名单里的随仓插件都显式声明了 internalTerms（可为空数组）', () => {
    const undeclared = bundledManifests()
      .filter(({ dir, raw }) => !PRE_1_8_PLUGINS.includes(dir) && !declaresInternalTerms(raw))
      .map(({ dir }) => dir);
    expect(undeclared).toEqual([]);
  });

  it('封闭名单每一项都仍低于 1.8 且仍未声明，名单之外没有遗漏', () => {
    const byDir = new Map(bundledManifests().map(({ dir, raw }) => [dir, raw]));
    const stale = PRE_1_8_PLUGINS.filter((dir) => {
      const raw = byDir.get(dir);
      return raw === undefined || !belowInternalTermsProtocol(raw) || declaresInternalTerms(raw);
    });
    expect(stale).toEqual([]);
  });
});
