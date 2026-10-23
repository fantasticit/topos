#!/usr/bin/env node
/**
 * 统一校验脚本（被 husky / Claude / Kiro hook、CI、人工共用）。
 * 对目标文件执行：ESLint（含代码风格 11 条 + 复杂度）+ 占位内容检查。
 *
 * 用法：
 *   node tools/verify-files.mjs                 # 默认校验工作区已改动的文件
 *   node tools/verify-files.mjs <file...>       # 校验指定文件（hook 用）
 *
 * 退出码：0 通过；1 有问题（agent / 提交应据此阻断）。
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, extname } from 'node:path';

import { isSkillAsset, isSumiGeneratedAsset } from './lint-scope.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * **被校验的文件不一定在这个脚本所在的仓库里。**
 *
 * CLAUDE.md 要求每项任务用独占 worktree，而 worktree 落在 `.claude/worktrees/` 下
 * ——主仓的**子目录**。钩子由 `$CLAUDE_PROJECT_DIR` 定位本脚本，那个变量指向主仓，
 * 于是此前那句 `f.replace(`${repoRoot}/`, '')` 会把 worktree 里的绝对路径削成
 * `.claude/worktrees/<名字>/packages/…`，再交给主仓 cwd 下的 ESLint。
 *
 * **`.claude/` 是 ESLint 默认忽略的目录**，于是它报一条没有任何内容的 warning
 * （`File ignored by default`），而 `--max-warnings=0` 让整次校验失败。症状是每个
 * worktree 里的每一次编辑都被回灌一条查不出原因的 lint 失败，而**文件本身是干净的**
 * ——在那个 worktree 里手工跑同一条命令必定通过，于是这个假警报极难自证。
 *
 * 判据取 `pnpm-workspace.yaml`：每个 worktree 都是一份完整检出，自带它与
 * `node_modules`，本来就是一个独立的工作区。取 `.git` 不行——worktree 里那是**文件**
 * 不是目录，而且主仓与 worktree 都会命中，分不出该用哪一个根。
 */
export function workspaceRootOf(filePath, { exists = existsSync } = {}) {
  let dir = dirname(resolve(filePath));
  for (;;) {
    if (exists(resolve(dir, 'pnpm-workspace.yaml'))) {
      return dir;
    }
    const parent = dirname(dir);
    if (parent === dir) {
      return undefined;
    }
    dir = parent;
  }
}

/**
 * 把一批路径按各自的工作区根分组，组内路径相对该根。
 *
 * **保序**：先出现的根排在前面，同一根下的文件保持传入顺序——校验输出的次序因此
 * 是可预期的，用例也就断言得了。
 *
 * 找不到工作区标记时退回 `fallbackRoot` 而不是丢弃：丢弃等于**静默不校验**，
 * 而这个脚本的全部职责就是校验。退回之后最坏的结果是 ESLint 自己说一句"这个文件
 * 我管不着"，那是一句看得见的话。
 */
export function groupByWorkspaceRoot(paths, fallbackRoot, options = {}) {
  const groups = new Map();
  for (const one of paths) {
    const absolute = resolve(fallbackRoot, one);
    const root = workspaceRootOf(absolute, options) ?? fallbackRoot;
    const relative = absolute.startsWith(`${root}/`) ? absolute.slice(root.length + 1) : absolute;
    const bucket = groups.get(root);
    if (bucket === undefined) {
      groups.set(root, [relative]);
    } else {
      bucket.push(relative);
    }
  }
  return [...groups].map(([root, files]) => ({ root, files }));
}

function gitChangedFiles() {
  const out = spawnSync('git', ['status', '--porcelain'], { cwd: repoRoot, encoding: 'utf8' });
  if (out.status !== 0) {
    return [];
  }
  return out.stdout
    .split('\n')
    .map((l) => l.slice(3).trim()) // 去掉状态前缀
    .filter(Boolean)
    .map((p) => (p.includes(' -> ') ? p.split(' -> ')[1] : p)); // 处理 rename
}

const LINT_EXT = new Set(['.ts', '.tsx', '.cjs', '.mjs', '.js']);
// 占位内容检查范围：两个包的源码与测试（与 lint-staged glob、check-no-placeholder 默认目录一致）。
// 数据库禁外键那一档没有搬过来——Topos 没有数据库。
const isPlaceholderScope = (f) =>
  /^packages\/[^/]+\/(?:src|test)\//.test(f) && (extname(f) === '.ts' || extname(f) === '.tsx');

/** 在**指定的工作区根**下执行。cwd 决定 ESLint 读哪一份配置，因此它必须逐组给。 */
function runIn(root, cmd, args) {
  const r = spawnSync(cmd, args, { cwd: root, stdio: 'inherit' });
  return r.status ?? 1;
}

/**
 * 那个工作区自己的 ESLint。**找不到就是找不到，不借别处那一份。**
 *
 * ## 为什么不借（实测推翻了"借用"这个设计）
 *
 * 一个刚 `git worktree add` 出来、还没 `pnpm install` 的工作区没有 `node_modules`
 * ——那是本仓的常态（CLAUDE.md 要求每项任务开一个新 worktree）。初版让它向上借主仓
 * 那份 ESLint 接着跑，看起来温和，实则**给出的是假绿**：
 *
 * 实测——在没装依赖的 worktree 里造一份只有 `expect(1).toBeDefined()` 的测试文件，
 * 借用模式下 `topos/no-weak-test` **一声不吭，退出码 0**。自定义规则插件要从 cwd 那侧
 * 的 `node_modules` 解析，而那里什么都没有，于是整张规则表静默失效。
 *
 * **声称校验过、其实一条规则都没跑**，比直接崩掉坏得多：崩了会有人去修，假绿不会。
 * 所以这里退化成一句能读懂的失败，把"去装依赖"这个真实的下一步说出来。
 */
export function eslintCliFor(root, { exists = existsSync } = {}) {
  const cli = resolve(root, 'node_modules', 'eslint', 'bin', 'eslint.js');
  return exists(cli) ? { cli } : { cli: undefined };
}

function verifyGroup({ root, files }) {
  const present = files.filter((f) => existsSync(resolve(root, f)));
  const lintTargets = present.filter(
    (f) => LINT_EXT.has(extname(f)) && !isSkillAsset(f) && !isSumiGeneratedAsset(f),
  );
  const placeholderTargets = present.filter(isPlaceholderScope);

  let failed = 0;

  if (lintTargets.length > 0) {
    process.stderr.write(`verify-files: ESLint 校验 ${lintTargets.length} 个文件…\n`);
    const { cli } = eslintCliFor(root);
    if (cli === undefined) {
      process.stderr.write(
        `verify-files: ${root} 尚未安装依赖，无法校验。请先在该目录执行 pnpm install。\n`,
      );
      return { failed: 1, checked: lintTargets.length };
    }
    if (runIn(root, process.execPath, [cli, '--max-warnings=0', ...lintTargets]) !== 0) {
      failed = 1;
    }
  }

  if (placeholderTargets.length > 0) {
    process.stderr.write(`verify-files: 占位内容校验 ${placeholderTargets.length} 个文件…\n`);
    if (runIn(root, 'node', ['tools/check-no-placeholder.mjs', ...placeholderTargets]) !== 0) {
      failed = 1;
    }
  }

  return { failed, checked: lintTargets.length + placeholderTargets.length };
}

function main() {
  const argv = process.argv.slice(2);
  const groups = groupByWorkspaceRoot(argv.length > 0 ? argv : gitChangedFiles(), repoRoot);

  let failed = 0;
  let checked = 0;
  for (const group of groups) {
    const outcome = verifyGroup(group);
    failed = failed === 0 ? outcome.failed : failed;
    checked += outcome.checked;
  }

  if (checked === 0) {
    process.stderr.write('verify-files: 无需校验的目标文件。\n');
    return 0;
  }

  if (failed !== 0) {
    process.stderr.write(
      '\n✖ verify-files 未通过：请修复上述问题（规范见 control/rules/coding-standards.md）。\n',
    );
  }
  return failed;
}

/*
 * **只有被当成命令跑时才执行。** 少了这道守卫，用例 `import` 它就会当场跑一遍并
 * `process.exit`，于是这个文件永远测不了——而它正是钩子回灌假警报的那一条链。
 * 写法与 `verify-hook.mjs` 末尾那道守卫逐字同源。
 */
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
