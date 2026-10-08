/**
 * Memory 的领域字节不在平台包里（硬切 C2 / design §23.5 关闭判据第一件）。
 *
 * 按**领域字节**扫，不按包名：事件类型、命名空间、工具名、作用域表、专用路径字段、拦截器 id、
 * 环境门闩、control 方法、退役的桌面设置键——任何一个出现在平台包的源码或用例里，都说明平台
 * 仍在替 Memory 说话。泛义的 memory（`InMemory` 存储、沙箱 `--memory` 参数）不在模式里。
 *
 * **待迁出名单只许缩**：设置页迁入 owner 隔离 surface（C2-7）在等 S-MEMORY-01 的放置裁决
 * （design §23.11），在那之前这几处是唯一允许的命中。名单里的每一项都必须仍然命中——
 * 迁走了却不删名单，用例就红，名单因此不会悄悄变成永久豁免。
 */
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '../../../..');

/** 平台五包（外加共享 UI）里要扫的目录，相对仓库根。 */
const PLATFORM_ROOTS = [
  'packages/topos-core/src',
  'packages/topos-core/test',
  'packages/topos-host/src',
  'packages/topos-host/test',
  'packages/topos-app/src',
  'packages/topos-app/test',
  'packages/topos-cli/src',
  'packages/topos-cli/test',
  'packages/topos-desktop/src',
  'packages/topos-desktop/src-tauri/src',
  'packages/topos-desktop/test',
  'packages/topos-ui/src',
  'packages/topos-ui/test',
] as const;

const IGNORED_DIRECTORIES = new Set(['coverage', 'dist', 'node_modules', 'target']);

/**
 * Memory 的领域字节。`plugin-memory` 带右边界，免得把合成夹具的近似名误报；
 * `memory\.(…)` 只认 Memory 的 control 方法前缀。
 */
export const MEMORY_DOMAIN_PATTERN = new RegExp(
  [
    String.raw`memory\.injected`,
    String.raw`topos\.memory`,
    String.raw`memory_(?:write|search|update|remove)`,
    'MEMORY_SCOPES',
    String.raw`MemoryScope\b`,
    'MemoryInjectedEvent',
    'memoryDir',
    String.raw`paths\.memory\b`,
    'memory-(?:injection|organizer)',
    'TOPOS_MEMORY',
    'features/memory',
    'plugin-memory(?![a-z0-9._-])',
    "kind: 'memory'",
    'memoryProposals',
    'remember-memory',
    String.raw`memory\.(?:list|create|update|remove|history|search|proposals|settings)\b`,
  ].join('|'),
  'u',
);

/**
 * 等 S-MEMORY-01 裁决的设置页（C2-7）。前缀以 `/` 结尾表示整棵目录。
 * **只许缩**：迁走一项就删一项，迁完整张表应为空。
 */
export const PENDING_SETTINGS_SURFACE = [
  'packages/topos-app/src/features/memory/',
  'packages/topos-app/test/features/memory/',
  'packages/topos-app/test/integration/memory-settings.test.tsx',
  'packages/topos-app/src/app/composition/AppSettings.tsx',
  'packages/topos-app/src/app/composition/settings-panel.ts',
  'packages/topos-app/src/app/composition/use-settings-ports.ts',
] as const;

interface DomainHit {
  readonly file: string;
  readonly line: number;
  readonly token: string;
}

function filesUnder(root: string): readonly string[] {
  let entries;
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .sort((left, right) => left.name.localeCompare(right.name))
    .flatMap((entry) => {
      const target = path.join(root, entry.name);
      if (entry.isDirectory()) {
        return IGNORED_DIRECTORIES.has(entry.name) ? [] : filesUnder(target);
      }
      return entry.isFile() ? [target] : [];
    });
}

/** 一棵目录里的命中：路径本身与文本逐行。二进制文件（含 NUL）只看路径。 */
export function domainHitsIn(base: string, roots: readonly string[]): readonly DomainHit[] {
  return roots.flatMap((root) =>
    filesUnder(path.join(base, root)).flatMap((absolute) => {
      const file = path.relative(base, absolute).replaceAll('\\', '/');
      const pathHit = MEMORY_DOMAIN_PATTERN.exec(file);
      const hits: DomainHit[] = pathHit === null ? [] : [{ file, line: 0, token: pathHit[0] }];
      const bytes = readFileSync(absolute);
      if (bytes.includes(0) || !lstatSync(absolute).isFile()) {
        return hits;
      }
      bytes
        .toString('utf8')
        .split('\n')
        .forEach((text, index) => {
          const match = MEMORY_DOMAIN_PATTERN.exec(text);
          if (match !== null) {
            hits.push({ file, line: index + 1, token: match[0] });
          }
        });
      return hits;
    }),
  );
}

function pending(file: string): boolean {
  return PENDING_SETTINGS_SURFACE.some((entry) =>
    entry.endsWith('/') ? file.startsWith(entry) : file === entry,
  );
}

describe('平台包不含 Memory 的领域字节', () => {
  const hits = domainHitsIn(WORKSPACE_ROOT, PLATFORM_ROOTS);

  it('待迁出名单之外零命中', () => {
    expect(hits.filter((hit) => !pending(hit.file))).toEqual([]);
  });

  it('待迁出名单里的每一项都仍然命中（迁走了就必须从名单里删掉）', () => {
    const stale = PENDING_SETTINGS_SURFACE.filter(
      (entry) =>
        !hits.some((hit) =>
          entry.endsWith('/') ? hit.file.startsWith(entry) : hit.file === entry,
        ),
    );

    expect(stale).toEqual([]);
  });

  it('扫描确实覆盖到了平台源码（目录塌成空会让上面两条变成空头支票）', () => {
    const scanned = PLATFORM_ROOTS.flatMap((root) => filesUnder(path.join(WORKSPACE_ROOT, root)));

    expect(scanned.length).toBeGreaterThan(1000);
  });
});

describe('领域字节扫描器自身', () => {
  it('认得出文本、路径里的各类领域字节，泛义 memory 与近似包名不误报', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-memory-domain-'));
    try {
      mkdirSync(path.join(root, 'pkg', 'features', 'memory'), { recursive: true });
      writeFileSync(path.join(root, 'pkg', 'features', 'memory', 'a.ts'), 'export {};\n');
      writeFileSync(
        path.join(root, 'pkg', 'b.ts'),
        [
          "const e = 'topos.memory.context';",
          "call('memory.settings.get');",
          'const store = createInMemoryStore();',
          "const sandbox = ['--memory', '512m'];",
          "import x from '@fixture/plugin-memory-store';",
          "tool('memory_remove');",
        ].join('\n'),
      );

      expect(
        domainHitsIn(root, ['pkg']).map(({ file, line, token }) => [file, line, token]),
      ).toEqual([
        ['pkg/b.ts', 1, 'topos.memory'],
        ['pkg/b.ts', 2, 'memory.settings'],
        ['pkg/b.ts', 6, 'memory_remove'],
        ['pkg/features/memory/a.ts', 0, 'features/memory'],
      ]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });
});
