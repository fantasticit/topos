/**
 * `topos skill list|add|remove`：把技能装进 `<ws>/skills/<名>/SKILL.md`。
 *
 * ## 为什么只有命令行有，模型没有
 *
 * 装一份技能 = **把一段第三方写的指令喂给模型**。它不是数据，是行为——装进来的
 * 那一刻起，模型会照着它干活。给模型一个 `skill_install`，等于让它自己决定
 * 从网上取谁的指令来执行，而**出网限制的后端今天不存在**（`plugin/index.ts`
 * 顶部那句现状对这里同样成立）。因此这条路只对着人开：装什么由用户拍板。
 *
 * ## 支持哪两种源，为什么不做第三种
 *
 *  - **本地目录**：含 `SKILL.md`，或含一层 `skills/<名>/SKILL.md`；
 *  - **git 仓库**：任何 `git clone` 认的地址（含 `file://`）。社区技能本来就是
 *    git 仓库，这一条覆盖绝大多数来源。
 *
 * **不做 tarball / 任意 URL 下载**：那要么拖一个解包依赖（白名单只放终端渲染库），
 * 要么手写 tar 解析——而它换来的东西 `git clone` 已经给了。这是一句如实的取舍，
 * 不是"以后再说"。
 *
 * ## 两条纪律
 *
 *  1. **先装进临时目录，校验过了再挪。** 半个技能会让 `Skill` 拿到一份残缺正文，
 *     而模型会照着它干活。
 *  2. **不静默覆盖。** 同名已经在了就拒绝，换版本要显式 `--force`——
 *     一次手滑的重装把用户改过的技能抹掉，没有任何地方留得下痕迹。
 */
import { execFile } from 'node:child_process';
import { cp, mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import { SKILL_FILE_NAME, isSafePathSegment } from '@topos/core';

import { EXIT_CODES } from '../exit-codes.js';

import type { EnvTable } from './config.js';
import { openProcess, openWorkspace } from './runtime.js';
import { resolveHome, resolveSettings } from './settings.js';
import type { CliIo } from '../cli.js';

const run = promisify(execFile);

/** `git clone` 的超时。卡在一次取不动的克隆上比失败更难受——没有任何输出。 */
const CLONE_TIMEOUT_MS = 120_000;

export interface SkillDeps {
  readonly io: CliIo;
  readonly env: EnvTable;
  readonly homedir?: string;
}

export type SkillAction =
  | { readonly action: 'list' }
  | {
      readonly action: 'add';
      readonly source: string;
      readonly as: string | undefined;
      readonly force: boolean;
    }
  | { readonly action: 'remove'; readonly name: string };

async function isDirectory(target: string): Promise<boolean> {
  try {
    return (await stat(target)).isDirectory();
  } catch {
    return false;
  }
}

async function isFile(target: string): Promise<boolean> {
  try {
    return (await stat(target)).isFile();
  } catch {
    return false;
  }
}

/** 看起来像 git 地址就按 git 办。判据宽松无妨：本地目录先被 `isDirectory` 认走。 */
function looksLikeGit(source: string): boolean {
  return (
    source.startsWith('git@') ||
    source.startsWith('ssh://') ||
    source.startsWith('git://') ||
    source.startsWith('file://') ||
    /^https?:\/\//u.test(source)
  );
}

/** 一份取到本地的源里，有哪几个技能。返回 `[名字, 目录]` 对。 */
async function skillsIn(root: string): Promise<readonly (readonly [string, string])[]> {
  if (await isFile(path.join(root, SKILL_FILE_NAME))) {
    return [[path.basename(root), root]];
  }
  // 一层 `skills/<名>/SKILL.md`：社区仓库最常见的形态，一个仓库带一批技能。
  const nested = path.join(root, 'skills');
  const base = (await isDirectory(nested)) ? nested : root;
  const entries = await readdir(base, { withFileTypes: true }).catch(() => []);
  const found: (readonly [string, string])[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }
    const dir = path.join(base, entry.name);
    if (await isFile(path.join(dir, SKILL_FILE_NAME))) {
      found.push([entry.name, dir]);
    }
  }
  return found;
}

/**
 * 把源取到一个临时目录里。
 *
 * git 那条**不带凭证、不认交互**：`GIT_TERMINAL_PROMPT=0` 让需要输密码的地址
 * 当场失败，而不是把命令行挂在一个看不见的提示上。
 */
async function fetchSource(source: string): Promise<{ dir: string; cleanup: () => Promise<void> }> {
  if (await isDirectory(source)) {
    return { dir: path.resolve(source), cleanup: async () => undefined };
  }
  if (!looksLikeGit(source)) {
    throw new Error(
      `既不是一个目录，也不像 git 地址：${source}。` +
        '本地目录给路径，远端给 git 地址（https / ssh / git@ / file://）。',
    );
  }
  const temp = await mkdtemp(path.join(tmpdir(), 'topos-skill-'));
  try {
    await run('git', ['clone', '--depth', '1', '--quiet', source, temp], {
      timeout: CLONE_TIMEOUT_MS,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
  } catch (error) {
    await rm(temp, { recursive: true, force: true });
    throw new Error(`克隆失败：${error instanceof Error ? error.message : String(error)}`);
  }
  return {
    dir: temp,
    cleanup: async () => {
      await rm(temp, { recursive: true, force: true });
    },
  };
}

/** 名字要过与运行时同一份校验：那是"按名取"不会变成"按路径读"的唯一依据。 */
function assertName(name: string): void {
  if (!isSafePathSegment(name)) {
    throw new Error(`技能名不合法：${name}；不得为空、不得是 . 或 ..、不得含路径分隔符。`);
  }
}

interface Target {
  readonly skillsDir: string;
  readonly dispose: () => void;
}

async function openTarget(deps: SkillDeps): Promise<Target> {
  const runtime = openProcess({
    home: resolveHome(deps.env, { homedir: deps.homedir }),
    env: deps.env,
  });
  const settings = await resolveSettings(runtime, deps.env, { homedir: deps.homedir });
  const workspace = await openWorkspace(runtime, {
    userId: settings.userId,
    workspaceId: settings.workspaceId,
    createIfMissing: true,
  });
  return {
    skillsDir: workspace.scope.paths.skills,
    dispose: () => {
      workspace.dispose();
      runtime.dispose();
    },
  };
}

export interface InstallSpec {
  readonly source: string;
  readonly as?: string | undefined;
  readonly force: boolean;
  /** 落点：`<ws>/skills`。由调用方给——本函数不认识工作区。 */
  readonly skillsDir: string;
}

/**
 * 真正把技能装下去。**命令与模型工具共用这一份**：两处各写一遍，
 * 迟早出现"命令行拒绝覆盖而工具静默覆盖"这种只在一条路径上成立的行为。
 *
 * 失败一律抛（带 `code` 的 `Error`），由调用方翻成各自的失败形态——
 * 命令行写 stderr 加退出码，工具走返回值通道。
 */
export async function installSkills(spec: InstallSpec): Promise<readonly string[]> {
  const fetched = await fetchSource(spec.source);
  try {
    const found = await skillsIn(fetched.dir);
    if (found.length === 0) {
      throw new Error(`这个源里没有找到 ${SKILL_FILE_NAME}：${spec.source}`);
    }
    if (spec.as !== undefined && found.length > 1) {
      throw new Error(`指定名字只能用在单个技能上，而这个源里有 ${String(found.length)} 个。`);
    }
    const installed: string[] = [];
    for (const [rawName, dir] of found) {
      const name = spec.as ?? rawName;
      assertName(name);
      const destination = path.join(spec.skillsDir, name);
      if (!spec.force && (await isDirectory(destination))) {
        throw new Error(`已经装过 ${name} 了。要换成这一份得显式覆盖。`);
      }
      // 覆盖前先清干净：`cp` 不删旧文件，混着两个版本的技能比哪一版都糟。
      await rm(destination, { recursive: true, force: true });
      await cp(dir, destination, { recursive: true });
      installed.push(name);
    }
    return installed;
  } finally {
    await fetched.cleanup();
  }
}

async function addCommand(
  deps: SkillDeps,
  spec: Extract<SkillAction, { action: 'add' }>,
): Promise<number> {
  const target = await openTarget(deps);
  try {
    const installed = await installSkills({
      source: spec.source,
      as: spec.as,
      force: spec.force,
      skillsDir: target.skillsDir,
    });
    deps.io.out(`已装：${installed.join('、')}`);
    // 装进来的是**一段会被模型照着执行的指令**，不是数据。这句提醒不是客套。
    deps.io.out('技能正文会原样进入模型的上下文，装之前请自己读一遍。');
    return EXIT_CODES.OK;
  } finally {
    target.dispose();
  }
}

async function listCommand(deps: SkillDeps): Promise<number> {
  const target = await openTarget(deps);
  try {
    const entries = await readdir(target.skillsDir, { withFileTypes: true }).catch(() => []);
    const names: string[] = [];
    for (const entry of entries) {
      if (
        entry.isDirectory() &&
        (await isFile(path.join(target.skillsDir, entry.name, SKILL_FILE_NAME)))
      ) {
        names.push(entry.name);
      }
    }
    if (names.length === 0) {
      deps.io.out('这个工作区还没有技能；用 topos skill add <目录或 git 地址> 装一个。');
      return EXIT_CODES.OK;
    }
    for (const name of names.sort()) {
      deps.io.out(name);
    }
    return EXIT_CODES.OK;
  } finally {
    target.dispose();
  }
}

async function removeCommand(deps: SkillDeps, name: string): Promise<number> {
  assertName(name);
  const target = await openTarget(deps);
  try {
    const destination = path.join(target.skillsDir, name);
    if (!(await isDirectory(destination))) {
      // 静默成功会让一次拼错的移除看起来像干净利落地删掉了——而它还在。
      deps.io.err(`没有装过 ${name}。`);
      return EXIT_CODES.USAGE;
    }
    await rm(destination, { recursive: true, force: true });
    deps.io.out(`已移除：${name}`);
    return EXIT_CODES.OK;
  } finally {
    target.dispose();
  }
}

/**
 * 写不进去时的留痕码。**结构化**，消费者据它分流，不必匹配文案
 * （与 `MEMORY_INJECT_FAILED_CODE` 同规矩）。
 */
export const SKILL_NOT_WRITABLE_CODE = 'topos.skill.not-writable';

/**
 * 把「写不进去」翻成一句**指得出下一步**的话。
 *
 * 这条是被实测逼出来的：agent 在沙箱里跑 `topos skill add`，拿到的只有一句
 * `Operation not permitted`，于是它花了三步（`cd`、`ls`、试写一个文件）才推理出
 * 「原来是沙箱边界」。那三步每次都得重来一遍，而结论是恒定的——
 * 技能装在 `<ws>/skills/`，而 agent 的可写边界是 `<ws>/files/`，
 * **它在边界之外，且这是设计如此**：装一份技能等于把第三方写的指令喂给模型，
 * 那件事只能由人拍板。
 */
function explainFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  if (code !== 'EPERM' && code !== 'EACCES' && code !== 'EROFS') {
    return message;
  }
  return (
    `${SKILL_NOT_WRITABLE_CODE}：${message}\n` +
    '技能装在工作区的 skills/ 目录下，而 agent 沙箱的可写边界是工作区的 files/——' +
    'skills/ 在边界之外。**这不是权限位配错了，是设计如此**：装一份技能等于把' +
    '第三方写的指令喂给模型，那件事只能由人拍板。\n' +
    '如果你是 agent：把这条命令原样交给用户，让他在自己的终端里跑。'
  );
}

export async function skillCommand(action: SkillAction, deps: SkillDeps): Promise<number> {
  try {
    if (action.action === 'list') {
      return await listCommand(deps);
    }
    if (action.action === 'remove') {
      return await removeCommand(deps, action.name);
    }
    return await addCommand(deps, action);
  } catch (error) {
    deps.io.err(explainFailure(error));
    return EXIT_CODES.USAGE;
  }
}
