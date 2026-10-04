import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import config from '../../vitest.config.js';

const PACKAGE_ROOT = path.resolve(import.meta.dirname, '../..');

interface AcceptanceTsConfig {
  readonly compilerOptions?: {
    readonly paths?: Readonly<Record<string, readonly string[]>>;
  };
}

interface AcceptancePackage {
  readonly devDependencies?: Readonly<Record<string, string>>;
}

function sourceAliases(): Readonly<Record<string, string>> {
  const alias = (config as { resolve?: { alias?: unknown } }).resolve?.alias;
  return typeof alias === 'object' && alias !== null ? (alias as Record<string, string>) : {};
}

function typePaths(): Readonly<Record<string, readonly string[]>> {
  const document = JSON.parse(
    readFileSync(path.join(PACKAGE_ROOT, 'tsconfig.json'), 'utf8'),
  ) as AcceptanceTsConfig;
  return document.compilerOptions?.paths ?? {};
}

function declaredDevelopmentDependencies(): Readonly<Record<string, string>> {
  const document = JSON.parse(
    readFileSync(path.join(PACKAGE_ROOT, 'package.json'), 'utf8'),
  ) as AcceptancePackage;
  return document.devDependencies ?? {};
}

const ENTRIES = {
  '@topos/plugin-desktop-pet': '../topos-plugin-desktop-pet/src/index.ts',
  '@topos/plugin-external-agent': '../topos-plugin-external-agent/src/index.ts',
  '@topos/plugin-external-agent/node': '../topos-plugin-external-agent/src/node/index.ts',
} as const;

describe('验收包只加载一份插件源码身份', () => {
  it('直接导入的插件均由验收包声明为依赖', () => {
    const dependencies = declaredDevelopmentDependencies();
    expect(dependencies['@topos/plugin-desktop-pet']).toBe('workspace:*');
    expect(dependencies['@topos/plugin-external-agent']).toBe('workspace:*');
  });

  it('TypeScript 与 Vitest 对根入口和 Node 子入口使用同一源码文件', () => {
    const aliases = sourceAliases();
    const paths = typePaths();

    for (const [entry, relativeTarget] of Object.entries(ENTRIES)) {
      const expected = path.resolve(PACKAGE_ROOT, relativeTarget);
      expect(paths[entry], `${entry} 缺少 TypeScript 源码映射`).toEqual([relativeTarget]);
      expect(aliases[entry], `${entry} 缺少 Vitest 源码映射`).toBe(expected);
      expect(existsSync(expected), `${entry} 指向的源码不存在`).toBe(true);
    }
  });

  it('子入口优先于根入口解析', () => {
    const aliases = Object.keys(sourceAliases());
    expect(aliases.indexOf('@topos/plugin-external-agent/node')).toBeLessThan(
      aliases.indexOf('@topos/plugin-external-agent'),
    );
  });
});
