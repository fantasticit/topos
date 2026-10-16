/**
 * 随仓的每个插件包清单都能通过契约校验（含「同一插件至多一个插件页配置界面」这条收紧，
 * topos-plugin-config-subpage 裁决 1）。按前缀枚举，不抄包名清单。
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { parseToposPluginManifest } from '@topos/plugin-contract';

const PACKAGES_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function bundledManifests(): readonly { readonly dir: string; readonly raw: string }[] {
  return readdirSync(PACKAGES_DIR)
    .filter((name) => name.startsWith('topos-plugin-'))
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
});
