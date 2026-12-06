/**
 * **不经平台写入端口的一轮**（按轮认领的执行方自己改文件）：轮首、轮末各给工作区拍一次
 * 版本库树快照，比对两棵树得到改动与改前内容。
 *
 * 快照用一份**临时索引**（从仓库索引复制而来，`GIT_INDEX_FILE` 指过去）做 `add -A` 与
 * `write-tree`：用户的分支、暂存区、工作区一样都不碰，只往对象库里多写几个不可达对象，
 * 由版本库自己的垃圾回收清理。被忽略的文件不在快照里——那些本来就不是用户要撤销的东西。
 */
import { execFile } from 'node:child_process';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { capturedTurnOf, FILE_LIMIT, TURN_LIMIT, type CapturedTurn } from './observed-capture.js';

const GIT_TIMEOUT_MS = 60_000;
const MAX_OUTPUT = 64 * 1024 * 1024;
/** 符号链接与子模块：内容不是普通文件，撤销写不回原样。 */
const SPECIAL_MODES = new Set(['120000', '160000']);
const EMPTY_SHA = /^0+$/u;

export type GitEnv = Readonly<Record<string, string | undefined>>;

function git(args: readonly string[], cwd: string, env: GitEnv, input?: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      'git',
      ['--no-pager', '-c', 'core.quotepath=off', ...args],
      {
        cwd,
        env: { ...env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' },
        encoding: 'buffer',
        maxBuffer: MAX_OUTPUT,
        timeout: GIT_TIMEOUT_MS,
        windowsHide: true,
      },
      (error, stdout) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(stdout);
      },
    );
    if (input !== undefined) {
      child.stdin?.end(input);
    }
  });
}

interface RawChange {
  readonly path: string;
  readonly beforeSha: string | null;
  readonly afterSha: string | null;
  readonly special: boolean;
}

/** `diff-tree -r -z --raw` 的输出：`:<旧模式> <新模式> <旧> <新> <状态>\0<路径>\0`。 */
function parseRaw(output: Buffer): RawChange[] {
  const parts = output.toString('utf8').split('\0');
  const changes: RawChange[] = [];
  for (let at = 0; at + 1 < parts.length; at += 2) {
    const meta = parts[at]!.replace(/^:/u, '').split(' ');
    const [oldMode, newMode, oldSha, newSha] = meta;
    if (oldSha === undefined || newSha === undefined) {
      continue;
    }
    changes.push({
      path: parts[at + 1]!,
      beforeSha: EMPTY_SHA.test(oldSha) ? null : oldSha,
      afterSha: EMPTY_SHA.test(newSha) ? null : newSha,
      special: SPECIAL_MODES.has(oldMode ?? '') || SPECIAL_MODES.has(newMode ?? ''),
    });
  }
  return changes;
}

/** `cat-file --batch` 的输出按请求顺序切回各个对象。 */
function parseBatch(output: Buffer, count: number): Buffer[] {
  const blobs: Buffer[] = [];
  let offset = 0;
  for (let index = 0; index < count; index += 1) {
    const newline = output.indexOf(0x0a, offset);
    const header = output.subarray(offset, newline).toString('utf8').split(' ');
    const size = Number(header[2]);
    blobs.push(output.subarray(newline + 1, newline + 1 + size));
    offset = newline + 1 + size + 1;
  }
  return blobs;
}

async function sizesOf(shas: readonly string[], cwd: string, env: GitEnv): Promise<number[]> {
  if (shas.length === 0) {
    return [];
  }
  const output = await git(['cat-file', '--batch-check'], cwd, env, `${shas.join('\n')}\n`);
  return output
    .toString('utf8')
    .trim()
    .split('\n')
    .map((line) => Number(line.split(' ')[2]));
}

export class GitCapture {
  private constructor(
    private readonly root: string,
    private readonly env: GitEnv,
    private readonly scratch: string,
    private readonly startTree: string,
  ) {}

  /** 工作区不是版本库、或版本库读不动时返回 `undefined`。 */
  static async start(root: string, env: GitEnv): Promise<GitCapture | undefined> {
    let scratch: string | undefined;
    try {
      const top = (await git(['rev-parse', '--git-path', 'index'], root, env))
        .toString('utf8')
        .trim();
      scratch = await mkdtemp(path.join(tmpdir(), 'topos-turn-'));
      await copyFile(path.resolve(root, top), path.join(scratch, 'index')).catch(() => undefined);
      const tree = await GitCapture.tree(root, env, scratch);
      return new GitCapture(root, env, scratch, tree);
    } catch {
      if (scratch !== undefined) {
        await rm(scratch, { recursive: true, force: true });
      }
      return undefined;
    }
  }

  private static async tree(root: string, env: GitEnv, scratch: string): Promise<string> {
    const indexed = { ...env, GIT_INDEX_FILE: path.join(scratch, 'index') };
    await git(['add', '-A', '--', '.'], root, indexed);
    return (await git(['write-tree'], root, indexed)).toString('utf8').trim();
  }

  /** 轮末快照并比对；读不动时整轮记为无法完整记录。 */
  async finish(): Promise<CapturedTurn> {
    try {
      const endTree = await GitCapture.tree(this.root, this.env, this.scratch);
      if (endTree === this.startTree) {
        return { files: [], complete: true, changed: false };
      }
      return await this.compare(endTree);
    } catch {
      return { files: [], complete: false, changed: true };
    } finally {
      await this.discard();
    }
  }

  async discard(): Promise<void> {
    await rm(this.scratch, { recursive: true, force: true });
  }

  private async compare(endTree: string): Promise<CapturedTurn> {
    const raw = await git(
      ['diff-tree', '-r', '-z', '--raw', '--no-renames', '--relative', this.startTree, endTree],
      this.root,
      this.env,
    );
    const changes = parseRaw(raw);
    if (changes.length === 0) {
      return { files: [], complete: true, changed: false };
    }
    if (changes.some((change) => change.special)) {
      return { files: [], complete: false, changed: true };
    }
    const shas = changes.flatMap((change) =>
      [change.beforeSha, change.afterSha].filter((sha): sha is string => sha !== null),
    );
    const sizes = await sizesOf(shas, this.root, this.env);
    const total = sizes.reduce((sum, size) => sum + size, 0);
    if (sizes.some((size) => !(size <= FILE_LIMIT)) || total > TURN_LIMIT) {
      return { files: [], complete: false, changed: true };
    }
    const blobs = parseBatch(
      await git(['cat-file', '--batch'], this.root, this.env, `${shas.join('\n')}\n`),
      shas.length,
    );
    const bySha = new Map(shas.map((sha, index) => [sha, blobs[index]!] as const));
    return capturedTurnOf(
      changes.map((change) => ({
        path: change.path,
        before: change.beforeSha === null ? null : bySha.get(change.beforeSha)!,
        after: change.afterSha === null ? null : bySha.get(change.afterSha)!,
      })),
      true,
    );
  }
}
