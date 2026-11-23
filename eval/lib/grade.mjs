import { isDeepStrictEqual } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import { prepareWorkspace } from './workspace.mjs';
import { runProcess } from './process.mjs';

function safePath(root, relative) {
  if (typeof relative !== 'string' || path.isAbsolute(relative)) {
    throw new Error('验收文件路径必须是相对路径');
  }
  const candidate = path.resolve(root, relative);
  if (!candidate.startsWith(root + path.sep)) {
    throw new Error('验收文件路径超出工作区');
  }
  return candidate;
}

async function fileMatches(root, relative, contents) {
  try {
    const candidate = safePath(root, relative);
    const actualPath = await fs.realpath(candidate);
    if (!actualPath.startsWith(root + path.sep)) {
      return false;
    }
    const info = await fs.stat(actualPath);
    if (!info.isFile() || info.size !== Buffer.byteLength(contents)) {
      return false;
    }
    return (await fs.readFile(actualPath, 'utf8')) === contents;
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
      return false;
    }
    throw error;
  }
}

async function verifyScript(probe, files) {
  const result = await runProcess(process.execPath, [probe.script], {
    cwd: files,
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: files },
    timeoutMs: probe.timeoutMs ?? 30_000,
  });
  let evidence;
  try {
    const value = JSON.parse(result.stdout);
    if (value && typeof value.status === 'string' && Array.isArray(value.failedTests)) {
      evidence = {
        status: value.status,
        failedTests: value.failedTests.filter((test) => typeof test === 'string').slice(0, 20),
        passedTests: value.passedTests ?? null,
        skippedTests: value.skippedTests ?? null,
      };
    }
  } catch {
    // 普通的外置校验命令仍可以只报告退出码。
  }
  const reason =
    result.reason ??
    (result.exitCode === 0 ? undefined : (evidence?.status ?? 'verifier-rejected'));
  return {
    name: probe.name,
    passed: reason === undefined,
    ...(reason === undefined ? {} : { reason }),
    ...(evidence === undefined ? {} : { evidence }),
  };
}

async function verify(probe, files) {
  if (probe.script !== undefined) {
    return verifyScript(probe, files);
  }
  const { PATH, SystemRoot } = process.env;
  const result = await runProcess(process.execPath, ['cli.mjs'], {
    cwd: files,
    env: { PATH, SystemRoot, HOME: files },
    input: JSON.stringify(probe.input),
    timeoutMs: 5_000,
  });
  if (result.reason !== undefined || result.exitCode !== 0) {
    return { name: probe.name, passed: false, reason: result.reason ?? 'exit' };
  }
  let actual;
  try {
    actual = JSON.parse(result.stdout);
  } catch {
    return { name: probe.name, passed: false, reason: 'invalid-json' };
  }
  if (!isDeepStrictEqual(actual, probe.expected)) {
    return { name: probe.name, passed: false, reason: 'wrong-result' };
  }
  for (const [file, contents] of Object.entries(probe.files ?? {})) {
    if (!(await fileMatches(files, file, contents))) {
      return { name: probe.name, passed: false, reason: 'wrong-artifact' };
    }
  }
  return { name: probe.name, passed: true };
}

export async function grade(workspace, probes) {
  const checks = [];
  for (const probe of probes) {
    const copy = await prepareWorkspace(workspace, { git: false });
    try {
      checks.push(await verify(probe, copy.files));
    } finally {
      await copy.clean();
    }
  }
  return checks;
}
