/**
 * 随仓的每个插件包清单都能通过契约校验（含「同一插件至多一个插件页配置界面」这条收紧，
 * topos-plugin-config-subpage 裁决 1）。按 `package.json#toposPlugin` 枚举（含连接器与消息通道），不按包名前缀、不抄包名清单。
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { parseToposPluginManifest } from '@topos/plugin-contract';

import { GENERIC_TERMS } from './support/neutral-vocabulary-generic.js';

const PACKAGES_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function declaresInternalTerms(raw: string): boolean {
  const declares = (JSON.parse(raw) as { toposPlugin: { declares?: Record<string, unknown> } })
    .toposPlugin.declares;
  return Array.isArray(declares?.internalTerms);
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
   * 词是内部英文标识或「X 块」一类的内部叫法；会误伤平台通用场景的日常词，在中性词门禁的
   * 通用词表里带理由放行，而不是声明为空。
   *
   * 这个字段要求 `protocol >= 1.8`，随仓插件已全部升到 1.8，不再有低协议的豁免名单：
   * 新插件不能靠写低协议版本绕过这一条。
   */
  it('每个随仓插件都显式声明了 internalTerms（可为空数组）', () => {
    const undeclared = bundledManifests()
      .filter(({ raw }) => !declaresInternalTerms(raw))
      .map(({ dir }) => dir);
    expect(undeclared).toEqual([]);
  });

  /*
   * internalTerms 不含通用词：登记进通用词表的词（平台里有日常词义、没装插件也成立）若同时被
   * 某个插件声明为内部词，模型就对用户也不敢用它。两者互斥，要么改词，要么不声明。
   */
  it('internalTerms 不含通用词表里的词', () => {
    const clashes = bundledManifests().flatMap(({ dir, raw }) => {
      const terms = (
        JSON.parse(raw) as { toposPlugin: { declares?: { internalTerms?: readonly string[] } } }
      ).toposPlugin.declares?.internalTerms;
      return (terms ?? []).filter((term) => term in GENERIC_TERMS).map((term) => `${dir}:${term}`);
    });
    expect(clashes).toEqual([]);
  });
});
