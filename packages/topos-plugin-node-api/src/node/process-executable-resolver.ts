import { createHash } from 'node:crypto';
import { lstat, readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

import type { ProcessExecutableRequestV1, ProcessSha256Digest } from '@topos/plugin-contract';

import type {
  ObservedProcessExecutableV1,
  ProcessExecutableGrantV1,
} from './process-policy-broker.js';

export interface ProcessExecutableResolutionInputV1 {
  readonly packageRoot: string;
  readonly request: ProcessExecutableRequestV1;
  readonly grant: ProcessExecutableGrantV1;
  readonly pathValue: string | undefined;
}

export interface ProcessExecutableResolver {
  resolve(input: ProcessExecutableResolutionInputV1): Promise<ObservedProcessExecutableV1>;
}

function digestOf(bytes: Uint8Array): ProcessSha256Digest {
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
}

function inside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

async function assertExecutableFile(candidate: string): Promise<void> {
  const metadata = await stat(candidate);
  if (!metadata.isFile() || (metadata.mode & 0o111) === 0) {
    throw new Error('process executable 必须是带执行权限的普通文件。');
  }
}

async function rejectSymlinks(root: string, relativePath: string): Promise<void> {
  let current = root;
  for (const segment of relativePath.split('/')) {
    current = path.join(current, segment);
    if ((await lstat(current)).isSymbolicLink()) {
      throw new Error('packaged executable 路径不得包含符号链接。');
    }
  }
}

async function packagedExecutable(
  input: ProcessExecutableResolutionInputV1,
): Promise<ObservedProcessExecutableV1> {
  if (input.request.source !== 'packaged' || input.grant.executable.source !== 'packaged') {
    throw new Error('packaged executable 来源不匹配。');
  }
  const root = await realpath(input.packageRoot);
  await rejectSymlinks(root, input.request.path);
  const executable = await realpath(path.resolve(root, input.request.path));
  if (!inside(root, executable)) {
    throw new Error('packaged executable 逃逸插件包根。');
  }
  await assertExecutableFile(executable);
  return {
    source: 'packaged',
    path: input.request.path,
    sha256: digestOf(await readFile(executable)),
  };
}

function pathCandidates(pathValue: string | undefined, commandName: string): readonly string[] {
  return (pathValue ?? '')
    .split(path.delimiter)
    .filter(Boolean)
    .map((part) => path.join(part, commandName));
}

/** 内容绑定解开符号链接认真实文件；入口绑定认路径本身。 */
async function locate(candidate: string, entry: boolean): Promise<string> {
  if (entry) {
    await stat(candidate);
    return candidate;
  }
  return realpath(candidate);
}

async function firstExisting(
  paths: readonly string[],
  entry: boolean,
): Promise<string | undefined> {
  for (const candidate of paths) {
    try {
      return await locate(candidate, entry);
    } catch {
      // 该 PATH entry 没有这个程序；继续检查下一项。
    }
  }
  return undefined;
}

async function systemExecutable(
  input: ProcessExecutableResolutionInputV1,
): Promise<ObservedProcessExecutableV1> {
  if (input.request.source !== 'system' || input.grant.executable.source !== 'system') {
    throw new Error('system executable 来源不匹配。');
  }
  const entry = input.request.binding === 'entry';
  const resolved =
    input.request.userSelected === true
      ? await locate(input.grant.executable.path, entry)
      : await firstExisting(
          input.request.commandNames.flatMap((name) => pathCandidates(input.pathValue, name)),
          entry,
        );
  if (resolved === undefined || !path.isAbsolute(resolved)) {
    throw new Error('system executable 无法由组合根解析。');
  }
  // `stat` 跟随符号链接：入口指向的须是带执行位的普通文件。
  await assertExecutableFile(resolved);
  // 入口绑定不读文件内容（动辄数百 MB），摘要沿用授权时记下的那份，只作审计。
  const sha256 = entry ? input.grant.executable.sha256 : digestOf(await readFile(resolved));
  return { source: 'system', path: resolved, sha256 };
}

export function createNodeProcessExecutableResolver(): ProcessExecutableResolver {
  return {
    resolve: (input) =>
      input.request.source === 'packaged' ? packagedExecutable(input) : systemExecutable(input),
  };
}
