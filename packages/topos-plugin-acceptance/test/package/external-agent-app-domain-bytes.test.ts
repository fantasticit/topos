/**
 * External Agent 的领域字节不在 App 包里（硬切 C8-6，design §23.15）：页面、检视分区、轮次脚注、详情面板与
 * 输入框扩展都已迁成 External 自己的隔离界面，具名回复改由通用 `speech` 帧画。按**领域字节**扫，不按
 * 包名：命名空间、control 名、旧帧类型、旧 DTO 字段与 `External*` 组件 / 类型名，任何一个出现在 App 的
 * 源码、用例、gallery 或构建配置里，都说明平台仍在替 External 说话。
 *
 * **待迁出名单只许缩**，现在为空。
 */
import { lstatSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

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
const IGNORED_DIRECTORIES = new Set(['coverage', 'dist', 'node_modules']);

export const EXTERNAL_DOMAIN_PATTERN = new RegExp(
  [
    'plugin-external-agent(?![a-z0-9-])',
    'external-agent',
    String.raw`topos\.external-agent`,
    String.raw`\b[Ee]xternalAgent\w*`,
    String.raw`\bExternal(?:Task|Scope|Runtime|Session|Host|Grant|Turn|Composer|Binding|Profile|Recipient|Execution)\w*`,
    String.raw`\bexternal(?:Project|Binding|Turn|Grant|Execution|InputSnapshot|Entry)\w*`,
    'hasExternalTasks',
    'TOPOS_EXTERNAL_AGENT',
    'LOCAL_AGENT_LABELS',
    'legacyCliCompat',
    'features/external',
    '外部 Agent',
  ].join('|'),
  'u',
);

/** 等待迁出的 App 文件。**只许缩**。 */
export const PENDING_EXTERNAL_SURFACE: readonly string[] = [];

/**
 * 逐文件、逐词的豁免：App 自己的「退役叫法」门禁必须写出被退役的那个词才扫得出它
 * （`rules/user-facing-copy.md`）。只认这一个文件的这一个词。
 */
const RETIRED_TERM_GATE = {
  file: 'packages/topos-app/test/package/user-facing-agent-copy.test.ts',
  token: '外部 Agent',
};

function exempt(hit: DomainHit): boolean {
  return (
    PENDING_EXTERNAL_SURFACE.includes(hit.file) ||
    (hit.file === RETIRED_TERM_GATE.file && hit.token === RETIRED_TERM_GATE.token)
  );
}

interface DomainHit {
  readonly file: string;
  readonly line: number;
  readonly token: string;
}

function filesUnder(root: string): readonly string[] {
  let stat;
  try {
    stat = lstatSync(root);
  } catch {
    return [];
  }
  if (stat.isFile()) {
    return [root];
  }
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(root, entry.name);
    if (entry.isDirectory()) {
      return IGNORED_DIRECTORIES.has(entry.name) ? [] : filesUnder(target);
    }
    return entry.isFile() ? [target] : [];
  });
}

export function externalHitsIn(base: string, roots: readonly string[]): readonly DomainHit[] {
  return roots.flatMap((root) =>
    filesUnder(path.join(base, root)).flatMap((absolute) => {
      const file = path.relative(base, absolute).replaceAll('\\', '/');
      const pathHit = EXTERNAL_DOMAIN_PATTERN.exec(file);
      const hits: DomainHit[] = pathHit === null ? [] : [{ file, line: 0, token: pathHit[0] }];
      const bytes = readFileSync(absolute);
      if (bytes.includes(0)) {
        return hits;
      }
      bytes
        .toString('utf8')
        .split('\n')
        .forEach((text, index) => {
          const match = EXTERNAL_DOMAIN_PATTERN.exec(text);
          if (match !== null) {
            hits.push({ file, line: index + 1, token: match[0] });
          }
        });
      return hits;
    }),
  );
}

describe('App 不含 External Agent 的领域字节', () => {
  const hits = externalHitsIn(WORKSPACE_ROOT, APP_ROOTS);

  it('待迁出名单之外零命中', () => {
    expect(hits.filter((hit) => !exempt(hit))).toEqual([]);
  });

  it('扫描确实覆盖到了 App 源码（目录塌成空会让上面那条变成空头支票）', () => {
    expect(
      APP_ROOTS.flatMap((root) => filesUnder(path.join(WORKSPACE_ROOT, root))).length,
    ).toBeGreaterThan(1000);
  });
});

describe('扫描器自身', () => {
  it('认得出命名空间、组件名、旧字段与退役叫法，中性词不误报', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-external-domain-'));
    try {
      writeFileSync(
        path.join(root, 'a.ts'),
        [
          "const m = 'external-agent.list';",
          'const OPEN_EXTERNAL = 1;',
          'function ExternalTaskDetails() {}',
          'const externalProject = 1;',
          'const openExternalLink = 1;',
          "const c = '外部 Agent';",
          'const speakerTurn = 1;',
        ].join('\n'),
      );
      expect(externalHitsIn(root, ['a.ts']).map(({ line, token }) => [line, token])).toEqual([
        [1, 'external-agent'],
        [3, 'ExternalTaskDetails'],
        [4, 'externalProject'],
        [6, '外部 Agent'],
      ]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });
});
