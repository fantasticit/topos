/**
 * 插件不得自拼平台的存储布局。
 *
 * 用户级目录、工作区级目录、会话存储怎么摆，是平台的事：插件要的是「我这个用户的这块数据」，
 * 经 `userDataDocKey` / `dataDir` / 作用域句柄拿到，平台改布局时它自己不用跟着改。自己拼
 * `users/<uid>`、`workspaces/<id>`、`sessions-v2`，或者 `join(home, '<某个名字>')` 直接在家目录根下
 * 占一个目录，就是把平台布局的知识抄进了插件，平台改了这里静默失效（第二轮审计 S1–S4）。
 *
 * 判定（只看 `src/`，**去掉注释之后**；测试夹具里为了造数据写 `users/` 不算）：
 * 1. 字符串 / 模板字面量里的路径段 `users`、`workspaces`、`sessions-v2`；
 * 2. `join` / `resolve` 的首个实参是 `home`（`home`、`ctx.home`、`process.home`…），也就是
 *    直接从家目录根往下拼；
 * 3. 以 `.topos-` 起头的家目录根隐藏目录字面量（锁目录、暂存目录）；
 * 4. `docs.list('users')` 一类跨用户枚举（并入第 1 条：它的实参就是字面量 `users`）。
 *
 * 显式放行第二类「旧布局迁移」（`support/legacy-migration.ts`，规则见 `control/rules/plugin-boundary.md`）：
 * 只有文件名匹配 `*legacy-migration*.ts` 的模块可以出现旧布局字面量，且须满足头注释写明来源与目标、
 * 同包 `src/migrate.ts` 或 `src/node/migrate.ts` 入口 import 它（不得 re-export）且只有入口引用、同包有对应且含断言的迁移测试。其余文件照旧判红，含用 `layout.root` 等
 * 任意根拼 `users` / `workspaces` / `sessions-v2` 的写法（判据看字面量，不看根的变量名）。
 *
 * 存量放行在 `layout-debt.ts`，逐条写理由，**每一条都必须仍然命中**。门禁红了不许放宽判据，
 * 要改成 `dataDir` / `userDataDocKey`；确实做不到就登记存量并写清楚平台还缺哪个原语。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { LAYOUT_DEBT } from './support/layout-debt.js';
import {
  headerNamesSourceAndTarget,
  isLegacyMigrationModule,
  hasAssertingCase,
  MIGRATION_ENTRY_FILE,
  migrationViolations,
  referencesModule,
  reexportsModule,
} from './support/legacy-migration.js';
import {
  CODE_EXTENSIONS,
  filesIn,
  pluginPackages,
  relativeToRoot,
  stripComments,
} from './support/workspace.js';

const SEGMENT_LITERAL =
  /(['"`])(?:[^'"`\n]*\/)?(?:users|workspaces|sessions-v2)(?:\/[^'"`\n]*)?\1/gu;
const HOME_ROOTED_JOIN = /\b(?:path\.)?(?:join|resolve)\(\s*(?:[\w$]+(?:\.[\w$]+)*\.)?home\s*,/gu;
const HIDDEN_ROOT_DIR = /(['"`])\.topos-[\w-]+/gu;

export interface LayoutHit {
  readonly kind: 'segment' | 'home-join' | 'hidden-root';
  readonly text: string;
}

/** 一段（已去注释的）源码里的布局越界命中。 */
export function layoutHitsIn(code: string): readonly LayoutHit[] {
  const hit = (kind: LayoutHit['kind'], pattern: RegExp): readonly LayoutHit[] =>
    [...code.matchAll(pattern)].map((match) => ({ kind, text: match[0] }));
  return [
    ...hit('segment', SEGMENT_LITERAL),
    ...hit('home-join', HOME_ROOTED_JOIN),
    ...hit('hidden-root', HIDDEN_ROOT_DIR),
  ];
}

function sourceFiles(): readonly string[] {
  return pluginPackages().flatMap((plugin) =>
    filesIn(path.join(plugin.root, 'src'), CODE_EXTENSIONS).filter(
      (file) => !isLegacyMigrationModule(file),
    ),
  );
}

function offendersByFile(): ReadonlyMap<string, readonly LayoutHit[]> {
  const result = new Map<string, readonly LayoutHit[]>();
  for (const file of sourceFiles()) {
    const hits = layoutHitsIn(stripComments(readFileSync(file, 'utf8')));
    if (hits.length > 0) {
      result.set(relativeToRoot(file), hits);
    }
  }
  return result;
}

describe('插件不自拼平台存储布局', () => {
  it('插件 src 里除登记的存量外，没有自拼 users / workspaces / sessions-v2 / 家目录根路径', () => {
    const unregistered = [...offendersByFile()]
      .filter(([file]) => !(file in LAYOUT_DEBT))
      .map(([file, hits]) => `${file}: ${hits.map((one) => one.text).join(' | ')}`);
    expect(unregistered).toEqual([]);
  });

  it('存量登记每一条都写了理由，且文件仍然命中', () => {
    const current = offendersByFile();
    const stale = Object.entries(LAYOUT_DEBT)
      .filter(([file, reason]) => !current.has(file) || reason.trim().length < 20)
      .map(([file]) => file);
    expect(stale).toEqual([]);
  });

  it('旧布局迁移模块满足四条约束：头注释、入口 import 且仅入口引用、有含断言的迁移测试', () => {
    expect(pluginPackages().flatMap(migrationViolations)).toEqual([]);
  });

  it('迁移约束自检', () => {
    expect(isLegacyMigrationModule('/p/src/users-legacy-migration.ts')).toBe(true);
    expect(isLegacyMigrationModule('/p/src/legacy.ts')).toBe(false);
    expect(headerNamesSourceAndTarget('/**\n * 来源 a\n * 目标 b\n */\nexport {};')).toBe(true);
    expect(headerNamesSourceAndTarget('/** 来源 a */\nexport {};')).toBe(false);
    expect(headerNamesSourceAndTarget('export {};')).toBe(false);
    expect(
      referencesModule("import { x } from './a/x-legacy-migration.js';", 'x-legacy-migration'),
    ).toBe(true);
    expect(referencesModule("await import('./x-legacy-migration')", 'x-legacy-migration')).toBe(
      true,
    );
    expect(referencesModule("import { x } from './other.js';", 'x-legacy-migration')).toBe(false);
    expect(MIGRATION_ENTRY_FILE.test('src/migrate.ts')).toBe(true);
    expect(MIGRATION_ENTRY_FILE.test('src/node/migrate.ts')).toBe(true);
    expect(MIGRATION_ENTRY_FILE.test('src/ui/migrate.ts')).toBe(false);
    expect(MIGRATION_ENTRY_FILE.test('src/node/deep/migrate.ts')).toBe(false);
    expect(reexportsModule("export * from './x-legacy-migration.js';", 'x-legacy-migration')).toBe(
      true,
    );
    expect(reexportsModule("export { a } from './x-legacy-migration';", 'x-legacy-migration')).toBe(
      true,
    );
    expect(reexportsModule("export * from './other.js';", 'x-legacy-migration')).toBe(false);
    expect(reexportsModule("import { a } from './x-legacy-migration';", 'x-legacy-migration')).toBe(
      false,
    );
    expect(hasAssertingCase("it('a', () => { expect(1).toBe(1); });")).toBe(true);
    expect(hasAssertingCase("it('a', () => {});")).toBe(false);
    expect(hasAssertingCase('expect(1).toBe(1);')).toBe(false);
  });

  it('判定自检：四类写法都认得，原语调用不误伤', () => {
    expect(layoutHitsIn('const k = `users/${uid}/skills`;').map((one) => one.kind)).toEqual([
      'segment',
    ]);
    expect(layoutHitsIn("docs.list('users');").map((one) => one.kind)).toEqual(['segment']);
    expect(layoutHitsIn("join(base, 'sessions-v2', id)").map((one) => one.kind)).toEqual([
      'segment',
    ]);
    expect(layoutHitsIn("path.join(context.home, 'skills')").map((one) => one.kind)).toEqual([
      'home-join',
    ]);
    expect(layoutHitsIn('resolve(home, NAME)').map((one) => one.kind)).toEqual(['home-join']);
    expect(layoutHitsIn("const dir = '.topos-memory-locks';").map((one) => one.kind)).toEqual([
      'hidden-root',
    ]);
    expect(layoutHitsIn("path.join(layout.root, 'users', uid)").map((one) => one.kind)).toEqual([
      'segment',
    ]);
    expect(layoutHitsIn('join(anyRoot, `workspaces/${id}`)').map((one) => one.kind)).toEqual([
      'segment',
    ]);
    expect(layoutHitsIn('layout.user(uid).dataDir("automation")')).toEqual([]);
    expect(layoutHitsIn('userDataDocKey(userId, "tasks")')).toEqual([]);
    expect(layoutHitsIn("join(root, 'users-guide')")).toEqual([]);
    expect(layoutHitsIn("join(base, 'homepage')")).toEqual([]);
  });

  it('枚举覆盖连接器与消息通道：被扫描的包包含全部带 manifest 的包', () => {
    const scanned = new Set(pluginPackages().map((plugin) => plugin.dir));
    expect(scanned.has('topos-connector-feishu')).toBe(true);
    expect(scanned.has('topos-assistant-channel-wecom')).toBe(true);
    expect(scanned.has('topos-plugin-web')).toBe(true);
  });
});
