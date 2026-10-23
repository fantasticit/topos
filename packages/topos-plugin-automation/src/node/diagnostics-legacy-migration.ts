/**
 * 旧落点 -> 平台 dataDir 的一次性搬家。
 *
 * 来源：`<home>/diagnostics`（布局根下、不分用户）。
 * 目标：`layout.user(uid).dataDir('automation')/diagnostics`。
 * 本模块是「旧布局迁移」模块：只被同包的迁移入口 `migrate.ts` 引用，规则见 `control/rules/plugin-boundary.md`。
 *
 * 判据只有四条，用例逐条守着：
 * 1. **新的优先、绝不覆盖**：新落点里已有同名条目，旧的原样留在旧目录，不动一个字节；
 * 2. **失败不丢数据**：任何一条搬不动，旧条目还在旧目录，不写迁移标记，下次访问整体重试；
 * 3. **有标记就不再碰**：全部处理完（含「因新的优先而留下」的）才写标记，之后零开销；
 * 4. **空的或不存在的旧目录**：不报错；空目录顺手删掉，不存在则什么都不做、也不留标记。
 *
 * 点号开头的条目（暂存目录、系统杂物）一律不搬：它们是上一代的过程产物，不是用户数据。
 * 同步实现是刻意的：一次只是几次同卷 `rename`（O(1)），换来调用方不必为搬家改成异步。
 */
import fs from 'node:fs';
import path from 'node:path';

export interface LegacyMigrationInput {
  /** 上一代的落点。不存在、为空都合法。 */
  readonly legacyDir: string;
  /** 平台 `dataDir` 给出的新落点。 */
  readonly targetDir: string;
  /** 新落点里的标记文件名。 */
  readonly markerName: string;
  /** 文件系统接缝；用例注入它来制造失败，缺省走 `node:fs`。 */
  readonly fs?: Pick<
    typeof fs,
    | 'existsSync'
    | 'lstatSync'
    | 'mkdirSync'
    | 'readdirSync'
    | 'renameSync'
    | 'rmdirSync'
    | 'writeFileSync'
  >;
  readonly now?: () => number;
}

export type LegacyMigrationOutcome =
  /** 之前已迁完，什么都没做。 */
  | { readonly state: 'already' }
  /** 没有旧目录，什么都没做。 */
  | { readonly state: 'none' }
  /** 处理完毕并写了标记。`kept` 是因为新落点已有同名条目而留在旧目录的。 */
  | { readonly state: 'done'; readonly moved: readonly string[]; readonly kept: readonly string[] }
  /** 有条目没搬成，没写标记，下次访问会重试。 */
  | {
      readonly state: 'partial';
      readonly moved: readonly string[];
      readonly kept: readonly string[];
      readonly failed: readonly string[];
    };

function exists(io: NonNullable<LegacyMigrationInput['fs']>, target: string): boolean {
  try {
    io.lstatSync(target);
    return true;
  } catch {
    return false;
  }
}

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT';
}

/** 上一代的落点：布局根下的 `diagnostics/`。只在本模块里出现。 */
export function legacyDiagnosticsDirOf(layoutRoot: string): string {
  return path.join(layoutRoot, 'diagnostics');
}

export function migrateLegacyDirectory(input: LegacyMigrationInput): LegacyMigrationOutcome {
  const io = input.fs ?? fs;
  const marker = path.join(input.targetDir, input.markerName);
  if (exists(io, marker)) {
    return { state: 'already' };
  }
  let names: string[];
  try {
    names = io.readdirSync(input.legacyDir) as string[];
  } catch {
    return { state: 'none' };
  }
  const moved: string[] = [];
  const kept: string[] = [];
  const failed: string[] = [];
  try {
    io.mkdirSync(input.targetDir, { recursive: true });
  } catch {
    return { state: 'partial', moved, kept, failed: names.filter((name) => !name.startsWith('.')) };
  }
  for (const name of names.filter((one) => !one.startsWith('.'))) {
    const to = path.join(input.targetDir, name);
    if (exists(io, to)) {
      kept.push(name);
      continue;
    }
    try {
      io.renameSync(path.join(input.legacyDir, name), to);
      moved.push(name);
    } catch (error) {
      // 别的进程已经搬走了它：算搬成。
      (isMissing(error) ? moved : failed).push(name);
    }
  }
  if (failed.length > 0) {
    return { state: 'partial', moved, kept, failed };
  }
  try {
    io.writeFileSync(
      marker,
      `${JSON.stringify({ migratedAt: (input.now ?? Date.now)(), from: input.legacyDir, moved, kept })}\n`,
    );
  } catch {
    return { state: 'partial', moved, kept, failed: [input.markerName] };
  }
  try {
    io.rmdirSync(input.legacyDir);
  } catch {
    // 非空（留下了同名条目或点号条目）或已被别人删掉：都不影响迁移已完成。
  }
  return { state: 'done', moved, kept };
}
