/**
 * `@topos/plugin-work/wire` 凭什么能被界面引用：**它的模块图里没有运行时**。
 *
 * 界面跑在 webview 里；有人在 `src/wire/` 里 import 了 `@topos/core` 根入口或 `node:*`，
 * Vite 照样打包通过，等到用户打开应用才白屏。判据因此落在「这几份文件 import 了什么」上：
 * 只许包内相对路径与 `@topos/plugin-contract`（纯函数，算插件事件类型用）。
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { WORK_PLUGIN_ID } from '@/wire/events';

const here = path.dirname(fileURLToPath(import.meta.url));
const wireRoot = path.join(here, '../../src/wire');
const ALLOWED_PACKAGES: ReadonlySet<string> = new Set(['@topos/plugin-contract']);

function specifiersOf(source: string): readonly string[] {
  return [...source.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)].map(
    (match) => match[1] ?? '',
  );
}

describe('wire 窄入口', () => {
  it('只引包内相对路径与插件契约，不引内核与 Node', () => {
    const foreign = readdirSync(wireRoot)
      .filter((file) => file.endsWith('.ts'))
      .flatMap((file) =>
        specifiersOf(readFileSync(path.join(wireRoot, file), 'utf8'))
          .filter((spec) => !spec.startsWith('./') && !ALLOWED_PACKAGES.has(spec))
          .map((spec) => `${file}: ${spec}`),
      );

    expect(foreign).toEqual([]);
  });

  it('判据本身认得出越界的 import', () => {
    expect(
      specifiersOf("import { x } from '@topos/core';\nimport('node:fs');").filter(
        (spec) => !spec.startsWith('./') && !ALLOWED_PACKAGES.has(spec),
      ),
    ).toEqual(['@topos/core', 'node:fs']);
  });

  it('插件身份与包名逐字相同', () => {
    const manifest = JSON.parse(readFileSync(path.join(here, '../../package.json'), 'utf8')) as {
      readonly name: string;
      readonly exports: Readonly<Record<string, unknown>>;
    };

    expect(WORK_PLUGIN_ID).toBe(manifest.name);
    expect(Object.keys(manifest.exports)).toContain('./wire');
  });
});
