/**
 * 本机编程助手插件的领域字节不在 App 包里（硬切 C8-6，design §23.15）：页面、检视分区、轮次脚注、详情面板与
 * 输入框扩展都已迁成 External 自己的隔离界面，具名回复改由通用 `speech` 帧画。按**领域字节**扫，不按
 * 包名：命名空间、control 名、旧帧类型、旧 DTO 字段与 `External*` 组件 / 类型名，任何一个出现在 App 的
 * 源码、用例、gallery 或构建配置里，都说明平台仍在替 External 说话。
 *
 * **待迁出名单只许缩**，现在为空。
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { externalHitsIn, filesUnder } from '../fixtures/local-engines-domain-scan.js';

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '../../../..');
const APP_ROOTS = [
  'packages/topos-app/src',
  'packages/topos-app/test',
  'packages/topos-app/gallery',
  'packages/topos-app/package.json',
  'packages/topos-app/tsconfig.json',
  'packages/topos-app/vite.config.ts',
  'packages/topos-app/vitest.alias.ts',
] as const;
describe('App 不含 External Agent 的领域字节', () => {
  const hits = externalHitsIn(WORKSPACE_ROOT, APP_ROOTS);

  it('待迁出名单之外零命中', () => {
    expect(hits).toEqual([]);
  });

  it('扫描确实覆盖到了 App 源码（目录塌成空会让上面那条变成空头支票）', () => {
    for (const root of APP_ROOTS) {
      expect(filesUnder(path.join(WORKSPACE_ROOT, root)).length, root).toBeGreaterThan(0);
    }
  });
});

describe('扫描器自身', () => {
  it('认得出命名空间、组件名、旧字段与退役叫法，中性词不误报', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-external-domain-'));
    try {
      writeFileSync(
        path.join(root, 'a.ts'),
        [
          "const m = 'local-engines.list';",
          'const OPEN_EXTERNAL = 1;',
          'function ExternalTaskDetails() {}',
          'const externalProject = 1;',
          'const openExternalLink = 1;',
          "const c = '外部 Agent';",
          'const speakerTurn = 1;',
          "const n = '本机编程助手';",
        ].join('\n'),
      );
      expect(externalHitsIn(root, ['a.ts']).map(({ line, token }) => [line, token])).toEqual([
        [1, 'local-engines'],
        [3, 'ExternalTaskDetails'],
        [4, 'externalProject'],
        [6, '外部 Agent'],
        [8, '本机编程助手'],
      ]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });
});
