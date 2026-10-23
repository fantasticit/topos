/**
 * 约定输出目录的**两道护栏**：哪些东西根本不是交付物，以及一轮最多收多少。
 *
 * ## 它与那条被撤销的闸门不是同一件事
 *
 * `openspec/changes/topos-artifact-collect-guard/design.md` 的 D1–D3b 立过一道
 * 「超过 200 份整批不收」的闸门，2026-09-07 被用户裁定撤销。撤的理由只有一条，
 * 而且成立：**闸门的代价落在正常场景上**——模型真跑出一个 300 个文件的交付
 * （一个静态站点就是这个量级），用户一份都拿不到。
 *
 * 这里两道护栏都不复活那个形态：
 *
 *  1. **忽略规则挡的不是"多"，是"根本不是交付物"**。判据是**这个文件由谁写下**：
 *     `.DS_Store` 是访达写的、`node_modules/` 是包管理器写的、`.git/` 是版本控制
 *     写的、`__pycache__/` 是解释器写的。没有任何一次交付的内容是它们中的某一个
 *     文件，用户也不会去资料库里找它们。这与「不看后缀」那条不冲突：后缀说的是
 *     **格式**（`.parquet` 可能就是成品），这里认的是**目录与固定文件名**。
 *  2. **上限触发时"收满即停"，不是"整批不收"**。被撤销的那道是后者，于是超限的
 *     用户拿到零份；这一道超限的用户拿到 {@link COLLECT_ROUND_LIMIT} 份，外加一条
 *     说得出下一步的通知。合法的大交付（几百份）压根碰不到它。
 *
 * **两道都不许"悄悄少收"**：忽略的那几类在界面上从来不是产物，上限那一档必须发
 * 通知（`register.ts`）。静默少几份会让用户以为产物没生成。
 */

/**
 * 忽略的**目录名**：路径里出现这一段（任意层级），整棵子树都不收。
 *
 * 收的是"工具与运行时自己留下的东西"，逐类都能说出是谁写的：
 * 版本控制（`.git` / `.svn` / `.hg`）、依赖树（`node_modules`）、
 * 语言与工具链缓存（`__pycache__` / `.pytest_cache` / `.mypy_cache` / `.ruff_cache`
 * / `.turbo` / `.gradle` / `.cache`）、虚拟环境（`.venv`）、
 * 编辑器与基础设施的私有目录（`.idea` / `.vscode` / `.terraform`）。
 *
 * **刻意不含 `dist` / `build` / `out`**：那三个恰恰常常**就是**交付物本身。
 */
export const COLLECT_IGNORED_DIRS: readonly string[] = [
  '.git',
  '.svn',
  '.hg',
  'node_modules',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  '.turbo',
  '.gradle',
  '.cache',
  '.venv',
  '.idea',
  '.vscode',
  '.terraform',
];

/**
 * 忽略的**固定文件名**：操作系统与工具在目录里顺手留下的元数据与崩溃日志。
 *
 * 同一条判据（谁写的），只是它们不成目录：访达的 `.DS_Store` 与 `.localized`、
 * 资源管理器的 `Thumbs.db` 与 `desktop.ini`、包管理器出错时吐的那两份日志。
 */
export const COLLECT_IGNORED_NAMES: readonly string[] = [
  '.DS_Store',
  '.localized',
  'Thumbs.db',
  'desktop.ini',
  'npm-debug.log',
  'yarn-error.log',
  'pnpm-debug.log',
];

/**
 * 一轮最多收录多少份产物。
 *
 * **500 是按那道被撤销的闸门自己给出的反例取的**：撤销理由里写的是「一个 300 个
 * 文件的静态站点」，500 把它连同余量一起放行。而实测事故那一次是 **74,349 个文件**，
 * 比它高两个数量级——两者之间有足够宽的一条界，不必在"合法的大交付"上做取舍。
 *
 * 它数的是**这一轮真的要发布出去的份数**，不是目录里的文件总数：没变过的文件早在
 * 摘要那一步就被判成"收过了"，一个安静躺着的两千份目录不会每轮都撞上这条线。
 */
export const COLLECT_ROUND_LIMIT = 500;

/** 这个相对名（相对交付目录，以 `/` 分层）是不是该整个跳过。 */
export function isIgnoredCollectPath(name: string): boolean {
  const segments = name.split('/').filter((segment) => segment !== '');
  const last = segments.at(-1);
  if (last !== undefined && COLLECT_IGNORED_NAMES.includes(last)) {
    return true;
  }
  return segments.slice(0, -1).some((segment) => COLLECT_IGNORED_DIRS.includes(segment));
}

/**
 * 收满即停时对用户说的话。
 *
 * 三段（`control/rules/user-facing-copy.md`）：发生了什么 → 为什么 → 下一步。
 * 第三段说的是**移出**而不是删除——躺在交付目录里的是用户自己的东西
 * （实测那次是一棵构建产物树），删是不可逆的。
 *
 * **导出**是为了让用例守得住这个结构与那两个数字，而不是去钉某一个词。
 */
export function collectLimitedMessageOf(dirname: string, limit: number, skipped: number): string {
  return (
    `交付目录 ${dirname} 中待收录的文件超过单轮上限，本轮收录 ${limit} 份产物后已停止，` +
    `另有 ${skipped} 份未收录。这通常是因为构建产物、依赖目录或解压出来的整包被写进了该目录。` +
    `请将不作为交付物的内容移出 ${dirname} 目录，下一轮会重新扫描并继续收录。`
  );
}
