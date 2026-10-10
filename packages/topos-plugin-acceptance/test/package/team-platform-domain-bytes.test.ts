/**
 * Team 的领域字节不在平台包里（硬切 C6-8 / design §23.5 关闭判据第一件）。
 *
 * 按**领域字节**扫，不按包名：包名与测试别名、成员帧与唤醒事件类型、黑板、成员引用、命名空间、
 * 派生会话记号、环境门闩、成员执行者字面量、团队名词与 `team*` / `Team*` 标识。任何一个出现在
 * 平台包的源码、用例、gallery 或构建配置里，都说明平台仍在替 Team 说话。
 *
 * **资产格式白名单**（design §23.4 / §18）：专家包清单的 `expertType: team` 是第三方资产格式，
 * core 的解析 / 名册 / 物化与它们自己的用例必然出现这个词，平台只经 `expertPackageShapeOf`
 * 把它映射为「一组」。Apple 签名用的 Team ID 与 Team 插件无关。
 *
 * **待迁出名单只许缩**：每一项都必须仍然命中，迁走即删；名单清空即关闭判据第一件成立。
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

/** 平台五包里要扫的目录与文件，相对仓库根。 */
const PLATFORM_ROOTS = [
  'packages/topos-core/src',
  'packages/topos-core/test',
  'packages/topos-core/README.md',
  'packages/topos-host/src',
  'packages/topos-host/test',
  'packages/topos-host/package.json',
  'packages/topos-host/tsconfig.json',
  'packages/topos-host/vitest.config.ts',
  'packages/topos-app/src',
  'packages/topos-app/test',
  'packages/topos-app/gallery',
  'packages/topos-cli/src',
  'packages/topos-cli/test',
  'packages/topos-cli/package.json',
  'packages/topos-cli/vitest.config.ts',
  'packages/topos-desktop/src',
  'packages/topos-desktop/src-tauri/src',
  'packages/topos-desktop/test',
  'packages/topos-desktop/scripts',
] as const;

const IGNORED_DIRECTORIES = new Set(['coverage', 'dist', 'node_modules', 'target']);

/** Team 的领域字节。`plugin-team` 带右边界；`team*` 标识只认驼峰续写。 */
export const TEAM_DOMAIN_PATTERN = new RegExp(
  [
    'plugin-team(?![a-z0-9-])',
    '@test-plugin/team',
    String.raw`\b[Tt]eams?\b`,
    String.raw`\bTEAMS?\b`,
    String.raw`\bTeam[A-Z]\w*`,
    String.raw`\bteam[A-Z]\w*`,
    String.raw`member\.(?:started|status|report|progress|wakeup)`,
    'member-wakeup',
    '[Bb]lackboard',
    'memberOfRef',
    'memberRef',
    String.raw`topos\.team`,
    '--member-',
    'TOPOS_TEAM',
    "'member'",
  ].join('|'),
  'u',
);

/** 资产格式与无关同名词的精确白名单（文件级）。 */
export const ASSET_FORMAT_ALLOWLIST: readonly string[] = [
  'packages/topos-core/src/expert/package.ts',
  'packages/topos-core/test/expert/package.test.ts',
  'packages/topos-core/test/expert/roster.test.ts',
  'packages/topos-core/test/expert/package-avatar.test.ts',
  'packages/topos-core/test/node/expert-package.test.ts',
  'packages/topos-core/test/composition/expert-package-definitions.test.ts',
  'packages/topos-core/test/protocol/summon.test.ts',
];

/**
 * 等待迁出的平台文件（App 的团队活动面板、成员转录卡、启动台 / 输入区 / 斜杠的团队分区与
 * 它们的用例与预览，硬切 C6-5 … C6-7）。**只许缩**。
 */
export const PENDING_TEAM_SURFACE: readonly string[] = [];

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
  return readdirSync(root, { withFileTypes: true })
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
      const pathHit = TEAM_DOMAIN_PATTERN.exec(file);
      const hits: DomainHit[] = pathHit === null ? [] : [{ file, line: 0, token: pathHit[0] }];
      const bytes = readFileSync(absolute);
      if (bytes.includes(0)) {
        return hits;
      }
      bytes
        .toString('utf8')
        .split('\n')
        .forEach((text, index) => {
          const match = TEAM_DOMAIN_PATTERN.exec(text);
          if (match !== null) {
            hits.push({ file, line: index + 1, token: match[0] });
          }
        });
      return hits;
    }),
  );
}

function listed(entries: readonly string[], file: string): boolean {
  return entries.some((entry) => (entry.endsWith('/') ? file.startsWith(entry) : file === entry));
}

describe('平台包不含 Team 的领域字节', () => {
  const hits = domainHitsIn(WORKSPACE_ROOT, PLATFORM_ROOTS);

  it('白名单与待迁出名单之外零命中', () => {
    expect(
      hits.filter(
        (hit) =>
          !listed(ASSET_FORMAT_ALLOWLIST, hit.file) && !listed(PENDING_TEAM_SURFACE, hit.file),
      ),
    ).toEqual([]);
  });

  it('两张名单里的每一项都仍然命中（迁走了就必须从名单里删掉）', () => {
    const stale = [...ASSET_FORMAT_ALLOWLIST, ...PENDING_TEAM_SURFACE].filter(
      (entry) => !hits.some((hit) => listed([entry], hit.file)),
    );

    expect(stale).toEqual([]);
  });

  it('扫描确实覆盖到了平台源码（目录塌成空会让上面两条变成空头支票）', () => {
    const scanned = PLATFORM_ROOTS.flatMap((root) => filesUnder(path.join(WORKSPACE_ROOT, root)));

    expect(scanned.length).toBeGreaterThan(1000);
  });
});

describe('领域字节扫描器自身', () => {
  it('认得出文本与路径里的领域字节，近似包名与无关单词不误报', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-team-domain-'));
    try {
      mkdirSync(path.join(root, 'pkg', 'team-board'), { recursive: true });
      writeFileSync(path.join(root, 'pkg', 'team-board', 'a.ts'), 'export {};\n');
      writeFileSync(
        path.join(root, 'pkg', 'b.ts'),
        [
          "import x from '@topos/plugin-team/browser';",
          "const steam = 'steamboat';",
          'const runtime = teamRuntimeOf(input);',
          "import y from '@fixture/plugin-teamwork';",
          "const assignee = 'member';",
          "const doc = 'TOPOS_TEAM';",
        ].join('\n'),
      );

      expect(
        domainHitsIn(root, ['pkg']).map(({ file, line, token }) => [file, line, token]),
      ).toEqual([
        ['pkg/b.ts', 1, 'plugin-team'],
        ['pkg/b.ts', 3, 'teamRuntimeOf'],
        ['pkg/b.ts', 5, "'member'"],
        ['pkg/b.ts', 6, 'TOPOS_TEAM'],
        ['pkg/team-board/a.ts', 0, 'team'],
      ]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });
});
