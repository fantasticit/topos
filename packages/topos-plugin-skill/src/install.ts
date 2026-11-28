/**
 * 技能安装：把一份技能从**本地目录或 git 地址**取下来，落进 `<ws>/skills/<名>/`。
 *
 * ## 为什么在这一层
 *
 * 取一份技能要么读目录、要么 `git clone`——那是文件系统与子进程，正是本层
 * （Node 适配层）存在的理由，也是它已经在做的事（`process-runner.ts`、
 * `sandbox-probe.ts` 同样 spawn 子进程）。
 *
 * **放这里的真正理由是它有两个消费者**：命令行的 `topos skill add`，与两个宿主
 * 给模型的 `skill_install` 工具。此前只有命令行有这一份，桌面宿主引不到
 * （`@topos/host` 不许依赖 `@topos/cli`，有跳闸用例守着），后果是用户对桌面端的
 * agent 说「装这个技能」时它手里没有工具——实测的形态是它改用 `Bash` 手工克隆，
 * 一路撞 npx 不在 PATH、沙箱里 `$HOME` 为空、npm 缓存无权限，最后装进了
 * `~/.claude/skills` 而**不是**工作区，于是 `Skill` 永远加载不到它。
 *
 * 各写一份不行：那必然出现「命令行拒绝覆盖而工具静默覆盖」这种只在一条路径上
 * 成立的行为。
 *
 * ## 支持哪三种源
 *
 *  - **本地目录**：含 `SKILL.md`，或含一层 `skills/<名>/SKILL.md`；
 *  - **压缩包**：`.zip` / `.tar.gz` / `.tgz` / `.tar`，在临时目录解开后按目录办。
 *    界面上的"安装技能"走的就是这条：用户上传一个包，后台解压。解压自己实现
 *    （`skill-archive.ts`），因为路径穿越的判定不能外包给这台机器上恰好装了
 *    哪个版本的 `tar`；
 *  - **git 仓库**：任何 `git clone` 认的地址（含 `file://`）。社区技能本来就是
 *    git 仓库，这一条覆盖绝大多数来源。
 *
 * **此入口不做任意 URL 下载**：公开目录通过宿主注入的受限 HTTP 端口下载并预览；
 * 本入口仍只处理本地源与显式 git 克隆，不将 git 传输宣称为受限 HTTP 请求。
 *
 * 正文文件名 `SKILL.md` 与 `skill.md` **都认**（见 `findSkillFile`）：两种拼法都在
 * 生态里流传，只认一种会让同一个包在 macOS 上装得上、在 Linux 上装完加载不到。
 *
 * ## 两条纪律
 *
 *  1. **先取到临时目录，校验过了再挪。** 半个技能会让 `Skill` 拿到一份残缺正文，
 *     而模型会照着它干活。
 *  2. **不静默覆盖。** 同名已经在了就拒绝，换版本要调用方显式要求——
 *     一次手滑的重装把用户改过的技能抹掉，没有任何地方留得下痕迹。
 */
import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, rename, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import { isSafePathSegment } from '@topos/core';

import { archiveBaseName, extractArchive, isArchiveFile } from './archive.js';
import { findSkillFile, SKILL_FILE_NAME } from './source.js';

const run = promisify(execFile);

/** `git clone` 的超时。卡在一次取不动的克隆上比失败更难受——没有任何输出。 */
const CLONE_TIMEOUT_MS = 120_000;

const GIT_REPOSITORY_ENVIRONMENT = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
] as const;

/** clone 必须自己发现目标仓库，不能继承调用方（尤其是 Git hook）的仓库位置。 */
function gitCloneEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
  for (const name of GIT_REPOSITORY_ENVIRONMENT) {
    delete env[name];
  }
  return env;
}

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

/**
 * 一份取到本地的源里，有哪几个技能。返回 `[名字, 目录]` 对。
 *
 * `fallbackName` 只在**正文就在源的顶层**时用得上：压缩包解在一个 `mkdtemp` 出来的
 * 目录里，取 `basename` 会把技能装成 `topos-skill-XXXXXX`——用户上传 `charts.zip`，
 * 装出来是一串随机字符。
 */
async function skillsIn(
  root: string,
  fallbackName?: string | undefined,
): Promise<readonly (readonly [string, string])[]> {
  if ((await findSkillFile(root, SKILL_FILE_NAME)) !== null) {
    return [[fallbackName ?? path.basename(root), root]];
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
    if ((await findSkillFile(dir, SKILL_FILE_NAME)) !== null) {
      found.push([entry.name, dir]);
    }
  }
  return found;
}

interface FetchedSource {
  readonly dir: string;
  /** 正文在源顶层时用它当技能名。目录源不需要（`basename` 就是对的）。 */
  readonly name?: string | undefined;
  cleanup(): Promise<void>;
}

/**
 * 把源取到一个临时目录里。
 *
 * git 那条**不带凭证、不认交互**：`GIT_TERMINAL_PROMPT=0` 让需要输密码的地址
 * 当场失败，而不是把进程挂在一个看不见的提示上。
 */
async function fetchSource(source: string): Promise<FetchedSource> {
  if (await isDirectory(source)) {
    return { dir: path.resolve(source), cleanup: async () => undefined };
  }
  if (await isFile(source)) {
    return await extractToTemp(source);
  }
  if (!looksLikeGit(source)) {
    throw new Error(
      `既不是一个目录、也不是一个压缩包，更不像 git 地址：${source}。` +
        '本地给目录路径或 zip / tar.gz 文件，远端给 git 地址（https / ssh / git@ / file://）。',
    );
  }
  const temp = await mkdtemp(path.join(tmpdir(), 'topos-skill-'));
  try {
    await run('git', ['clone', '--depth', '1', '--quiet', source, temp], {
      timeout: CLONE_TIMEOUT_MS,
      env: gitCloneEnvironment(),
      /*
       * **`execFile` 的 `windowsHide` 缺省是 `false`**（Node v22 的 `execFile` 里写着
       * `windowsHide: !!options.windowsHide`），不显式给就等于没给。
       *
       * 不给的后果不是「多一个黑框」这么轻：`git clone` 自己还要起
       * `git-remote-https` 与凭证助手，这一条不加时它们的控制台窗口从哪儿来由
       * **宿主当时有没有控制台**决定——桌面端的 sidecar 由壳带 `CREATE_NO_WINDOW`
       * 起，今天恰好有一个无窗口的控制台可继承，所以现在看不出问题。让一件事
       * 「今天恰好没事」不是理由：加上它，这一支就与宿主的控制台状态无关了。
       */
      windowsHide: true,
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

/**
 * 把一个压缩包解到临时目录。
 *
 * 解压失败要**自己把临时目录收掉**：此时 `installSkills` 还没拿到 `cleanup`，
 * 没人会替它收，而那是一条每次上传坏包都漏一个目录的路。
 */
async function extractToTemp(source: string): Promise<FetchedSource> {
  if (!isArchiveFile(source)) {
    throw new Error(
      `${source} 不是支持的压缩包格式：只认 .zip / .tar.gz / .tgz / .tar。` +
        '若它本来就是一个技能目录，请直接给目录路径。',
    );
  }
  const temp = await mkdtemp(path.join(tmpdir(), 'topos-skill-'));
  try {
    await extractArchive(source, temp);
  } catch (error) {
    await rm(temp, { recursive: true, force: true });
    throw new Error(`解压失败：${error instanceof Error ? error.message : String(error)}`);
  }
  return {
    dir: temp,
    name: archiveBaseName(source),
    cleanup: async () => {
      await rm(temp, { recursive: true, force: true });
    },
  };
}

/** 名字要过与运行时同一份校验：那是「按名取」不会变成「按路径读」的唯一依据。 */
function assertName(name: string): void {
  if (!isSafePathSegment(name)) {
    throw new Error(`技能名不合法：${name}；不得为空、不得是 . 或 ..、不得含路径分隔符。`);
  }
}

export interface InstallSpec {
  readonly source: string;
  readonly as?: string | undefined;
  readonly force: boolean;
  /** 落点目录。由调用方给——本函数不认识作用域；两个组合根给的都是用户级 `<home>/users/<uid>/skills`。 */
  readonly skillsDir: string;
}

/**
 * 同名技能已存在且没要求覆盖。
 *
 * 单独成类是因为三个调用方的出路不同：命令行有 `--force`、界面有 `force` 参数、
 * 模型那件工具**没有**覆盖参数（`install-tool.ts` 写死 `force: false`）。消息里只说事实，
 * 「下一步怎么办」由认得出这个类的调用方各自补。
 */
export class SkillAlreadyInstalledError extends Error {
  readonly skillName: string;

  constructor(name: string) {
    super(`已存在同名技能 ${name}，未覆盖。`);
    this.name = 'SkillAlreadyInstalledError';
    this.skillName = name;
  }
}

/**
 * 真正把技能装下去。**命令与模型工具共用这一份**：两处各写一遍，
 * 迟早出现「命令行拒绝覆盖而工具静默覆盖」这种只在一条路径上成立的行为。
 *
 * 失败一律抛，由调用方翻成各自的失败形态——命令行写 stderr 加退出码，
 * 工具走返回值通道。
 */
export async function installSkills(spec: InstallSpec): Promise<readonly string[]> {
  const fetched = await fetchSource(spec.source);
  try {
    const found = await skillsIn(fetched.dir, fetched.name);
    if (found.length === 0) {
      throw new Error(
        `这个源里没有找到 ${SKILL_FILE_NAME}（小写 ${SKILL_FILE_NAME.toLowerCase()} 也认）：${spec.source}。` +
          `一份技能必须有正文文件，位置要么在源的顶层，要么在 <名字>/${SKILL_FILE_NAME}。`,
      );
    }
    if (spec.as !== undefined && found.length > 1) {
      throw new Error(`指定名字只能用在单个技能上，而这个源里有 ${String(found.length)} 个。`);
    }
    /*
     * **先把整批都校验完，再动盘上任何一个字节。**
     *
     * 逐个"校验一个装一个"会在第 k+1 个撞上名字时留下前 k 个已经落盘的技能，
     * 而调用方只看到一个异常——用户以为一个都没装，模型此后却已经在照着
     * 那前 k 份干活。
     */
    const plan: { name: string; dir: string; destination: string }[] = [];
    for (const [rawName, dir] of found) {
      const name = spec.as ?? rawName;
      assertName(name);
      const destination = path.join(spec.skillsDir, name);
      if (!spec.force && (await isDirectory(destination))) {
        throw new SkillAlreadyInstalledError(name);
      }
      plan.push({ name, dir, destination });
    }
    return await swapIntoPlace(plan, spec.skillsDir);
  } finally {
    await fetched.cleanup();
  }
}

/** 中转目录的前缀。落在 `skillsDir` 里面是为了 `rename` 不跨设备。 */
const STAGING_PREFIX = '.installing-';

/**
 * 把整批技能**先拷进同一个文件系统上的中转目录，再逐个换上去**。
 *
 * 这一步同时堵住两件事：
 *
 *  - **源即落点**。`skill add ./skills/foo --force` 时 `destination` 就是源，
 *    原来的"先 `rm` 再 `cp`"会先把源删掉，再从一个不存在的目录读——用户拿到
 *    一行 ENOENT，技能没了。把源先拷进中转，`rm` 删的就只是一份已有备份的东西。
 *  - **批量的半途而废**。拷贝是最容易失败的那一步（盘满、权限、坏链接），
 *    全部拷完再换，失败时盘上一个字节都没动。
 *
 * 换的那一步仍不是真正的原子（N 次 `rename` 之间可能被断电切开），但它把窗口
 * 从"一次完整的递归复制"压到"一次目录改名"。真要更强得引入两阶段提交，
 * 而那对一次技能安装不成比例。
 */
async function swapIntoPlace(
  plan: readonly { name: string; dir: string; destination: string }[],
  skillsDir: string,
): Promise<readonly string[]> {
  await mkdir(skillsDir, { recursive: true });
  const staging = await mkdtemp(path.join(skillsDir, STAGING_PREFIX));
  try {
    const staged: { name: string; from: string; destination: string }[] = [];
    for (const item of plan) {
      const from = path.join(staging, item.name);
      await cp(item.dir, from, { recursive: true });
      staged.push({ name: item.name, from, destination: item.destination });
    }
    for (const item of staged) {
      // 覆盖前先清干净：`cp` 不删旧文件，混着两个版本的技能比哪一版都糟。
      await rm(item.destination, { recursive: true, force: true });
      await rename(item.from, item.destination);
    }
    return staged.map((item) => item.name);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
